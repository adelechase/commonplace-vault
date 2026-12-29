import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import worker from '../backend/worker.js';

const origin='https://commonplace.example.test', root='vaultRoot1234567890', note='noteFile1234567890', outside='outsideFile1234567890';
const attachments='attachFolder123456789', media='photoFile1234567890', nonattachment='otherPhoto1234567890', nested='nestedFolder1234567890';
const folderFile={id:attachments,name:'10 Attachments',mimeType:'application/vnd.google-apps.folder',parents:[root],capabilities:{canEdit:true}};
const nestedFile={id:nested,name:'Photos',mimeType:'application/vnd.google-apps.folder',parents:[attachments]};
const png=Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,0]);
const mediaFile={id:media,name:'Cover.png',version:'photo-v1',mimeType:'image/png',parents:[nested],size:String(png.length),capabilities:{canDownload:true}};
const owner='owner@example.test', scope='https://www.googleapis.com/auth/drive';
const db=new DatabaseSync(':memory:');
function bind(sql,params=[]){return {bind(...args){return bind(sql,args)},async run(){const r=db.prepare(sql).run(...params);return {meta:{changes:Number(r.changes)}}},async first(){return db.prepare(sql).get(...params)||null}}}
const env={APP_ORIGIN:origin,SESSION_KEY:'9a'.repeat(32),GOOGLE_CLIENT_ID:'example.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'test-client-secret',OWNER_EMAIL:owner,VAULT_ID:root,DB:{prepare:sql=>bind(sql)},ASSETS:{fetch:()=>new Response('public shell')}};
let now=Date.now(), refreshed=0, revoked=false, text='Original', version='1', verifierSeen='';
const originalNow=Date.now,originalFetch=globalThis.fetch;
let addressCalls=0;
let createdBody='', createdMeta=null, createCount=0, uploaded=null;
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
  if(url.hostname==='api.geoapify.com'){
    addressCalls++;assert.equal(url.searchParams.get('apiKey'),'test-geo-key');
    assert.equal(url.searchParams.get('lat'),'23.5');assert.equal(url.searchParams.get('lon'),'-45.25');
    return j({results:[{formatted:'123 Example Street, Example City',distance:12,datasource:{attribution:'Example map attribution'}}]});
  }
  assert.equal(url.hostname,'www.googleapis.com');
  const id=url.pathname.split('/').at(-1);
  if(id===root)return j(rootFile);
  if(id===attachments)return j(folderFile);
  if(id===nested)return j(nestedFile);
  if(id===nonattachment)return j({...mediaFile,id:nonattachment,parents:[root]});
  if(id===media){
    if(url.searchParams.get('alt')==='media'){
      assert.equal(opts.headers.Authorization.startsWith('Bearer '),true);
      if(opts.headers.Range){assert.equal(opts.headers.Range,'bytes=0-3');return new Response(png.slice(0,4),{status:206,headers:{'Content-Range':'bytes 0-3/'+png.length,'Content-Length':'4'}})}
      return new Response(png);
    }return j(mediaFile);
  }
  if(id==='files'&&url.searchParams.get('q')?.includes("name = '10 Attachments'"))return j({files:[folderFile]});
  if(id==='files'&&url.searchParams.get('q')?.includes("'"+attachments+"' in parents")){
    if(url.searchParams.get('q').includes('name = '))return j({files:uploaded?[uploaded]:[]});
    return j({files:[nestedFile,...(uploaded?[uploaded]:[])]});
  }
  if(id==='files'&&url.searchParams.get('q')?.includes("'"+nested+"' in parents"))return j({files:[mediaFile]});
  if(id===outside)return j({id:outside,name:'Private outside.md',mimeType:'text/markdown',parents:['outsideRoot123456789'],version:'1'});
  if(id==='outsideRoot123456789')return j({id,parents:[],mimeType:'application/vnd.google-apps.folder'});
  if(id==='files'&&opts.method==='POST'){
    assert.equal(url.searchParams.get('uploadType'),'multipart');
    const boundary=opts.headers['Content-Type'].split('boundary=')[1];
    if(opts.body instanceof Blob){
      const content=new Uint8Array(await opts.body.arrayBuffer()),str=new TextDecoder().decode(content);
      const part=str.split('--'+boundary)[1];
      const meta=JSON.parse(part.split('\r\n\r\n')[1].trim());
      assert.deepEqual(meta.parents,[attachments]);assert.equal(meta.mimeType,'image/png');assert.equal(meta.name,'New cover.png');
      assert(content.some((n,i)=>png.every((v,j)=>content[i+j]===v)));
      uploaded={...meta,id:'uploadedPhoto1234567',size:String(png.length)};return j(uploaded);
    }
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
  const contents=await request('/api/note-find',{method:'POST',cookie:session,body:{query:'original',ids:[note,outside]}});
  assert.equal(contents.status,200);const matched=await contents.json();
  assert.deepEqual(matched,{results:[{id:note,version}],failed:1,checked:2});
  assert.equal((await request('/api/note-find',{method:'POST',body:{query:'original',ids:[note]}})).status,401);
  assert.equal((await request('/api/note-find',{method:'POST',site:'cross-site',cookie:session,body:{query:'original',ids:[note]}})).status,403);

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
    assert.deepEqual(await (await request('/api/session',{cookie:first})).json(),{connected:true,root,photoLocations:true});
    now+=3700*1000;
    assert.deepEqual(await (await request('/api/session',{cookie:first})).json(),{connected:true,root,photoLocations:true});
    assert.equal(refreshed,1);
    assert.equal((await request('/api/index',{method:'POST',body:{},cookie:first})).status,200);
    const index=await (await request('/api/index',{method:'POST',body:{},cookie:first})).json();assert(index.files.some(f=>f.id===note));
    const shallow=await request('/api/index',{method:'POST',cookie:first,body:{shallow:true}});assert.equal(shallow.status,200);
    const batch=await request('/api/today',{method:'POST',cookie:first,body:{ids:[note,outside]}});
    assert.equal(batch.status,200);const batchResults=(await batch.json()).results;assert.equal(batchResults[0].summary.record.type,'note');assert.equal(batchResults[1].error,true);assert(!JSON.stringify(batchResults).includes('Original'));
    assert.equal((await request('/api/today',{method:'POST',cookie:first,body:{ids:[note,note]}})).status,400);
    assert.equal((await request('/api/today',{method:'POST',body:{ids:[note]}})).status,401);
    assert.equal((await request('/api/folder',{method:'POST',cookie:first,body:{id:outside}})).status,400);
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
    assert.equal((await request('/api/attachments',{method:'POST',body:{}})).status,401);
    let listing=await request('/api/attachments',{method:'POST',cookie:first,body:{}});
    assert.equal(listing.status,200);
    assert.deepEqual((await listing.json()).files.map(f=>f.path),['10 Attachments/Photos/Cover.png']);
    assert.equal((await request('/api/attachment-content?id='+media)).status,401);
    const coords={lat:23.5,lon:-45.25};
    assert.equal((await request('/api/photo-location',{method:'POST',body:coords})).status,401);
    const geo=body=>request('/api/photo-location',{method:'POST',cookie:first,body});
    assert.deepEqual(await (await geo(coords)).json(),{enabled:false});
    env.GEOAPIFY_API_KEY='test-geo-key';
    assert.equal((await request('/api/photo-location',{method:'POST',cookie:first,body:coords,requestOrigin:'https://evil.test'})).status,403);
    assert.equal((await geo({lat:999,lon:0})).status,400);
    const resolved=await (await geo(coords)).json();
    assert.equal(resolved.address,'123 Example Street, Example City');assert.equal(resolved.cached,false);
    const reused=await (await request('/api/photo-location',{method:'POST',cookie:second,body:coords})).json();
    assert.equal(reused.address,resolved.address);assert.equal(reused.cached,true);assert.equal(addressCalls,1);
    const row=db.prepare('SELECT * FROM photo_addresses').get();
    assert(!JSON.stringify(row).includes('Example Street')&&!JSON.stringify(row).includes('23.5'));
    const photo={id:media,version:'photo-v1'},edit=(body,cookie=first)=>request('/api/photo-location-edit',{method:'POST',cookie,body});
    assert.equal((await edit({photo,address:'Corrected house'},'')).status,401);
    assert.equal((await edit({photo:{...photo,version:'stale'},address:'Wrong version'})).status,409);
    const fixed=await (await edit({photo,address:'123 Corrected House'})).json();
    assert.equal(fixed.manual,true);assert.equal(fixed.address,'123 Corrected House');
    const corrected=await (await geo({...coords,photo})).json();assert.equal(corrected.address,'123 Corrected House');assert.equal(corrected.manual,true);
    assert.equal((await (await geo(coords)).json()).address,'123 Example Street, Example City');assert.equal(addressCalls,1);
    assert(!JSON.stringify(db.prepare('SELECT * FROM photo_corrections').get()).includes('Corrected House'));
    assert.equal((await edit({photo,reset:true})).status,200);
    assert.equal((await (await geo({...coords,photo})).json()).address,'123 Example Street, Example City');assert.equal(addressCalls,1);
    delete env.GEOAPIFY_API_KEY;

    assert.equal((await request('/api/attachment-content?id='+media,{cookie:first,site:'cross-site'})).status,403);
    assert((await request('/api/attachment-content?id='+nonattachment,{cookie:first})).status>=400);
    const downloaded=await request('/api/attachment-content?id='+media,{cookie:first});
    assert.equal(downloaded.status,200);assert.equal(downloaded.headers.get('Cache-Control'),'no-store');assert.equal(downloaded.headers.get('Cross-Origin-Resource-Policy'),'same-origin');
    assert.equal(downloaded.headers.get('Content-Type'),'image/png');assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()),png);
    const range=await worker.fetch(new Request(origin+'/api/attachment-content?id='+media,{headers:{Cookie:first,Range:'bytes=0-3','Sec-Fetch-Site':'same-origin'}}),env);
    assert.equal(range.status,206);assert.equal(range.headers.get('Content-Range'),'bytes 0-3/'+png.length);
    const attachmentDownload=await request('/api/attachment-content?id='+media+'&download=1',{cookie:first});
    assert.match(attachmentDownload.headers.get('Content-Disposition'),/^attachment/);
    const upload=(name,body=png,requestOrigin=origin)=>worker.fetch(new Request(origin+'/api/attachment-upload',{method:'POST',headers:{Origin:requestOrigin,Cookie:first,'X-Commonplace-Filename':encodeURIComponent(name),'Content-Type':'application/octet-stream'},body}),env);
    assert.equal((await upload('evil.html')).status,400);
    assert.equal((await upload('Fake.png',new TextEncoder().encode('<html>'))).status,415);
    assert.equal((await upload('New cover.png',png,'https://evil.test')).status,403);
    const up=await upload('New cover.png');assert.equal(up.status,200);assert.equal((await up.json()).path,'10 Attachments/New cover.png');
    assert((await upload('New cover.png')).status>=400);
    listing=await request('/api/attachments',{method:'POST',cookie:first,body:{}});
    assert.equal((await listing.json()).files.length,2);
    const save=await request('/api/save',{method:'POST',body:{id:note,version:'1',body:'Updated'},cookie:first});assert.equal(save.status,200);assert.equal(text,'Updated');
    assert((await request('/api/save',{method:'POST',body:{id:note,version:'1',body:'Stale'},cookie:first})).status>=400);assert.equal(text,'Updated');
    const googleFetch=globalThis.fetch;
    const megaEnv={STORAGE_PROVIDER:'mega',MEGA_DAV_URL:'https://storage.example.test/vault/',MEGA_DAV_AUTHORIZATION:'Basic test-only'};
    Object.assign(env,megaEnv);
    try {
      const session=await request('/api/session',{cookie:first});
      assert.deepEqual(await session.json(),{connected:true,root:'mega_vault_root',provider:'MEGA',photoLocations:true});
      const start=await request('/auth/start',{method:'POST',body:{}});
      assert.equal(new URL((await start.json()).url).searchParams.get('scope'),'openid email');
      globalThis.fetch=async (input,options)=>{
        assert.equal(String(input),'https://storage.example.test/vault/');
        assert.equal(options.method,'PROPFIND');
        assert.equal(options.headers.Authorization,'Basic test-only');
        return new Response('<multistatus><response><href>/vault/</href><propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>',{status:207});
      };
      const switched=await request('/api/index',{method:'POST',cookie:first,body:{shallow:true}});
      assert.equal(switched.status,200);
      assert.equal((await switched.json()).files[0].id,'mega_vault_root');
      assert.equal((await request('/api/index',{method:'POST',body:{}})).status,401);
    } finally {
      globalThis.fetch=googleFetch;
      for(const key of Object.keys(megaEnv))delete env[key];
    }
    assert.equal((await request('/api/logout',{method:'POST',body:{},cookie:first,requestOrigin:'https://evil.test'})).status,403);
    const logout=await request('/api/logout',{method:'POST',body:{},cookie:first});assert.equal(logout.status,200);assert.match(cookies(logout)[0],/Max-Age=0/);
    assert.deepEqual(await(await request('/api/session',{cookie:first})).json(),{connected:false});
    assert.deepEqual(await(await request('/api/session',{cookie:second})).json(),{connected:true,root,photoLocations:true});
    revoked=true;now+=3700*1000;
    assert.deepEqual(await(await request('/api/session',{cookie:second})).json(),{connected:false});
    assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n,0);
  }finally{globalThis.fetch=originalFetch;Date.now=originalNow;db.close()}
});
