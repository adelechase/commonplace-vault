import test from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {DirectMegaDrive,MEDIA_ARCHIVE} from '../backend/direct-mega-drive.js';
import {validISBN,parseCover,storygraphURL,goodreadsURL,readingState,identifyCover,processArchive} from '../backend/media-archive.js';
import worker,{MegaCompute} from '../backend/worker.js';
const jpeg=Buffer.from([255,216,255,225,0,8,71,80,83,49,50,51,255,218,0,2,14,255,0,23,255,217]);
const base='book-04e2f2d3-a662-4b0e-a28b-ca1f063e5665.jpg';
const pathId=path=>'mega_path_'+Buffer.from(path).toString('base64url');
const folder=(name,children=[])=>{const n={name,directory:true,children,nodeId:'v-'+name};for(const c of children)c.parent=n;return n};
const file=(name)=>({name,nodeId:'v-'+name,size:jpeg.length,downloadBuffer:async()=>jpeg});
test('archive is isolated from note listing, search, and regular attachments',async()=>{
 const f=file(base),secret=file('archive secret.md'),ordinary=file('ordinary.jpg');
 const drive=new DirectMegaDrive(folder('Vault',[folder('Notes',[file('Visible.md')]),folder('10 Attachments',[ordinary]),folder(MEDIA_ARCHIVE,[f,secret])]));
 const index=await drive.index();assert.equal([...index.values()].filter(f=>f.name==='Visible.md').length,1);assert.equal([...index.values()].some(f=>f.name===MEDIA_ARCHIVE||f.name===secret.name),false);
 assert.deepEqual((await drive.listAttachments()).files.map(f=>f.name),['ordinary.jpg']);
 assert.deepEqual((await drive.listMediaArchive()).map(f=>f.name),[base]);
 await assert.rejects(()=>drive.listFolder(pathId(MEDIA_ARCHIVE)));
 await assert.rejects(()=>drive.verifyInVault(pathId(MEDIA_ARCHIVE+'/'+secret.name)));
 await assert.rejects(()=>drive.read(pathId(MEDIA_ARCHIVE+'/'+secret.name)));
 await assert.rejects(()=>drive.downloadAttachment(pathId(MEDIA_ARCHIVE+'/'+base)));
 await assert.rejects(()=>drive.downloadAttachment(pathId('10 Attachments/ordinary.jpg'),null,true));
});
test('cover identification never invents StoryGraph match; validates ISBN checksum',()=>{
 assert.equal(validISBN('978-0-307-74366-4'),'9780307743664');
 assert.equal(validISBN('9780307743665'),'');
 const d=parseCover('{"title":"Synthetic title","creator":"Synthetic author","isbn":"9780307743664","uncertain":false}','book');
 assert.equal(d.state,'identified');assert.equal(d.storygraph,'unverified');
 assert.equal(storygraphURL(d),'https://app.thestorygraph.com/browse?search_term=9780307743664');
 assert.equal(parseCover('{"title":"","creator":"","isbn":"9780307743664","uncertain":true}','book').state,'identified');
 assert.equal(parseCover('{"title":"Unknown","creator":"","isbn":"1234","uncertain":true}','book').state,'review');
 assert.throws(()=>parseCover('no valid JSON','book'));
 assert.equal(storygraphURL(parseCover('{"title":"A film","creator":"","year":"2026","uncertain":false}','movie')),'');
});
test('single-use recognition strips metadata without building a search index and saves archive details once',async()=>{
 let saved=null,called=0;const f={id:'id-archive-one',name:base,version:'v1',size:jpeg.length,kind:'book',hasDetails:false};
 const drive={async listMediaArchive(){return [f]},async downloadAttachment(id,range,archive){assert.equal(archive,true);return {file:f,response:new Response(jpeg)}},async archiveDetails(){return {file:f,details:saved}},async saveArchiveDetails(id,version,d){saved=d;f.hasDetails=true;}};
 const ai={async run(model,p){called++;assert.equal(model,'@cf/moondream/moondream3.1-9B-A2B');assert.ok(!Buffer.from(p.image.split(',')[1],'base64').includes(Buffer.from('GPS123')));return {answer:'{"title":"Example","creator":"Author","isbn":"","uncertain":false}'}}};
 const entries=new Map(),storage={async get(k){return entries.get(k)},async put(k,v){entries.set(k,v)},async delete(k){entries.delete(k)},async transaction(fn){return fn(storage)}};
 assert.equal((await processArchive({drive,storage,ai})).processed,1);assert.equal(saved.title,'Example');assert.equal(saved.storygraph,'unverified');
 assert.equal((await processArchive({drive,storage,ai})).processed,0);assert.equal(called,1);
 assert.deepEqual([...entries.keys()],['cover-quota']);
});
test('archive routes isolated, scheduled path cannot be invoked from web',async()=>{
 const paths=[];const origin='https://app.example',env={APP_ORIGIN:origin,STORAGE_PROVIDER:'mega-direct',MEGA_COMPUTE:{idFromName:n=>n,get:n=>({fetch:async r=>{paths.push([n,new URL(r.url).pathname]);return new Response('{}')}})},AI:{},SESSION_KEY:'synthetic',ASSETS:{fetch:async()=>new Response('shell')}};
 await worker.scheduled({},env);assert.ok(paths.some(([n,p])=>n==='private-media-archive'&&p==='/media-archive-sync'));
 await worker.fetch(new Request(origin+'/api/media-archive',{method:'POST'}),env);assert.deepEqual(paths.at(-1),['private-media-archive','/api/media-archive']);
 const count=paths.length;assert.equal(await (await worker.fetch(new Request(origin+'/media-archive-sync',{method:'POST'}),env)).text(),'shell');assert.equal(paths.length,count);
 const obj=new MegaCompute({},env);assert.equal((await obj.fetch(new Request(origin+'/api/media-archive',{method:'POST'}))).status,503);
});

test('independent provider sync outcomes and already-read hold prevent mistaken re-shelving',()=>{
 const b=parseCover('{"title":"Example","creator":"Author","isbn":"","uncertain":false}','book');
 assert.equal(b.goodreads,'unverified');
 assert.equal(goodreadsURL(b),'https://www.goodreads.com/search?q=Example%20Author');
 const held=readingState(b,'storygraph','read');
 assert.equal(held.storygraph,'read');assert.equal(held.goodreads,'held_read');
 assert.throws(()=>readingState(held,'goodreads','added'),/already_read_hold/);
 assert.throws(()=>readingState(held,'storygraph','added'),/already_read_hold/);
 const both=readingState(held,'goodreads','read');assert.equal(both.storygraph,'read');assert.equal(both.goodreads,'read');
 const found=readingState(b,'storygraph','existing');assert.equal(found.goodreads,'unverified');
 assert.equal(readingState(found,'goodreads','added').storygraph,'existing');
 assert.equal(readingState(held,'storygraph','unverified').goodreads,'unverified');
 assert.throws(()=>readingState(b,'other','added'));
 assert.throws(()=>readingState({...b,kind:'movie'},'storygraph','added'));
});
