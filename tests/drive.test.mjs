import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Drive,DemoDrive,FOLDER,parseFolder,isNote} from '../drive.js';
const root={id:'root-12345678',name:'Vault',mimeType:FOLDER,parents:[],version:'1'};
const note={id:'test-note',name:'Note.md',mimeType:'text/markdown',parents:[root.id],version:'1',capabilities:{canEdit:true}};
const other={id:'other-note',name:'Other.md',mimeType:'text/markdown',parents:['outside'],version:'1'};
const hidden={id:'hidden',name:'.obsidian',mimeType:FOLDER,parents:[root.id],version:'1'};
const folder={id:'sub-folder',name:'Ideas',mimeType:FOLDER,parents:[root.id],version:'1'};
const native={id:'gdoc',name:'Native.md',mimeType:'application/vnd.google-apps.document',parents:[root.id],version:'1'};
function mock(t){
 let version='1',body='# Original',writes=0,moved=false,apiCalls=[];
 const json=(x,headers={})=>new Response(JSON.stringify(x),{headers:{'Content-Type':'application/json',...headers}});
 t.mock.method(globalThis,'fetch',async(input,opts={})=>{
  const u=new URL(input),method=opts.method||'GET',id=u.pathname.split('/').at(-1);apiCalls.push({id,method,query:u.searchParams.get('q')});
  assert.equal(opts.cache,'no-store');
  assert.equal(opts.headers.Authorization,'Bearer fake');
  if(id==='files'&&method==='GET'){
    const q=u.searchParams.get('q');
    if(q.includes("name = "))return json({files:[]});
    if(q.includes(root.id))return json({files:[{...note,version},hidden,folder,native]});
    if(q.includes(folder.id))return json({files:[]});
    throw Error('Unexpected listing '+q);
  }
  if(id==='files'&&method==='POST'){
    writes++;
    if(u.searchParams.get('uploadType')==='multipart'){
      assert.match(opts.body,/Content-Type: text\/markdown/);
      assert.match(opts.body,/"parents":\["root-12345678"\]/);
      return json({...note,id:'new-note',name:'New.md'});
    }
    const meta=JSON.parse(opts.body);return json({...meta,id:'new-folder',version:'1'});
  }
  if(id===root.id)return json(root);
  if(id===folder.id)return json(folder);
  if(id===note.id){
    if(u.searchParams.get('alt')==='media')return new Response(body);
    if(method==='PATCH'){writes++;assert.equal(opts.headers['If-Match'],'"version-'+version+'"');body=opts.body;version=String(Number(version)+1)}
    return json({...note,version,parents:moved?['outside']:[root.id]},{etag:'"version-'+version+'"'});
  }
  if(id==='outside')return json({id:'outside',name:'Other folder',mimeType:FOLDER,parents:[],version:'1'});
  if(id===other.id)return json(other);
  throw Error('Unexpected request '+u.href);
 });
 return {get writes(){return writes},get body(){return body},change(){version=String(Number(version)+1)},move(){moved=true},apiCalls};
}
test('folder parsing rejects arbitrary hosts and native Docs are not notes',()=>{
 assert.equal(parseFolder('https://drive.google.com/drive/folders/root-12345678?usp=sharing'),root.id);
 assert.throws(()=>parseFolder('https://evil.example/folders/root-12345678'));
 assert.equal(isNote(native),false);
 assert.equal(isNote(note),true);
});
test('index excludes configuration and native files; read, conditional save, stale conflict',async t=>{
 const m=mock(t),d=new Drive('fake',3600,root.id);
 await d.index();assert.deepEqual([...d.files.keys()], [root.id,note.id,folder.id]);
 const n=await d.read(note.id);assert.equal(n.body,'# Original');
 const saved=await d.save(n,'# Updated');assert.equal(saved.file.version,'2');assert.equal(m.body,'# Updated');
 m.change();await assert.rejects(d.save(saved,'# Stale'),/changed/);assert.equal(m.writes,1);
});
test('moved file cannot be written outside vault',async t=>{
 const m=mock(t),d=new Drive('fake',3600,root.id);await d.index();const n=await d.read(note.id);m.move();
 await assert.rejects(d.save(n,'# Not allowed'),/no longer available/);assert.equal(m.writes,0);
});
test('new note and folder creation are limited to indexed vault folders',async t=>{
 const m=mock(t),d=new Drive('fake',3600,root.id);await d.index();
 assert.equal((await d.create(root.id,'New.md',false)).id,'new-note');
 assert.equal((await d.create(root.id,'New folder',true)).id,'new-folder');
 await assert.rejects(d.create('outside','Bad.md',false),/Select a vault folder/);assert.equal(m.writes,2);
});
test('demo edits, creation and reset use memory only',async()=>{
 const d=new DemoDrive();const list=await d.index();const n=await d.read('welcome');await d.save(n,'Example changed');assert.equal((await d.read('welcome')).body,'Example changed');
 const newNote=await d.create(d.root,'New.md',false);assert.ok(list.has(newNote.id));d.disconnect();assert.equal(list.size,0);
 const fresh=new DemoDrive();assert.match((await fresh.read('welcome')).body,/example vault/);
});
