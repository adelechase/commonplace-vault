import test from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {stripImage,syncPhotos,queryPhotos,editPhotoAI,getPhotoAI,rankPhotos} from '../backend/photo-ai.js';
import worker,{MegaCompute} from '../backend/worker.js';
const jpeg=Buffer.from([255,216,255,225,0,8,71,80,83,49,50,51,255,218,0,2,14,255,0,23,255,217,71,80,83]);
const plain=Buffer.from([255,216,255,218,0,2,14,255,0,23,255,217]);
const vector=i=>Array.from({length:256},(_,j)=>i===j?1:0);
const storage=()=>{const m=new Map();const api={async get(k){return structuredClone(m.get(k))},async put(k,v){m.set(k,structuredClone(v))},async delete(k){m.delete(k)},async list({prefix}){return new Map([...m].filter(([k])=>k.startsWith(prefix)).map(([k,v])=>[k,structuredClone(v)]))},async transaction(fn){return fn(api)}};return api;};
test('strips JPEG metadata, comments and trailing bytes without changing image payload',()=>{
  assert.deepEqual(stripImage(jpeg,'image/jpeg'),plain);
  assert.throws(()=>stripImage(jpeg.subarray(0,18),'image/jpeg'));
  assert.throws(()=>stripImage(jpeg,'image/heic'));
});
test('strips PNG EXIF and text while retaining image chunks',()=>{
  const h=Buffer.from([137,80,78,71,13,10,26,10]);
  const chunk=(name,payload='')=>{const p=Buffer.from(payload),b=Buffer.alloc(12+p.length);b.writeUInt32BE(p.length);b.write(name,4);p.copy(b,8);return b};
  const original=Buffer.concat([h,chunk('IHDR','header'),chunk('eXIf','GPS'),chunk('tEXt','secret'),chunk('IDAT','pixels'),chunk('IEND')]);
  assert.deepEqual(stripImage(original,'image/png'),Buffer.concat([h,chunk('IHDR','header'),chunk('IDAT','pixels'),chunk('IEND')]));
});
test('backfill creates private versioned records, no repeat inference, correction and similar queries',async()=>{
  const db=storage(),a={id:'photo123456789',version:'one',name:'test.jpg',path:'10 Attachments/test.jpg',size:jpeg.length},b={...a,id:'photo223456789',name:'test2.jpg',path:'10 Attachments/test2.jpg'},unsupported={...a,id:'photo323456789',name:'test.heic'};
  let files=[a,b,unsupported],calls=0;
  const openDrive=async()=>({async listAttachments(){return {files,partial:false}},async downloadAttachment(id){return {file:files.find(f=>f.id===id),response:new Response(jpeg)}}});
  const ai={async run(model,body){calls++;if(model.includes('gemma-4-')){assert.equal(body.messages[0].content[0].image_url.url,'data:image/jpeg;base64,'+plain.toString('base64'));assert.equal(body.store,false);return {choices:[{message:{content:JSON.stringify({description:'Green ceramic bowl',ocr:'GLAZE 27',tags:['pottery']})}}]}};return {data:[{embedding:vector(0)}]}}};
  const cfg={storage:db,ai,openDrive,force:true,resolveLocation:async()=> 'Columbia'};
  let r=await syncPhotos(cfg);assert.equal(r.indexed,2);assert.equal(r.skipped,1);assert.equal(calls,4);
  r=await syncPhotos(cfg);assert.equal(calls,4);
  const before=await getPhotoAI(db,a);assert.equal(before.description,'Green ceramic bowl');assert.equal(before.ocr,'GLAZE 27');
  await editPhotoAI(db,a,'Red pierced ceramic bowl',['studio'],'GLAZE 42');
  r=await queryPhotos({storage:db,ai,query:'GLAZE 42 Columbia'});assert.equal(r.results[0].id,a.id);assert.equal(r.results[0].description,'Red pierced ceramic bowl');
  r=await queryPhotos({storage:db,ai,query:'',photo:a});assert.equal(r.results.length,1);assert.equal(r.results[0].id,b.id);
  files=[b];await syncPhotos(cfg);assert.equal((await getPhotoAI(db,a)).indexed,false);
});
test('visual and literal matches are combined but unrelated records are excluded',()=>{
  const a={id:'a',version:'v',vector:vector(0),description:'blue sea'},b={id:'b',version:'v',vector:vector(1),description:'red bowl with glaze brand'},c={id:'c',version:'v',vector:vector(2),description:'dogs'};
  assert.deepEqual(rankPhotos([a,b,c],'glaze brand',vector(0)).map(x=>x.id),['a','b']);
});
test('photo AI routes use private compute and never authorize anonymous requests',async()=>{
  const seen=[];const env={STORAGE_PROVIDER:'mega-direct',MEGA_COMPUTE:{idFromName:n=>n,get:n=>({fetch:async r=>{seen.push([n,new URL(r.url).pathname]);return new Response('ok')}})},AI:{},BEE_API_TOKEN:'present',BEE_WEB_IMPORT_ENABLED:'true',ASSETS:{fetch:async()=>new Response('asset')}};
  await worker.scheduled({},env);
  assert.deepEqual(seen,[['private-vault','/bee-sync'],['private-photo-index','/photo-sync']]);
  await worker.fetch(new Request('https://app.example/api/photo-ai-search',{method:'POST'}),env);
  assert.deepEqual(seen.at(-1),['private-photo-index','/api/photo-ai-search']);
  await worker.fetch(new Request('https://app.example/photo-sync',{method:'POST'}),env);
  assert.equal(seen.length,3);
});
