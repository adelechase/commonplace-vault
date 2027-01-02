import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{MegaCompute} from '../backend/worker.js';
const origin='https://commonplace-staging.example.test';
const env={STORAGE_PROVIDER:'mega-direct',MEGA_COMPUTE_REQUIRED:'true',APP_ORIGIN:origin,ASSETS:{fetch:()=>new Response('shell')}};
test('MEGA private compute receives unchanged request and static assets never use it',async()=>{
 let forwarded=0;const compute={idFromName(n){assert.equal(n,'private-vault');return 'id';},get(id){assert.equal(id,'id');return {fetch(r){forwarded++;assert.equal(r.url,origin+'/api/session');assert.equal(r.headers.get('Cookie'),'test-cookie');return new Response('private compute',{headers:{'Set-Cookie':'test=1; Secure; HttpOnly'}});}}}};
 const res=await worker.fetch(new Request(origin+'/api/session',{headers:{Cookie:'test-cookie'}}),{...env,MEGA_COMPUTE:compute});
 assert.equal(await res.text(),'private compute');assert.match(res.headers.get('Set-Cookie'),/HttpOnly/);
 assert.equal(await (await worker.fetch(new Request(origin+'/'),{...env,MEGA_COMPUTE:compute})).text(),'shell');assert.equal(forwarded,1);
});
test('missing compute binding fails closed; private handler still validates config',async()=>{
 const r=await worker.fetch(new Request(origin+'/api/session'),env);assert.equal(r.status,503);
 const object=new MegaCompute({},env);const response=await object.fetch(new Request(origin+'/api/session'));assert.equal(response.status,503);assert.match(await response.text(),/authentication is not configured/i);
});
test('Bee cron uses only the private binding, and public status rejects unauthenticated or cross-site requests',async()=>{
 let calls=0;const compute={idFromName(n){assert.equal(n,'private-vault');return 'id'},get(){return {fetch(req){calls++;assert.equal(req.url,'https://commonplace-internal.invalid/bee-sync');assert.equal(req.method,'POST');return new Response('{}')}}}};
 await worker.scheduled({}, {...env,BEE_API_TOKEN:'synthetic',BEE_WEB_IMPORT_ENABLED:'true',MEGA_COMPUTE:compute});assert.equal(calls,1);
 await worker.scheduled({}, {...env,MEGA_COMPUTE:compute});assert.equal(calls,1);
 assert.equal(await (await worker.fetch(new Request(origin+'/bee-sync',{method:'POST'}),{...env,MEGA_COMPUTE:compute})).text(),'shell');assert.equal(calls,1);
 const object=new MegaCompute({},env);assert.equal((await object.fetch(new Request(origin+'/api/bee-sync-status',{method:'POST'}))).status,503);
});

test('paused web Bee archive never starts, while other scheduled services remain intact',async()=>{
 const calls=[];
 const compute={idFromName(n){return n},get(id){return {fetch(req){calls.push([id,new URL(req.url).pathname,req.method]);return new Response('{}')}}}};
 const disabled={...env,BEE_API_TOKEN:'synthetic',BEE_WEB_IMPORT_ENABLED:'false',SESSION_KEY:'synthetic',AI:{},MEGA_COMPUTE:compute};
 await worker.scheduled({},disabled);
 assert.deepEqual(calls,[
  ['private-vault','/bee-tasks-sync','POST'],
  ['private-note-index','/note-sync','POST'],
  ['private-photo-index','/photo-sync','POST'],
  ['private-media-archive','/media-archive-sync','POST']
 ]);
 const state={lastRun:'2026-12-31T10:00:00Z',lastSuccess:'2026-12-31T10:00:00Z',counts:{created:7},phase:'idle',queue:[]};
 let writes=0,reads=0;
 const storage={get(key){assert.equal(key,'bee-import-v1');reads++;return state},put(){writes++;throw Error('must not write checkpoint')}};
 const object=new MegaCompute({storage},disabled);
 for(const forced of [false,true]){
  const result=await object.syncBee(forced);
  assert.equal(result.paused,true);assert.equal(result.running,false);assert.equal(result.configured,false);
  assert.equal(result.lastRun,state.lastRun);assert.equal(result.counts.created,7);
 }
 assert.equal(writes,0);assert.equal(reads,2);
 const internal=await object.fetch(new Request('https://commonplace-internal.invalid/bee-sync',{method:'POST'}));
 assert.equal((await internal.json()).paused,true);assert.equal(writes,0);
});
