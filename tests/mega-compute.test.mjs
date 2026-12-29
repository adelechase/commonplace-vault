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
