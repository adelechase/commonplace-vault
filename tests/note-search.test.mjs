import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {fingerprintTerms,searchTerms,syncNoteIndex,queryNoteIndex,noteIndexStatus} from '../backend/note-search.js';
import worker,{MegaCompute} from '../backend/worker.js';

const secret='1a'.repeat(32);
function storage(){
  const db=new DatabaseSync(':memory:'),map=new Map();
  return {db,sql:{exec(q,...args){const stmt=db.prepare(q);if(/^SELECT/i.test(q))return{toArray:()=>stmt.all(...args)};stmt.run(...args);return{toArray:()=>[]}}},
    async get(k){return structuredClone(map.get(k))},async put(k,v){map.set(k,structuredClone(v))},async delete(k){map.delete(k)},
    inspect(){return JSON.stringify([...map])+JSON.stringify(db.prepare('SELECT * FROM note_search_v1').all())}};
}
const folder='application/vnd.google-apps.folder';
const entries=new Map();
const add=(id,name,parent,mimeType,version='1')=>entries.set(id,{id,name,parents:parent?[parent]:[],mimeType,version,modifiedTime:'2026-12-28'});
add('root','Vault',null,folder);add('imports','11 Imports','root',folder);add('bee','Bee','imports',folder);add('conversations','Conversations','bee',folder);
add('beerecord','Conversation 123.md','conversations','text/markdown');add('journal','02 Journal','root',folder);add('ordinary','Notes.md','journal','text/markdown');
add('system','99 System','root',folder);add('secret','System.md','system','text/markdown');add('template','Template - pottery.md','journal','text/markdown');
const bodies=new Map([['beerecord','Secret transcript: café blue pottery ornament'],['ordinary','A blue glaze record.'],['secret','never index me'],['template','template word']]);

test('normalizes word fingerprints, never persists raw tokens, uses a scoped key',()=>{
  const one=fingerprintTerms('Café café BLUE!',secret),two=fingerprintTerms('blue CAFÉ','1a'.repeat(32));
  assert.equal(one,two);assert(!one.includes('café'));assert(!one.includes('blue'));assert.notEqual(one,fingerprintTerms('blue café','2b'.repeat(32)));
  const q=searchTerms('CAFÉ blue',secret);assert(q.every(t=>one.includes(t)));
  assert(!one.includes(searchTerms('bl',secret)[0]));
});
test('indexes Bee first, serves exact multiword matches, updates versions and deletes obsolete derived rows',async()=>{
  const db=storage(),reads=[];
  const openDrive=async()=>({root:'root',async index(){return new Map(entries)},async read(id){reads.push(id);return {file:entries.get(id),body:bodies.get(id)}}});
  let status=await syncNoteIndex({storage:db,secret,openDrive,force:true,batch:1});
  assert.deepEqual(reads,['beerecord']);assert.equal(status.indexed,1);assert.equal(status.pending,1);
  status=await syncNoteIndex({storage:db,secret,openDrive,force:true});assert.equal(status.indexed,2);assert.equal(status.pending,0);
  let result=await queryNoteIndex(db,secret,'CAFÉ blue');assert.deepEqual(result.results,[{id:'beerecord',version:'1'}]);assert.equal(result.coverage.length,2);
  assert(!db.inspect().includes('Secret transcript'));assert(!db.inspect().includes('pottery'));assert(!db.inspect().includes('Conversation 123'));
  reads.length=0;await syncNoteIndex({storage:db,secret,openDrive,force:true});assert.equal(reads.length,0);
  add('beerecord','Conversation 123.md','conversations','text/markdown','2');bodies.set('beerecord','Revised copper');
  await syncNoteIndex({storage:db,secret,openDrive,force:true});result=await queryNoteIndex(db,secret,'pottery');assert.equal(result.results.length,0);
  result=await queryNoteIndex(db,secret,'copper');assert.deepEqual(result.results,[{id:'beerecord',version:'2'}]);
  entries.delete('beerecord');await syncNoteIndex({storage:db,secret,openDrive,force:true});assert.equal((await queryNoteIndex(db,secret,'copper')).results.length,0);
  assert.equal((await queryNoteIndex(db,secret,'!')).literalFallback,true);
  assert.equal((await queryNoteIndex(db,'2b'.repeat(32),'blue')).coverage.length,0);
});
test('cron and searches route only to private note compute; anonymous API fails closed',async()=>{
  const seen=[],env={STORAGE_PROVIDER:'mega-direct',MEGA_COMPUTE:{idFromName:n=>n,get:n=>({fetch:async req=>{seen.push([n,new URL(req.url).pathname]);return new Response('{}')}})},SESSION_KEY:secret,ASSETS:{fetch:async()=>new Response('shell')}};
  await worker.scheduled({},env);assert.deepEqual(seen,[['private-note-index','/note-sync']]);
  await worker.fetch(new Request('https://commonplace.test/api/note-search',{method:'POST'}),env);assert.deepEqual(seen.at(-1),['private-note-index','/api/note-search']);
  await worker.fetch(new Request('https://commonplace.test/note-sync',{method:'POST'}),env);assert.equal(seen.length,2);
  const obj=new MegaCompute({},env);
  assert.equal((await obj.fetch(new Request('https://commonplace.test/api/note-search',{method:'POST'}))).status,503);
});
