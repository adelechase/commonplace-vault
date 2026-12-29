import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BEE_TYPES,beeGet,formatBeeNotes,runBeeImport,localDay} from '../backend/bee-import.js';
const folderType='application/vnd.google-apps.folder';
const data=Object.fromEntries(BEE_TYPES.map((t,i)=>[t.key,{id:i+1,text:'Synthetic '+t.label,summary:'Synthetic summary',created_at:Date.UTC(2026,11,28),transcriptions:t.key==='conversations'?[{id:2,utterances:[{speaker:'A',text:'Synthetic full transcript',spoken_at:Date.UTC(2026,11,28)}]}]:[]}]));
const freshDrive=()=>{
 let seq=0;
 const nodes=new Map([
  ['root',{id:'root',name:'Vault',mimeType:folderType,parent:null}],
  ['imports',{id:'imports',name:'11 Imports',mimeType:folderType,parent:'root'}],
  ['bee',{id:'bee',name:'Bee',mimeType:folderType,parent:'imports'}]
 ]);
 return {root:'root',nodes,async listFolder(id){return [...nodes.values()].filter(n=>n.id===id||n.parent===id)},async create(parent,name,isFolder,body){assert(![...nodes.values()].some(n=>n.parent===parent&&n.name===name));const id='node-'+(++seq),node={id,parent,name,mimeType:isFolder?folderType:'text/markdown',body:body||'',version:'1'};nodes.set(id,node);return node},async read(id){const f=nodes.get(id);return {file:{...f},body:f.body}},async save(n,body){const f=nodes.get(n.file.id);assert.equal(f.version,n.file.version);f.body=body;f.version=String(Number(f.version)+1);return {file:f,body}}};
};
const freshStorage=()=>{const m=new Map();return {async get(k){return structuredClone(m.get(k))},async put(k,v){m.set(k,structuredClone(v))}}};
test('full Bee archive, stable IDs, daily cursor, account pin, manual edit protection and no repeat work',async()=>{
 const drive=freshDrive(),storage=freshStorage();let changed=0,owner=42,requests=0,detailFail=false;
 const response=x=>new Response(JSON.stringify(x),{headers:{'Content-Type':'application/json'}});
 const mock=async (raw,opts)=>{
  requests++;const url=new URL(raw);assert.equal(url.origin,'https://api.developer.bee.amazon.dev');assert.equal(opts.method,'GET');assert.equal(opts.headers.Authorization,'Bearer synthetic');
  if(url.pathname==='/v1/me')return response({id:owner});
  if(url.pathname==='/v1/changes'){
   const lists=Object.fromEntries(BEE_TYPES.map(t=>[t.key,[]]));lists.conversations=[data.conversations.id];return response({...lists,next_cursor:'cursor-'+(++changed)});
  }
  const [,,path,id]=url.pathname.split('/'),type=BEE_TYPES.find(t=>t.path===path);
  if(!type)throw Error('Unexpected path');
  if(!id)return response({[type.list]:[data[type.key]],next_cursor:null});
  if(detailFail&&type.key==='conversations')return new Response('',{status:500});
  return response(type.detail?{[type.detail]:data[type.key]}:data[type.key]);
 };
 const run=(now,force=false,batch=2)=>runBeeImport({storage,token:'synthetic',openDrive:async()=>drive,now:new Date(now),force,fetcher:mock,batch});
 let status;
 for(let i=0;i<30;i++){status=await run('2026-12-28T23:00:00Z');if(status.phase==='idle')break;}
 assert.equal(status.phase,'idle');assert.equal(status.counts.created,6);
 const files=()=>[...drive.nodes.values()].filter(n=>n.mimeType==='text/markdown');
 assert.equal(files().length,6);assert(files().every(n=>n.body.includes('privacy: restricted')&&!n.body.includes('Bearer synthetic')));
 const conversation=files().find(n=>n.name.startsWith('Conversation'));
 assert.match(conversation.body,/Synthetic full transcript/);
 const before=requests;await run('2026-12-28T23:15:00Z');assert.equal(requests,before);
 // Retry a transient failure without advancing the changefeed queue.
 data.conversations.summary='Revised synthetic summary';detailFail=true;
 status=await run('2026-12-29T10:00:00Z');assert.equal(status.lastError,'bee_http_500');assert.equal(status.pending,1);
 detailFail=false;status=await run('2026-12-29T10:10:00Z');assert.equal(status.phase,'idle');assert.equal(files().length,6);assert.match(conversation.body,/Revised synthetic summary/);
 // Protect a user's edited archive note; preserve the revised Bee source separately.
 conversation.body+='\nMy private synthetic annotation.\n';data.conversations.summary='A newer source update';
 status=await run('2026-12-30T10:00:00Z');assert.equal(status.phase,'idle');assert.equal(files().length,7);
 assert.match(conversation.body,/private synthetic annotation/);assert.equal(status.counts.preserved_edit,1);
 await run('2026-12-30T11:00:00Z',true);assert.equal(files().length,7);
 owner=99;status=await run('2026-12-31T10:00:00Z');assert.equal(status.lastError,'bee_account_changed');assert.equal(files().length,7);
});
test('Bee source formatting is lossless and private, hashes are stable',async()=>{
 const item={id:123,summary:'A sample',created_at:Date.UTC(2026,11,28),transcriptions:[{id:1,utterances:[{text:'Full words',speaker:'Person'}]}],email_summary:'Included source summary'};
 const a=await formatBeeNotes('conversations',item),b=await formatBeeNotes('conversations',{...item});
 assert.equal(a[0].body,b[0].body);assert.match(a[0].body,/Full words/);assert.match(a[0].body,/Included source summary/);assert.match(a[0].body,/commonplace-bee-sha256:/);
 assert.deepEqual(localDay(new Date('2027-07-02T09:00:00Z')),{day:'2027-07-02',hour:5});
 assert.deepEqual(localDay(new Date('2026-12-28T10:00:00Z')),{day:'2026-12-28',hour:5});
});
test('Bee API never follows redirects or writes, and missing/deleted source is safe',async()=>{
 const result=await beeGet('test','/v1/todos/123',async(_,opts)=>{assert.equal(opts.redirect,'error');assert.equal(opts.method,'GET');return new Response('',{status:404})});
 assert.equal(result,null);
 await assert.rejects(()=>beeGet('test','/v1/changes',async()=>new Response(JSON.stringify({error:'cursor_too_old'}),{status:400})),{code:'cursor_too_old'});
});
