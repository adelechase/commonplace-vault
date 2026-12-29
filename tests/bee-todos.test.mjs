import test from 'node:test';
import assert from 'node:assert/strict';
import {syncBeeTodos,toggleBeeTodo,linkedTodo,taskNote,applyTodoStatus} from '../backend/bee-todos.js';
import {summarize,dashboard,dailyLogRows} from '../today.js';
import worker,{MegaCompute} from '../backend/worker.js';
const task='text/markdown',folder='application/vnd.google-apps.folder';
function fixture(){
 const mem=new Map(),fileMap=new Map([['root',{id:'root',name:'Vault',mimeType:folder}],['tasks',{id:'tasks',name:'04 Tasks',mimeType:folder,parent:'root'}]]);
 const data=new Map(),writes=[],calls=[];let seq=0;
 const storage={async get(k){return structuredClone(mem.get(k))},async put(k,v){mem.set(k,structuredClone(v))},async list({prefix}){return new Map([...mem].filter(([k])=>k.startsWith(prefix)).map(([k,v])=>[k,structuredClone(v)]))}};
 const drive={root:'root',async listFolder(id){return [...fileMap.values()].filter(f=>f.id===id||f.parent===id).map(f=>({...f}))},
  async create(parent,name,isFolder,body){const f={id:'file'+(++seq),parent,name,mimeType:isFolder?folder:task,version:'1',modifiedTime:'2026-12-29T04:00:00Z'};fileMap.set(f.id,f);if(!isFolder)data.set(f.id,body);return {...f}},
  async read(id){return {file:{...fileMap.get(id)},body:data.get(id)}},
  async save(note,body){const f=fileMap.get(note.file.id);assert.equal(note.file.version,f.version);f.version=String(+f.version+1);data.set(f.id,body);return {file:{...f},body}}};
 let account='owner-id';const todos=[{id:123,text:'Synthetic private task ABC',completed:false,created_at:1798500000000},{id:456,text:'Historic completed task',completed:true,created_at:1798500000000}];
 const fetcher=async(url,options)=>{assert(url.startsWith('https://api.developer.bee.amazon.dev/v1/'));assert.equal(options.redirect,'error');const p=new URL(url);
  calls.push([options.method,p.pathname]);
  if(p.pathname==='/v1/me')return Response.json({id:account});
  if(p.pathname==='/v1/todos')return Response.json({todos,next_cursor:null});
  const found=todos.find(t=>String(t.id)===p.pathname.split('/').pop());if(!found)return new Response('',{status:404});
  if(options.method==='PUT'){const b=JSON.parse(options.body);assert.deepEqual(Object.keys(b),['completed']);writes.push(b.completed);found.completed=b.completed;return Response.json(found)}
  assert.equal(options.method,'GET');return Response.json(found);
 };
 return {mem,fileMap,data,writes,calls,storage,drive,todos,fetcher,setAccount:v=>account=v,config:{storage,token:'synthetic-token',openDrive:async()=>drive,fetcher,now:new Date('2026-12-29T04:00:00Z')}};
}
test('accepted open Bee task is a real Markdown task, status controls preserve note body and exclude suggestions',async()=>{
 const f=fixture();let r=await syncBeeTodos(f.config);
 assert.equal(r.accepted,2);assert.equal(r.open,1);assert.equal(r.mirrored,1);assert.equal(f.writes.length,0);
 const file=[...f.fileMap.values()].find(x=>x.name==='Bee todo 123.md');assert(file);
 assert.equal(linkedTodo(f.data.get(file.id)).id,'123');
 assert(!JSON.stringify([...f.mem]).includes('Synthetic private task ABC'));
 const summary=summarize(await f.drive.read(file.id));assert.equal(summary.record.beeId,'123');assert.equal(summary.record.version,'1');
 const rows=dailyLogRows(dashboard([summary.record],'2026-12-28'),'2026-12-28');assert.equal(rows[0].detail,'Bee');
 await syncBeeTodos(f.config);assert.equal(f.fileMap.size,4);assert.equal(f.writes.length,0);
 // Preserve a user's unrelated Markdown additions when synchronizing status.
 let n=await f.drive.read(file.id);n=await f.drive.save(n,n.body+'\nUser journal addition\n');
 r=await toggleBeeTodo({...f.config,fileId:file.id,version:n.file.version,completed:true});
 assert(r.confirmed&&r.saved);assert.deepEqual(f.writes,[true]);assert(linkedTodo(r.note.body).completed);assert(r.note.body.includes('User journal addition'));
 assert.equal(f.todos[0].completed,true);
 const doneRow=dailyLogRows(dashboard([summarize(r.note).record],'2026-12-28'),'2026-12-28')[0];assert.equal(doneRow.symbol,'×');
 r=await toggleBeeTodo({...f.config,fileId:file.id,version:r.note.file.version,completed:false});
 assert(r.saved);assert.equal(linkedTodo(r.note.body).completed,false);assert.deepEqual(f.writes,[true,false]);
 // Bee side changed directly; poll copies status to MEGA but never writes Bee.
 f.todos[0].completed=true;await syncBeeTodos(f.config);
 assert.equal(linkedTodo(f.data.get(file.id)).completed,true);assert.deepEqual(f.writes,[true,false]);
 // Do not alter another account or blindly write a stale version.
 await assert.rejects(()=>toggleBeeTodo({...f.config,fileId:file.id,version:'1',completed:false}),e=>e.code==='bee_task_changed');
 f.setAccount('different');await assert.rejects(()=>toggleBeeTodo({...f.config,fileId:file.id,version:f.fileMap.get(file.id).version,completed:false}),e=>e.code==='bee_account_changed');
 assert.deepEqual(f.writes,[true,false]);
});
test('status changes preserve text and legacy date does not claim historical completion today',()=>{
 const n=taskNote({id:1,text:'Old accepted task',completed:true,created_at:1700000000000});
 assert(linkedTodo(n.body).completed);assert(n.body.includes('completed_on: \n'));
 const reopen=applyTodoStatus(n.body,false,new Date('2026-12-29T04:00:00Z'));
 assert(!linkedTodo(reopen).completed);assert(reopen.includes('# Old accepted task'));
});
test('private cron calls Bee tasks only when configured, external internal path not forwarded',async()=>{
 const seen=[],env={STORAGE_PROVIDER:'mega-direct',SESSION_KEY:'1a'.repeat(32),BEE_API_TOKEN:'dummy',MEGA_COMPUTE:{idFromName:n=>n,get:n=>({fetch:async req=>{seen.push([n,new URL(req.url).pathname]);return new Response('{}')}})},ASSETS:{fetch:async()=>new Response('shell')}};
 await worker.scheduled({},env);
 assert(seen.some(([n,p])=>n==='private-vault'&&p==='/bee-tasks-sync'));
 await worker.fetch(new Request('https://commonplace.test/bee-tasks-sync',{method:'POST'}),env);
 assert.equal(seen.filter(([,p])=>p==='/bee-tasks-sync').length,1);
 const obj=new MegaCompute({},env);assert.equal((await obj.fetch(new Request('https://commonplace.test/api/bee-todo-toggle',{method:'POST'}))).status,503);
});
