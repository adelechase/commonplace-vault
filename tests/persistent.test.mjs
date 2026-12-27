import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import worker from '../backend/worker.js';

const origin='https://commonplace.example.test', root='vaultRoot1234567890', note='noteFile1234567890', outside='outsideFile1234567890';
const owner='owner@example.test', scope='https://www.googleapis.com/auth/drive';
const db=new DatabaseSync(':memory:');
function bind(sql,params=[]){return {bind(...args){return bind(sql,args)},async run(){const r=db.prepare(sql).run(...params);return {meta:{changes:Number(r.changes)}}},async first(){return db.prepare(sql).get(...params)||null}}}
const env={APP_ORIGIN:origin,SESSION_KEY:'9a'.repeat(32),GOOGLE_CLIENT_ID:'example.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'test-client-secret',OWNER_EMAIL:owner,VAULT_ID:root,DB:{prepare:sql=>bind(sql)},ASSETS:{fetch:()=>new Response('public shell')}};
let now=Date.now(), refreshed=0, revoked=false, text='Original', version='1', verifierSeen='';
const originalNow=Date.now,originalFetch=globalThis.fetch;
let createdBody='', createdMeta=null, createCount=0;
const rootFile={id:root,name:'Vault',mimeType:'application/vnd.google-apps.folder',capabilities:{canEdit:true},version:'1',trashed:false};
const noteFile=()=>({id:note,name:'Note.md',mimeType:'text/markdown',parents:[root],version,capabilities:{canEdit:true},trashed:false,size:text.length.toString()});
const j=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{'Content-Type':'application/json'}});
globalThis.fetch=async(input,opts={})=>{
  const url=new URL(input);
  if(url.hostname==='oauth2.googleapis.com'){
    const p=new URLSearchParams(opts.body);
    assert.equal(p.get('client_secret'),'test-client-secret');
    if(p.get('grant_type')==='authorization_code'){
      assert.equal(p.get('code'),'valid-code');verifierSeen=p.get('code_verifier');
      return j({access_token:'TEST_ACCESS_1',refresh_token:'TEST_REFRESH_1',expires_in:3600,scope:'openid email '+scope});
    }
    assert.equal(p.get('refresh_token'),'TEST_REFRESH_1');refreshed++;
    return revoked?j({error:'invalid_grant'},400):j({access_token:'TEST_ACCESS_NEW',expires_in:3600});
  }
  if(url.hostname==='openidconnect.googleapis.com')return j({email:owner,email_verified:true,sub:'stable-sub'});
  assert.equal(url.hostname,'www.googleapis.com');
  const id=url.pathname.split('/').at(-1);
  if(id===root)return j(rootFile);
  if(id===outside)return j({id:outside,name:'Private outside.md',mimeType:'text/markdown',parents:['outsideRoot123456789'],version:'1'});
  if(id==='outsideRoot123456789')return j({id,parents:[],mimeType:'application/vnd.google-apps.folder'});
  if(id==='files'&&opts.method==='POST'){
    assert.equal(url.searchParams.get('uploadType'),'multipart');
    const boundary=opts.headers['Content-Type'].split('boundary=')[1];
    const parts=opts.body.split('--'+boundary);
    createdMeta=JSON.parse(parts[1].split('\r\n\r\n')[1].trim());
    createdBody=parts[2].slice(parts[2].indexOf('\r\n\r\n')+4,-2);
    createCount++;
    return j({...createdMeta,id:'createdNote1234567',version:'1',capabilities:{canEdit:true}});
  }
  if(id==='files'&&url.searchParams.get('q')?.includes('name = '))return j({files:createdMeta&&url.searchParams.get('q').includes(createdMeta.name)?[{id:'createdNote1234567',name:createdMeta.name}]:[]});
  if(id==='files')return j({files:[noteFile()]});
  if(id===note){
    if(opts.method==='PATCH'){text=opts.body;version=String(Number(version)+1);return j(noteFile())}
    if(url.searchParams.get('alt')==='media')return new Response(text);
    return j(noteFile());
  }
  throw Error('Unexpected mock request '+url);
};
Date.now=()=>now;
const request=(path,{method='GET',cookie='',body,site='same-origin',requestOrigin=origin}={})=>worker.fetch(new Request(origin+path,{method,headers:{...(method==='POST'?{'Origin':requestOrigin,'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),'Sec-Fetch-Site':site},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
const cookies=r=>r.headers.getSetCookie();
const pair=(r,name)=>cookies(r).find(s=>s.startsWith(name+'=')).split(';')[0];
async function login(){
  const start=await request('/auth/start',{method:'POST',body:{}});
  assert.equal(start.status,200);
  assert.match(cookies(start)[0],/Secure; HttpOnly; SameSite=Lax/);
  const auth=new URL((await start.json()).url);
  assert.equal(auth.origin,'https://accounts.google.com');assert.equal(auth.searchParams.get('access_type'),'offline');
  assert.equal(auth.searchParams.get('code_challenge_method'),'S256');
  const flow=pair(start,'__Host-commonplace_oauth');
  const bad=await request('/auth/callback?state=bad&code=valid-code',{cookie:flow,site:'cross-site'});
  assert.match(bad.headers.get('Location'),/invalid/);
  const callback=await request('/auth/callback?state='+auth.searchParams.get('state')+'&code=valid-code',{cookie:flow,site:'cross-site'});
  assert.equal(callback.status,303);assert.equal(callback.headers.get('Location'),'/');
  assert.equal((await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifierSeen))).byteLength,32);
  const session=pair(callback,'__Host-commonplace_session');
  assert.match(cookies(callback).find(s=>s.startsWith('__Host-commonplace_session=')),/Secure; HttpOnly; SameSite=Lax; Max-Age=34560000/);
  assert(!session.includes('TEST_ACCESS')&&!session.includes('TEST_REFRESH'));
  return session;
}
test('OAuth, refresh, private sessions, vault isolation, save conflict, and logout',async()=>{
  try{
    assert.equal((await request('/api/session')).status,200);
    assert.deepEqual(await (await request('/api/session')).json(),{connected:false});
    assert.equal((await request('/auth/start',{method:'POST',body:{},requestOrigin:'https://evil.test'})).status,403);
    const first=await login(),second=await login();
    const rows=db.prepare('SELECT * FROM sessions').all();assert.equal(rows.length,2);
    assert(rows.every(row=>!row.credentials.includes('TEST_REFRESH')&&!row.credentials.includes('TEST_ACCESS')&&!row.id.includes(first.split('=')[1])));
    assert.deepEqual(await (await request('/api/session',{cookie:first})).json(),{connected:true,root});
    now+=3700*1000;
    assert.deepEqual(await (await request('/api/session',{cookie:first})).json(),{connected:true,root});
    assert.equal(refreshed,1);
    assert.equal((await request('/api/index',{method:'POST',body:{},cookie:first})).status,200);
    const index=await (await request('/api/index',{method:'POST',body:{},cookie:first})).json();assert(index.files.some(f=>f.id===note));
    const read=await(await request('/api/read',{method:'POST',body:{id:note},cookie:first})).json();assert.equal(read.body,'Original');
    const denied=await request('/api/read',{method:'POST',body:{id:outside},cookie:first});assert(denied.status>=400);assert(!JSON.stringify(await denied.json()).includes('Private outside'));
    const initialBody='---\ntype: task\n---\n# Test capture\n- [ ] Do the thing\n';
    const create={parent:root,name:'Capture.md',folder:false,initialBody};
    const created=await request('/api/create',{method:'POST',body:create,cookie:first});
    assert.equal(created.status,200);assert.equal(createdBody,initialBody);assert.deepEqual(createdMeta.parents,[root]);assert.equal(createCount,1);
    const duplicate=await request('/api/create',{method:'POST',body:create,cookie:first});assert(duplicate.status>=400);assert.match((await duplicate.json()).error,/already exists/);assert.equal(createCount,1);
    assert.equal((await request('/api/create',{method:'POST',body:{...create,parent:'outsideRoot123456789'},cookie:first})).status,400);
    assert.equal((await request('/api/create',{method:'POST',body:{...create,folder:true},cookie:first})).status,400);
    assert.equal((await request('/api/create',{method:'POST',body:create,requestOrigin:'https://evil.test',cookie:first})).status,403);
    assert.equal(createCount,1);
    const save=await request('/api/save',{method:'POST',body:{id:note,version:'1',body:'Updated'},cookie:first});assert.equal(save.status,200);assert.equal(text,'Updated');
    assert((await request('/api/save',{method:'POST',body:{id:note,version:'1',body:'Stale'},cookie:first})).status>=400);assert.equal(text,'Updated');
    assert.equal((await request('/api/logout',{method:'POST',body:{},cookie:first,requestOrigin:'https://evil.test'})).status,403);
    const logout=await request('/api/logout',{method:'POST',body:{},cookie:first});assert.equal(logout.status,200);assert.match(cookies(logout)[0],/Max-Age=0/);
    assert.deepEqual(await(await request('/api/session',{cookie:first})).json(),{connected:false});
    assert.deepEqual(await(await request('/api/session',{cookie:second})).json(),{connected:true,root});
    revoked=true;now+=3700*1000;
    assert.deepEqual(await(await request('/api/session',{cookie:second})).json(),{connected:false});
    assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n,0);
  }finally{globalThis.fetch=originalFetch;Date.now=originalNow;db.close()}
});
