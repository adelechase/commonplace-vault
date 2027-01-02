import {ReadingWake} from './reading-wake.js';
import {updateReadingEntry,updateProviderResult,updateBookMetadata,mergeTagVocabulary} from './reading-log.js';
import {MAX_COVER,processArchive,storygraphURL,goodreadsURL,readingState,READING_STATES,validISBN} from './media-archive.js';
import {syncBeeTodos,beeTodoStatus,toggleBeeTodo} from './bee-todos.js';
import {syncNoteIndex,noteIndexStatus,queryNoteIndex} from './note-search.js';
import {syncPhotos,photoStatus,queryPhotos,getPhotoAI,editPhotoAI,updatePhotoLocation} from './photo-ai.js';
import {runBeeImport,beeImportStatus} from './bee-import.js';
import {MegaDrive,MEGA_ROOT} from './mega-drive.js';
import {Drive,DRIVE_SCOPE,FOLDER,isNote} from '../drive.js';
import {summarize} from '../today.js';
import {MAX_ATTACHMENT,validName,fileType,validSignature,attachmentType,previewKind} from '../attachments.js';

const SESSION='__Host-commonplace_session', FLOW='__Host-commonplace_oauth';
const AGE=400*86400, FLOW_AGE=600, DAY=86400;
const encoder=new TextEncoder(), decoder=new TextDecoder();
const clock=()=>Math.floor(Date.now()/1000);
const base64url=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unbase64url=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const random=()=>base64url(crypto.getRandomValues(new Uint8Array(32)));
const sha=async s=>base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(s))));
const goodId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{10,4096}$/.test(id);
const cookieValue=(req,name)=>req.headers.get('Cookie')?.split(/;\s*/).find(c=>c.startsWith(name+'='))?.slice(name.length+1)||'';
const cookie=(name,value,age)=>name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age;
const clear=name=>cookie(name,'',0);
const owner=env=>env.OWNER_EMAIL.trim().toLowerCase();
class Problem extends Error {constructor(status,message){super(message);this.status=status;}}
const fail=(status,msg)=>{throw new Problem(status,msg)};
function secureHeaders(extra={}){
  return new Headers({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",...extra});
}
function json(data,status=200,cookies=[]){
  const h=secureHeaders({'Content-Type':'application/json; charset=utf-8'});
  for(const c of cookies)h.append('Set-Cookie',c);
  return new Response(JSON.stringify(data),{status,headers:h});
}
function redirect(to,cookies=[]){
  const h=secureHeaders({Location:to});
  for(const c of cookies)h.append('Set-Cookie',c);
  return new Response(null,{status:303,headers:h});
}
const usesDirectMega = env => env.STORAGE_PROVIDER === 'mega-direct';
const usesMega = env => usesDirectMega(env) || env.STORAGE_PROVIDER === 'mega';
const vaultRoot = env => usesMega(env) ? MEGA_ROOT : env.VAULT_ID;
async function megaDrive(env){
  if(!usesDirectMega(env))return new MegaDrive(env.MEGA_DAV_URL,env.MEGA_DAV_AUTHORIZATION);
  const {DirectMegaDrive}=await import('./direct-mega-drive.js');
  return DirectMegaDrive.open(env);
}
function configured(env){
  return !!(env.DB&&env.GOOGLE_CLIENT_ID&&env.GOOGLE_CLIENT_SECRET&&env.OWNER_EMAIL&&(usesDirectMega(env)?env.MEGA_KEY&&env.MEGA_SESSION&&env.MEGA_FOLDER&&env.MEGA_ROOT_HANDLE:usesMega(env)?env.MEGA_DAV_URL&&env.MEGA_DAV_AUTHORIZATION:goodId(env.VAULT_ID))&&/^[a-f0-9]{64}$/i.test(env.SESSION_KEY||'')&&/^https:\/\/[^/]+$/.test(env.APP_ORIGIN||''));
}
async function key(env){
  const raw=Uint8Array.from(env.SESSION_KEY.match(/../g),x=>parseInt(x,16));
  return crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
}
async function seal(env,obj,aad){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(aad)},await key(env),encoder.encode(JSON.stringify(obj))));
  const bytes=new Uint8Array(iv.length+encrypted.length);bytes.set(iv);bytes.set(encrypted,iv.length);
  return base64url(bytes);
}
async function unseal(env,value,aad){
  const bytes=unbase64url(value);
  return JSON.parse(decoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:encoder.encode(aad)},await key(env),bytes.slice(12))));
}
let schemaPromise;
async function dbReady(env){
  // CREATE is idempotent. D1 persists sessions; no notes or file names are stored.
  if(!schemaPromise)schemaPromise=env.DB.prepare('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, credentials TEXT NOT NULL, expires INTEGER NOT NULL, lock_until INTEGER NOT NULL DEFAULT 0, lock_id TEXT)').run().catch(e=>{schemaPromise=null;throw e});
  await schemaPromise;
}
async function rowFor(env,id){return env.DB.prepare('SELECT * FROM sessions WHERE id = ?').bind(id).first()}
async function remove(env,id){await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(id).run()}
async function exchange(env,params){
  let r,data;
  try{
    r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,...params})});
    data=await r.json();
  }catch{fail(503,'Google authorization is temporarily unavailable. Please retry.')}
  if(!r.ok){
    if(data.error==='invalid_grant')fail(401,'Google access was revoked or expired. Please sign in again.');
    fail(503,'Google authorization is temporarily unavailable. Please retry.');
  }
  if(typeof data.access_token!=='string'||!Number.isFinite(Number(data.expires_in))||Number(data.expires_in)<=0)fail(503,'Google returned an invalid authorization response.');
  return data;
}
async function begin(req,env){
  const state=random(), verifier=random(), challenge=await sha(verifier);
  const record=await seal(env,{state,verifier,until:clock()+FLOW_AGE},'flow:'+env.APP_ORIGIN);
  const params=new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,redirect_uri:env.APP_ORIGIN+'/auth/callback',response_type:'code',scope:'openid email'+(usesMega(env)?'':' '+DRIVE_SCOPE),access_type:'offline',prompt:'consent',state,code_challenge:challenge,code_challenge_method:'S256',login_hint:env.OWNER_EMAIL});
  return json({url:'https://accounts.google.com/o/oauth2/v2/auth?'+params},200,[cookie(FLOW,record,FLOW_AGE)]);
}
async function callback(req,env,url){
  const finish=(status)=>redirect('/?auth='+status,[clear(FLOW)]);
  try{
    const flow=await unseal(env,cookieValue(req,FLOW),'flow:'+env.APP_ORIGIN);
    if(flow.until<clock()||flow.state!==url.searchParams.get('state')||!url.searchParams.get('code'))return finish(url.searchParams.has('error')?'cancelled':'invalid');
    const data=await exchange(env,{code:url.searchParams.get('code'),code_verifier:flow.verifier,grant_type:'authorization_code',redirect_uri:env.APP_ORIGIN+'/auth/callback'});
    if(!usesMega(env)&&(!data.refresh_token||!(data.scope||'').split(' ').includes(DRIVE_SCOPE)))return finish('permission');
    const profileResponse=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{redirect:'error',headers:{Authorization:'Bearer '+data.access_token}});
    if(!profileResponse.ok)return finish('google');
    const profile=await profileResponse.json();
    if(profile.email_verified!==true||profile.email?.toLowerCase()!==owner(env)||typeof profile.sub!=='string')return finish('account');
    // Confirm the authorized account can access exactly the selected vault before creating its session.
    const rootId=vaultRoot(env);
    const drive=usesMega(env)?await megaDrive(env):new Drive(data.access_token,Number(data.expires_in),rootId);
    const {value:root}=await (usesMega(env)?drive.verifyInVault(rootId):drive.metadata(rootId));
    if(root.mimeType!==FOLDER||root.trashed)return finish('vault');
    await dbReady(env);
    const sid=random(), id=await sha(sid);
    const identity={email:owner(env),sub:profile.sub};
    const creds=usesMega(env)?identity:{...identity,access:data.access_token,refresh:data.refresh_token,accessUntil:clock()+Number(data.expires_in)};
    await env.DB.prepare('INSERT INTO sessions (id,credentials,expires) VALUES (?,?,?)').bind(id,await seal(env,creds,'session:'+id),clock()+AGE).run();
    const old=cookieValue(req,SESSION);
    if(/^[A-Za-z0-9_-]{43}$/.test(old))await remove(env,await sha(old));
    return redirect('/',[clear(FLOW),cookie(SESSION,sid,AGE)]);
  }catch{return finish('google')}
}
async function session(req,env){
  const sid=cookieValue(req,SESSION);
  if(!/^[A-Za-z0-9_-]{43}$/.test(sid))fail(401,'Please sign in to Commonplace.');
  await dbReady(env);
  const id=await sha(sid), row=await rowFor(env,id);
  if(!row||row.expires<=clock())fail(401,'Your session has expired. Please sign in again.');
  let creds;
  try{creds=await unseal(env,row.credentials,'session:'+id)}catch{fail(401,'Your session is no longer valid. Please sign in again.')}
  if(creds.email!==owner(env))fail(401,'Your session is no longer valid. Please sign in again.');
  return {sid,id,row,creds};
}
async function fresh(env,s,force=false){
  if(!force&&s.creds.accessUntil>clock()+90)return s.creds;
  const lock=random();
  const result=await env.DB.prepare('UPDATE sessions SET lock_until=?, lock_id=? WHERE id=? AND expires>? AND lock_until<=?').bind(clock()+45,lock,s.id,clock(),clock()).run();
  if(!result.meta.changes)fail(503,'Connection renewal is in progress. Please retry in a moment.');
  try{
    const row=await rowFor(env,s.id);
    if(!row||row.expires<=clock())fail(401,'Please sign in again.');
    const latest=await unseal(env,row.credentials,'session:'+s.id);
    if(latest.accessUntil>clock()+90&&(!force||latest.access!==s.creds.access)){s.creds=latest;return latest}
    let data;
    try{data=await exchange(env,{refresh_token:latest.refresh,grant_type:'refresh_token'})}
    catch(e){if(e.status===401)await remove(env,s.id);throw e}
    const next={...latest,access:data.access_token,accessUntil:clock()+Number(data.expires_in),refresh:data.refresh_token||latest.refresh};
    const saved=await env.DB.prepare('UPDATE sessions SET credentials=? WHERE id=? AND lock_id=? AND expires>?').bind(await seal(env,next,'session:'+s.id),s.id,lock,clock()).run();
    if(!saved.meta.changes)fail(401,'This device was signed out. Please sign in again.');
    s.creds=next;return next;
  }finally{await env.DB.prepare('UPDATE sessions SET lock_until=0, lock_id=NULL WHERE id=? AND lock_id=?').bind(s.id,lock).run()}
}
async function withDrive(env,s,fn){
  if(usesMega(env))return fn(await megaDrive(env));
  let creds=await fresh(env,s);
  try{return await fn(new Drive(creds.access,creds.accessUntil-clock(),env.VAULT_ID))}
  catch(e){
    if(e.status!==401)throw e;
    creds=await fresh(env,s,true);
    try{return await fn(new Drive(creds.access,creds.accessUntil-clock(),env.VAULT_ID))}
    catch(second){if(second.status===401){await remove(env,s.id);fail(401,'Google access is no longer valid. Please sign in again.')}throw second}
  }
}
async function touch(env,s){
  if(s.row.expires<clock()+AGE-DAY)await env.DB.prepare('UPDATE sessions SET expires=? WHERE id=? AND expires>?').bind(clock()+AGE,s.id,clock()).run();
  return cookie(SESSION,s.sid,AGE);
}
async function jsonBody(req){
  if(!(req.headers.get('Content-Type')||'').startsWith('application/json'))fail(415,'Expected JSON.');
  const reader=req.body?.getReader();if(!reader)fail(400,'Missing request.');
  const pieces=[];let size=0;
  try{
    for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>6_000_000){await reader.cancel();fail(413,'Request is too large.')}pieces.push(value)}
    const bytes=new Uint8Array(size);let i=0;for(const p of pieces){bytes.set(p,i);i+=p.length}
    const data=JSON.parse(decoder.decode(bytes));if(!data||typeof data!=='object'||Array.isArray(data))fail(400,'Invalid request.');return data;
  }catch(e){if(e instanceof Problem)throw e;fail(400,'Invalid request.')}
}
async function vaultOperation(req,env,s,action){
  const body=await jsonBody(req);
  return withDrive(env,s,async drive=>{
    if(action==='index')return {files:[...(await drive.index(body.shallow===true)).values()]};
    if(action==='folder'){
      if(!goodId(body.id))fail(400,'Invalid folder.');
      return {files:await drive.listFolder(body.id)};
    }
    if(action==='note-find'){
      // On-demand owner search, using the same vault read path as opening a
      // note. No note body, token index, or query is persisted or sent to AI.
      const query=typeof body.query==='string'?body.query.trim().normalize('NFKC').toLowerCase():'';
      if(!query||query.length>300||!Array.isArray(body.ids)||body.ids.length<1||body.ids.length>12||!body.ids.every(goodId)||new Set(body.ids).size!==body.ids.length)fail(400,'Select up to twelve notes and a search term.');
      const terms=query.match(/[\p{L}\p{N}]+/gu)||[];
      const results=[];let failed=0;
      for(let i=0;i<body.ids.length;i+=4){
        const group=body.ids.slice(i,i+4),notes=await drive.readBatch(group);
        for(let j=0;j<notes.length;j++){
          const r=notes[j];
          if(r.status!=='fulfilled'){failed++;continue}
          const hay=r.value.body.normalize('NFKC').toLowerCase();
          if(hay.includes(query)||(terms.length>1&&terms.every(t=>hay.includes(t))))results.push({id:group[j],version:String(r.value.file.version)});
        }
      }
      return {results,failed,checked:body.ids.length};
    }
    if(action==='today'){
      if(!Array.isArray(body.ids)||body.ids.length<1||body.ids.length>6||!body.ids.every(goodId)||new Set(body.ids).size!==body.ids.length)fail(400,'Select up to six distinct notes.');
      const results=await drive.readBatch(body.ids);
      return {results:results.map((r,i)=>r.status==='fulfilled'?{id:body.ids[i],version:r.value.file.version,summary:summarize(r.value)}:{id:body.ids[i],error:true})};
    }
    if(action==='read'||action==='save'){
      if(!goodId(body.id))fail(400,'Invalid note.');
      const verified=await drive.verifyInVault(body.id),file=verified.value;
      if(!isNote(file))fail(400,'Select a Markdown file in the vault.');
      drive.files.set(file.id,file);
      if(action==='read')return drive.read(file.id,verified);
      if(typeof body.version!=='string'||typeof body.body!=='string')fail(400,'Invalid note version or body.');
      return drive.save({file:{id:file.id,version:body.version}},body.body);
    }
    if(action==='create'){
      if(!goodId(body.parent)||typeof body.name!=='string'||!body.name.trim()||body.name!==body.name.trim()||body.name.length>180||body.name.startsWith('.')||/[\\/\u0000-\u001f]/.test(body.name)||typeof body.folder!=='boolean'||(!body.folder&&!/\.md$/i.test(body.name)))fail(400,'Invalid name or folder.');
      if(body.initialBody!==undefined&&(body.folder||typeof body.initialBody!=='string'||new Blob([body.initialBody]).size>5_000_000))fail(400,'Invalid initial note content.');
      const {value:p}=await drive.verifyInVault(body.parent);
      if(p.mimeType!==FOLDER)fail(400,'Select a vault folder.');
      drive.files.set(p.id,p);
      return drive.create(p.id,body.name,body.folder,body.initialBody);
    }
    fail(404,'Not found.');
  });
}
async function uploadAttachment(req,env,s,archive=false){
  let name;
  try{name=decodeURIComponent(req.headers.get('X-Commonplace-Filename')||'')}catch{fail(400,'Invalid filename.')}
  if(archive&&!/^(book|movie)-[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/i.test(name))fail(400,'Invalid media archive filename.');
  const limit=archive?MAX_COVER:MAX_ATTACHMENT;
  if(!validName(name))fail(400,'Use a supported media filename without slashes, brackets or # characters.');
  if(req.headers.get('Content-Type')!=='application/octet-stream')fail(415,'Expected a media file.');
  if(Number(req.headers.get('Content-Length')||0)>limit)fail(413,archive?'Cover photos must be 12 MB or smaller.':'Files must be 25 MB or smaller.');
  const reader=req.body?.getReader();if(!reader)fail(400,'Choose a file.');
  const parts=[];let size=0;
  for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();fail(413,archive?'Cover photos must be 12 MB or smaller.':'Files must be 25 MB or smaller.')}parts.push(value)}
  const blob=new Blob(parts);
  if(!size||!validSignature(fileType(name),new Uint8Array(await blob.slice(0,32).arrayBuffer())))fail(415,'The file content does not match the selected media format.');
  return withDrive(env,s,drive=>archive?drive.uploadMediaArchive(name,blob):drive.uploadAttachment(name,blob));
}
async function mediaResponse(req,env,s,url,archive=false){
  const id=url.searchParams.get('id'),range=req.headers.get('Range');
  if(!goodId(id))fail(400,'Invalid attachment.');
  if(range&&!/^bytes=(?:[0-9]+-[0-9]*|-[0-9]+)$/.test(range))fail(416,'Only a single byte range is supported.');
  const {file,response}=await withDrive(env,s,drive=>drive.downloadAttachment(id,range,archive));
  const type=attachmentType(file);
  const inline=url.searchParams.get('download')!=='1'&&previewKind(file.name)!=='download';
  const name=encodeURIComponent(file.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
  const headers=secureHeaders({'Content-Type':inline?type:'application/octet-stream','Content-Disposition':(inline?'inline':'attachment')+"; filename*=UTF-8''"+name,'Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox; frame-ancestors 'none'"});
  for(const h of ['Content-Range','Content-Length','Accept-Ranges']){const v=response.headers.get(h);if(v)headers.set(h,v)}
  headers.append('Set-Cookie',await touch(env,s));
  return new Response(response.body,{status:response.status,headers});
}
// Reverse geocoding is owner-authenticated. The lookup receives only GPS
// coordinates, never an image, filename, account, or note. Database keys are
// HMACs and cached addresses are encrypted with the existing session key.
let addressSchema;
const addressInFlight=new Map();
async function addressKey(env,lat,lon){
  const raw=Uint8Array.from(env.SESSION_KEY.match(/../g),x=>parseInt(x,16));
  const secret=await crypto.subtle.importKey('raw',raw,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC',secret,encoder.encode('photo-address:v1:'+lat.toFixed(6)+','+lon.toFixed(6)))));
}
async function photoCorrectionKey(env,photo){
  if(!photo||!goodId(photo.id)||typeof photo.version!=='string'||!photo.version||photo.version.length>256)fail(400,'Invalid photo reference.');
  const raw=Uint8Array.from(env.SESSION_KEY.match(/../g),x=>parseInt(x,16));
  const secret=await crypto.subtle.importKey('raw',raw,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC',secret,encoder.encode('photo-correction:v1:'+JSON.stringify([photo.id,photo.version])))));
}
async function ensureAddressSchema(env){
  if(!addressSchema)addressSchema=Promise.all([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS photo_addresses (id TEXT PRIMARY KEY, result TEXT NOT NULL, expires INTEGER NOT NULL)').run(),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS photo_address_quota (day TEXT PRIMARY KEY, total INTEGER NOT NULL)').run(),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS photo_corrections (id TEXT PRIMARY KEY, result TEXT NOT NULL)').run()
  ]).catch(e=>{addressSchema=null;throw e});
  await addressSchema;
}
async function readPhotoCorrection(env,photo){
  const id=await photoCorrectionKey(env,photo);await ensureAddressSchema(env);
  const saved=await env.DB.prepare('SELECT result FROM photo_corrections WHERE id=?').bind(id).first();
  if(!saved)return null;
  return {...await unseal(env,saved.result,'photo-correction:'+id),enabled:true,manual:true,cached:true};
}
async function editPhotoAddress(req,env,s){
  const {photo,address,reset}=await jsonBody(req);
  const id=await photoCorrectionKey(env,photo);await ensureAddressSchema(env);
  // Validate against the real vault on edits; do not modify the photograph.
  const {value:file}=await withDrive(env,s,drive=>drive.verifyInVault(photo.id));
  if(previewKind(file.name)!=='image'||String(file.version)!==photo.version)fail(409,'The photograph has changed. Refresh the vault and try again.');
  if(reset===true){
    await env.DB.prepare('DELETE FROM photo_corrections WHERE id=?').bind(id).run();
    await updateIndexedAddress(env,photo,null);
    return {ok:true,reset:true};
  }
  const corrected=addressText(address,300);
  if(!corrected||typeof address!=='string'||address.length>300)fail(400,'Enter a location up to 300 characters.');
  await env.DB.prepare('INSERT INTO photo_corrections (id,result) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET result=excluded.result').bind(id,await seal(env,{address:corrected},'photo-correction:'+id)).run();
  await updateIndexedAddress(env,photo,corrected);
  return {enabled:true,manual:true,address:corrected};
}
const addressText=(value,max=300)=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max):'';
async function reverseAddress(req,env){
  const {lat,lon,photo}=await jsonBody(req);
  if(photo!==undefined){const correction=await readPhotoCorrection(env,photo);if(correction)return correction;}
  if(lat===undefined&&lon===undefined&&photo!==undefined)return {enabled:false};
  if(typeof lat!=='number'||typeof lon!=='number'||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)fail(400,'Invalid photograph coordinates.');
  if(!env.GEOAPIFY_API_KEY)return {enabled:false};
  await ensureAddressSchema(env);
  const id=await addressKey(env,lat,lon),aad='photo-address:'+id;
  const saved=await env.DB.prepare('SELECT result,expires FROM photo_addresses WHERE id=?').bind(id).first();
  if(saved&&saved.expires>clock()){
    try{return {...await unseal(env,saved.result,aad),cached:true}}catch{/* key rotation or corrupted cache; resolve again */}
  }
  if(addressInFlight.has(id))return addressInFlight.get(id);
  const lookup=async()=>{
    const day=new Date().toISOString().slice(0,10);
    const quota=await env.DB.prepare('INSERT INTO photo_address_quota (day,total) VALUES (?,1) ON CONFLICT(day) DO UPDATE SET total=total+1 WHERE total<1000').bind(day).run();
    if(!quota.meta.changes)fail(429,'Daily address lookup limit reached.');
    const url=new URL('https://api.geoapify.com/v1/geocode/reverse');
    url.search=new URLSearchParams({lat:String(lat),lon:String(lon),limit:'1',format:'json',apiKey:env.GEOAPIFY_API_KEY}).toString();
    let response,result;
    try{
      response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(7000)});
      if(!response.ok)fail(503,'Address lookup is unavailable. Coordinates are still available.');
      const body=await response.json();
      if(!Array.isArray(body.results))fail(503,'Address lookup is unavailable.');
      const candidate=body.results[0];
      // A nearby address is not proof that the photo was taken at that house.
      // Use a street/locality fallback for an unexpectedly distant match.
      const distant=Number.isFinite(candidate?.distance)&&candidate.distance>100;
      const address=distant?[candidate?.street,candidate?.city||candidate?.town||candidate?.village,candidate?.state,candidate?.country].map(x=>addressText(x,100)).filter(Boolean).join(', '):addressText(candidate?.formatted);
      result={enabled:true,address,attribution:addressText(candidate?.datasource?.attribution,200)||'© OpenStreetMap contributors'};
    }catch(e){if(e instanceof Problem)throw e;fail(503,'Address lookup is unavailable. Coordinates are still available.')}
    // Successful addresses remain reusable across signed-in devices; a missed
    // match is retried after a day. Transient failures are never stored.
    const expires=result.address?253402300799:clock()+DAY;
    await env.DB.prepare('INSERT INTO photo_addresses (id,result,expires) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET result=excluded.result,expires=excluded.expires').bind(id,await seal(env,result,aad),expires).run();
    return {...result,cached:false};
  };
  const promise=lookup().finally(()=>addressInFlight.delete(id));addressInFlight.set(id,promise);
  return promise;
}
const POST_PATHS=new Set(['/auth/start','/api/index','/api/folder','/api/today','/api/note-find','/api/read','/api/save','/api/create','/api/logout','/api/attachments','/api/attachment-upload','/api/photo-location','/api/photo-location-edit']);
async function backendFetch(req,env){
  const url=new URL(req.url), path=url.pathname;
  if(!path.startsWith('/api/')&&!path.startsWith('/auth/'))return env.ASSETS.fetch(req);
  if(!configured(env))return json({error:'Commonplace authentication is not configured yet.'},503);
  if(url.origin!==env.APP_ORIGIN)return json({error:'Use the configured Commonplace web address.'},403);
  // No CORS and no cross-site API requests. The OAuth callback is the only cross-site entry.
  if(req.method==='POST'&&(req.headers.get('Origin')!==env.APP_ORIGIN||req.headers.get('Sec-Fetch-Site')==='cross-site'))return json({error:'Cross-site request blocked.'},403);
  if(path.startsWith('/api/')&&req.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'Cross-site request blocked.'},403);
  if(POST_PATHS.has(path)&&req.method!=='POST')return json({error:'Method not allowed.'},405);
  try{
    if(path==='/auth/start')return await begin(req,env);
    if(path==='/auth/callback'&&req.method==='GET')return await callback(req,env,url);
    if(path==='/api/logout'){
      const sid=cookieValue(req,SESSION);
      if(/^[A-Za-z0-9_-]{43}$/.test(sid)){await dbReady(env);await remove(env,await sha(sid))}
      return json({ok:true},200,[clear(SESSION),clear(FLOW)]);
    }
    if(path==='/api/session'&&req.method==='GET'){
      try{const s=await session(req,env);if(!usesMega(env))await fresh(env,s);return json({connected:true,root:vaultRoot(env),...(usesMega(env)?{provider:'MEGA'}:{}),photoLocations:true,...(env.GEOAPIFY_API_KEY?{addressLookup:true}:{})},200,[await touch(env,s)])}
      catch(e){if(e.status===401)return json({connected:false},200,[clear(SESSION)]);throw e}
    }
    if(path==='/api/attachment-content'){
      if(req.method!=='GET')fail(405,'Method not allowed.');
      return await mediaResponse(req,env,await session(req,env),url);
    }
    if(!POST_PATHS.has(path)||!path.startsWith('/api/'))return json({error:'Not found.'},404);
    const s=await session(req,env);
    const result=path==='/api/photo-location-edit'?await editPhotoAddress(req,env,s):path==='/api/photo-location'?await reverseAddress(req,env):path==='/api/attachments'?await withDrive(env,s,drive=>drive.listAttachments()):path==='/api/attachment-upload'?await uploadAttachment(req,env,s):await vaultOperation(req,env,s,path.slice(5));
    return json(result,200,[await touch(env,s)]);
  }catch(e){
    // Do not log exceptions: OAuth requests may contain sensitive data.
    const status=e instanceof Problem?e.status:e.status===401?401:400;
    const message=e instanceof Problem?e.message:e.status===401?'Google access expired. Please sign in again.':typeof e.message==='string'&&/^MEGA storage is temporarily unavailable|^MEGA folder listing exceeds|^Google Drive \(|^This note |^The note |^Note |^Select |^Cannot |^Unable |^An item |^A file |^Invalid initial note content|^The file |^The selected |^There is |^This file /.test(e.message)?e.message:'The request could not be completed. Please retry.';
    return json({error:message},status,status===401?[clear(SESSION)]:[]);
  }
 }

// The scheduled path is available only via the private Durable Object binding.
// Ordinary browser requests still require a valid Commonplace owner session.
const PHOTO_INTERNAL_URL='https://commonplace-internal.invalid/photo-sync';
const PHOTO_LOCATION_URL='https://commonplace-internal.invalid/photo-index-location';
async function updateIndexedAddress(env,photo,address){
  // This is a best-effort derived index, not the source of the address.
  if(!env.AI||!env.MEGA_COMPUTE)return;
  try{await env.MEGA_COMPUTE.get(env.MEGA_COMPUTE.idFromName('private-photo-index')).fetch(new Request(PHOTO_LOCATION_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({photo,address})}));}catch{}
}
const photoPaths=new Set(['/api/photo-ai-status','/api/photo-ai-now','/api/photo-ai-search','/api/photo-ai-detail','/api/photo-ai-edit']);
const BEE_INTERNAL_URL='https://commonplace-internal.invalid/bee-sync';
// Explicit opt-in: native Android owns archive writes during migration.
const webBeeImportEnabled=env=>env.BEE_WEB_IMPORT_ENABLED==='true'&&!!env.BEE_API_TOKEN&&usesDirectMega(env);
const BEE_TASKS_INTERNAL_URL='https://commonplace-internal.invalid/bee-tasks-sync';
const beeTaskPaths=new Set(['/api/bee-todo-status','/api/bee-todo-now','/api/bee-todo-toggle']);
const NOTE_INTERNAL_URL='https://commonplace-internal.invalid/note-sync';
const MEDIA_INTERNAL_URL='https://commonplace-internal.invalid/media-archive-sync';
const archivePaths=new Set(['/api/media-archive','/api/media-archive-upload','/api/media-archive-image','/api/media-archive-details','/api/media-archive-retry','/api/media-archive-edit','/api/media-archive-reading-status','/api/media-archive-reading-log','/api/media-archive-reading-save','/api/media-archive-reading-result','/api/media-archive-reading-metadata','/api/media-archive-reading-tags','/api/media-archive-reading-wake-test']);
const notePaths=new Set(['/api/note-search','/api/note-search-status','/api/note-search-now']);
export class MegaCompute {
  constructor(state,env){this.env=env;this.state=state;this.beeRun=null;this.photoRun=null;this.noteRun=null;this.todoRun=null;this.todoAction=null;this.archiveRun=null;this.archiveAction=false;this.readingWake=new ReadingWake(state.storage,env);}
  async syncBee(force=false){
    if(!webBeeImportEnabled(this.env)){
      // Preserve the checkpoint and counters; neither scheduled nor manual requests can write.
      if(this.beeRun)await this.beeRun;
      return {...(this.state?.storage?await beeImportStatus(this.state.storage,false):{configured:false,phase:'not_started',counts:{}}),paused:true,running:false};
    }
    if(!this.state?.storage)return {configured:false,phase:'not_started',counts:{}};
    if(this.beeRun)return {...await beeImportStatus(this.state.storage,true),running:true};
    const work=runBeeImport({storage:this.state.storage,token:this.env.BEE_API_TOKEN,openDrive:()=>megaDrive(this.env),force});
    this.beeRun=work;
    try{return await work;}finally{this.beeRun=null;}
  }
  async syncPhotoIndex(force=false){
    if(!this.env.AI||!usesDirectMega(this.env))return {configured:false};
    if(this.photoRun)return {...await photoStatus(this.state.storage),running:true};
    this.photoRun=syncPhotos({storage:this.state.storage,ai:this.env.AI,openDrive:()=>megaDrive(this.env),force,resolveLocation:async(f,coords)=>{
      const body={photo:{id:f.id,version:String(f.version)},...(coords||{})};
      const result=await reverseAddress(new Request(this.env.APP_ORIGIN+'/api/photo-location',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),this.env);
      return result.address;
    }});
    try{return await this.photoRun}finally{this.photoRun=null;}
  }
  async syncNotes(force=false){
    if(!usesDirectMega(this.env)||!this.state.storage?.sql)return {configured:false};
    if(this.noteRun)return {...await noteIndexStatus(this.state.storage),running:true};
    this.noteRun=syncNoteIndex({storage:this.state.storage,secret:this.env.SESSION_KEY,openDrive:()=>megaDrive(this.env),force});
    try{return await this.noteRun}finally{this.noteRun=null;}
  }
  async syncTasks(){
    const env=this.env,storage=this.state.storage;
    if(!env.BEE_API_TOKEN||!usesDirectMega(env))return {configured:false};
    if(this.todoRun||this.todoAction)return {...await beeTodoStatus(storage),running:true};
    this.todoRun=syncBeeTodos({storage,token:env.BEE_API_TOKEN,openDrive:()=>megaDrive(env)});
    try{return await this.todoRun;}finally{this.todoRun=null;}
  }
  async signalReadingChange(){
    try{if(await this.readingWake.enqueue())this.state.waitUntil(this.readingWake.flush().catch(()=>{}));}catch{}
  }
  async syncArchive(id=null,force=false){
    if(!usesDirectMega(this.env)||!this.env.AI||!this.state.storage)return {processed:0};
    if(this.archiveRun||this.archiveAction)return {processed:0,running:true};
    this.archiveRun=(async()=>{
      const storage=this.state.storage;
      if(!force&&!id&&(!(await storage.get('archive-active'))||(await storage.get('archive-next')||0)>Date.now()))return {processed:0,idle:true};
      const result=await processArchive({drive:await megaDrive(this.env),storage,ai:this.env.AI,id});
      await storage.put('archive-next',result.idle?Date.now()+1800000:Date.now());
      if(result.readingWake)await this.signalReadingChange();
      return result;
    })();
    try{return await this.archiveRun}finally{this.archiveRun=null}
  }
  async fetch(req){
    const url=new URL(req.url),env=this.env;
    if(req.method==='POST'&&req.url===MEDIA_INTERNAL_URL){
      // Only retry a previously queued delivery here; do not wake Dot without a change.
      this.state.waitUntil(this.readingWake.flush().catch(()=>{}));
      return json(await this.syncArchive().catch(()=>({processed:0,retry:true})));
    }
    if(archivePaths.has(url.pathname)){
      if(!configured(env)||!usesDirectMega(env))return json({error:'Media Archive unavailable.'},503);
      if(url.origin!==env.APP_ORIGIN||req.headers.get('Sec-Fetch-Site')==='cross-site'||(req.method==='POST'&&req.headers.get('Origin')!==env.APP_ORIGIN))return json({error:'Cross-site request blocked.'},403);
      let writeLocked=false;
      try{
        const s=await session(req,env),path=url.pathname;
        if(path==='/api/media-archive-image'){
          if(req.method!=='GET')fail(405,'Method not allowed.');
          return await mediaResponse(req,env,s,url,true);
        }
        if(req.method!=='POST')fail(405,'Method not allowed.');
        if(path==='/api/media-archive-upload'){
          const file=await uploadAttachment(req,env,s,true);
          await this.state.storage.put('archive-active',true);await this.state.storage.put('archive-next',0);
          this.state.waitUntil(this.syncArchive(null,true).catch(()=>{}));
          return json({file},200,[await touch(env,s)]);
        }
        const body=await jsonBody(req);
        if(path==='/api/media-archive-reading-wake-test'){
          if(body.test!==true)fail(400,'Confirm a notification-only test.');
          if(!await this.readingWake.enqueue())fail(503,'Reading notification is not configured.');
          const delivered=await this.readingWake.flush();
          if(!delivered)fail(503,'Reading notification is waiting for delivery ('+(this.readingWake.lastFailure||'not confirmed')+').');
          return json({delivered:true});
        }
        if(['/api/media-archive-reading-status','/api/media-archive-edit','/api/media-archive-reading-save','/api/media-archive-reading-result','/api/media-archive-reading-metadata','/api/media-archive-reading-tags'].includes(path)){
          if(this.archiveRun||this.archiveAction)fail(409,'Another archive operation is running; try again shortly.');
          this.archiveAction=true;writeLocked=true;
        }
        const drive=await megaDrive(env);
        if(path==='/api/media-archive')return json({files:await drive.listMediaArchive()});
        if(path==='/api/media-archive-reading-log')return json(await drive.readReadingLog());
        if(['/api/media-archive-reading-save','/api/media-archive-reading-result','/api/media-archive-reading-metadata','/api/media-archive-reading-tags'].includes(path)){
          const current=await drive.readReadingLog();let next;
          if(path.endsWith('-tags')){
            let vocabulary;try{vocabulary=mergeTagVocabulary(current.vocabulary,body.tags)}catch(e){fail(400,e.message);}
            return json(await drive.saveReadingLog(current.records,current.version,vocabulary));
          }
          try{next=path.endsWith('-save')?updateReadingEntry(current.records,body):path.endsWith('-metadata')?updateBookMetadata(current.records,body):updateProviderResult(current.records,body)}catch(e){fail(/changed/.test(e.message)?409:400,e.message);}
          // Remember explicitly saved labels even if the user later removes them from a book.
          const changed=next.find(r=>r.id===body.id);
          const additions=path.endsWith('-save')?[...(changed?.tags?.commonplace||[]),...(changed?.tags?.goodreads||[]),...(changed?.tags?.storygraph||[])]:[];
          const vocabulary=additions.length?mergeTagVocabulary(current.vocabulary,additions):current.vocabulary;
          const saved=await drive.saveReadingLog(next,current.version,vocabulary);
          if(path.endsWith('-save')&&body.queue===true&&changed?.queued&&changed.revision!==current.records.find(r=>r.id===body.id)?.revision)await this.signalReadingChange();
          return json(saved);
        }
        if(!goodId(body.id))fail(400,'Select an archive image.');
        const {file,details,detailVersion}=await drive.archiveDetails(body.id);
        const response=(d,dv)=>({details:d,detailVersion:dv,storygraphURL:d?storygraphURL(d):'',goodreadsURL:d?goodreadsURL(d):''});
        if(path==='/api/media-archive-details')return json(response(details,detailVersion));
        if(path==='/api/media-archive-retry'){
          if(this.archiveRun)return json({processed:0,running:true});
          return json(await this.syncArchive(body.id));
        }
        if(path==='/api/media-archive-reading-status'||path==='/api/media-archive-edit'){
          if(body.detailVersion!==detailVersion)fail(409,'Media details changed. Refresh and retry.');
          if(path==='/api/media-archive-reading-status'){
            if(body.version!==file.version||!details||details.kind!=='book'||details.state!=='identified'||!['storygraph','goodreads'].includes(body.provider)||!READING_STATES.includes(body.state))fail(400,'Invalid book sync status.');
            let next;try{next=readingState(details,body.provider,body.state)}catch(e){if(e.message==='already_read_hold')fail(409,'This book is already read. Clear the hold only if you intend to add it again.');throw e;}
            const updated=await drive.saveArchiveDetails(body.id,file.version,next);
            const {detailVersion:dv,...d}=updated;
            if(body.state==='unverified'&&details[body.provider]!=='unverified')await this.signalReadingChange();
            return json(response(d,dv));
          }
          if(body.version!==file.version)fail(409,'The photograph changed.');
          const kind=file.name.split('-')[0],str=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
          const title=str(body.title,240),creator=str(body.creator,200),isbn=kind==='book'?validISBN(body.isbn):'',year=kind==='movie'?str(body.year,4):'';
          if(!title&&!isbn)fail(400,'Enter the title or a valid ISBN.');
          const identityChanged=!details||details.title!==title||details.creator!==creator||details.isbn!==isbn;
          const stateFor=provider=>kind!=='book'?null:!identityChanged&&READING_STATES.includes(details?.[provider])?details[provider]:'unverified';
          const updated=await drive.saveArchiveDetails(body.id,file.version,{kind,title,creator,isbn,year,state:'identified',updatedAt:new Date().toISOString(),storygraph:stateFor('storygraph'),goodreads:stateFor('goodreads')});
          const {detailVersion:dv,...d}=updated;
          if(kind==='book'&&(identityChanged||details?.state!=='identified'))await this.signalReadingChange();
          return json(response(d,dv));
        }
      }catch(e){return json({error:e instanceof Problem?e.message:e.status===401?'Please sign in to Commonplace.':'Media Archive temporarily unavailable.'},e.status||503);}finally{if(writeLocked)this.archiveAction=false;}
    }
    if(req.method==='POST'&&req.url===BEE_TASKS_INTERNAL_URL)return json(await this.syncTasks());
    if(beeTaskPaths.has(url.pathname)){
      if(req.method!=='POST')return json({error:'Method not allowed.'},405);
      if(!configured(env))return json({error:'Commonplace is not configured.'},503);
      if(url.origin!==env.APP_ORIGIN||req.headers.get('Origin')!==env.APP_ORIGIN||req.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'Cross-site request blocked.'},403);
      try{
        await session(req,env);const body=await jsonBody(req),storage=this.state.storage,enabled=!!env.BEE_API_TOKEN&&usesDirectMega(env);
        if(url.pathname==='/api/bee-todo-status')return json({...await beeTodoStatus(storage,enabled),running:!!this.todoRun});
        if(url.pathname==='/api/bee-todo-now')return json(await this.syncTasks());
        if(!enabled)fail(503,'Bee tasks are not configured.');
        if(!goodId(body.id)||typeof body.version!=='string'||body.version.length>256||typeof body.completed!=='boolean')fail(400,'Invalid linked task.');
        if(this.todoRun)await this.todoRun;
        if(this.todoAction)fail(409,'Another task is being updated. Please retry.');
        // Only this explicitly requested action writes completion to Bee.
        this.todoAction=toggleBeeTodo({storage,token:env.BEE_API_TOKEN,openDrive:()=>megaDrive(env),fileId:body.id,version:body.version,completed:body.completed});
        try{return json(await this.todoAction)}finally{this.todoAction=null;}
      }catch(e){return json({error:e instanceof Problem?e.message:e.status===401?'Please sign in to Commonplace.':e.code==='bee_task_changed'?'The task changed. Refresh the vault and try again.':e.code==='bee_completion_not_confirmed'?'Bee did not confirm this change. Refresh the task before retrying.':'Bee task sync is temporarily unavailable.'},e.status||503);}
    }
    if(req.method==='POST'&&req.url===NOTE_INTERNAL_URL)return json(await this.syncNotes());
    if(notePaths.has(url.pathname)){
      if(req.method!=='POST')return json({error:'Method not allowed.'},405);
      if(!configured(env))return json({error:'Commonplace is not configured.'},503);
      if(url.origin!==env.APP_ORIGIN||req.headers.get('Origin')!==env.APP_ORIGIN||req.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'Cross-site request blocked.'},403);
      try{
        await session(req,env);
        const storage=this.state.storage,body=await jsonBody(req);
        if(url.pathname==='/api/note-search-status')return json({...await noteIndexStatus(storage),running:!!this.noteRun});
        if(url.pathname==='/api/note-search-now')return json(await this.syncNotes(true));
        const query=typeof body.query==='string'?body.query.trim():'';
        if(!query||query.length>300)fail(400,'Enter a search up to 300 characters.');
        const result=await queryNoteIndex(storage,env.SESSION_KEY,query);
        // Return current matches immediately. The browser also checks
        // unindexed versions on demand, and cloud indexing continues.
        if((!result.lastCheck||result.nextScan<Date.now())&&!this.noteRun)this.state.waitUntil(this.syncNotes().catch(()=>{}));
        return json({...result,running:!!this.noteRun});
      }catch(e){return json({error:e instanceof Problem?e.message:e.status===401?'Please sign in to Commonplace.':e.message==='note_query_long'?'Use up to 24 search words.':'Note content index is temporarily unavailable.'},e.status||503);}
    }
    if(req.method==='POST'&&req.url===PHOTO_INTERNAL_URL)return json(await this.syncPhotoIndex());
    if(req.method==='POST'&&req.url===PHOTO_LOCATION_URL){const {photo,address}=await req.json();await updatePhotoLocation(this.state.storage,photo,address);return json({ok:true});}
    if(photoPaths.has(url.pathname)){
      if(req.method!=='POST')return json({error:'Method not allowed.'},405);
      if(!configured(env))return json({error:'Commonplace is not configured.'},503);
      if(url.origin!==env.APP_ORIGIN||req.headers.get('Origin')!==env.APP_ORIGIN||req.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'Cross-site request blocked.'},403);
      try{
        await session(req,env);
        const path=url.pathname,storage=this.state.storage,body=await jsonBody(req);
        if(path==='/api/photo-ai-status')return json({...await photoStatus(storage,!!env.AI),running:!!this.photoRun});
        if(path==='/api/photo-ai-now')return json(await this.syncPhotoIndex(true));
        const photo=body.photo;
        if(photo&&(!goodId(photo.id)||typeof photo.version!=='string'||photo.version.length>256))fail(400,'Invalid photo.');
        if(path==='/api/photo-ai-search'){
          const query=typeof body.query==='string'?body.query.trim():'';
          if((!photo&&!query)||query.length>300)fail(400,'Enter a search up to 300 characters.');
          return json(await queryPhotos({storage,ai:env.AI,query,photo}));
        }
        if(!photo)fail(400,'Select a photograph.');
        if(path==='/api/photo-ai-detail')return json(await getPhotoAI(storage,photo));
        if(path==='/api/photo-ai-edit'){
          if(typeof body.description!=='string'||body.description.length>3000||typeof body.ocr!=='string'||body.ocr.length>6000||!Array.isArray(body.tags)||body.tags.length>30||body.tags.some(t=>typeof t!=='string'||t.length>70))fail(400,'Description or tags are too long.');
          const {value:file}=await withDrive(env,await session(req,env),drive=>drive.verifyInVault(photo.id));
          if(String(file.version)!==photo.version||previewKind(file.name)!=='image')fail(409,'The photograph changed. Refresh the vault.');
          return json(await editPhotoAI(storage,photo,body.description,body.tags,body.ocr));
        }
      }catch(e){return json({error:e instanceof Problem?e.message:e.status===401?'Please sign in to Commonplace.':e.message==='Photo has not been indexed yet.'?e.message:'Photo search is temporarily unavailable.'},e.status||503);}
    }
    if(req.method==='POST'&&req.url===BEE_INTERNAL_URL){
      return json(await this.syncBee(false));
    }
    if(url.pathname==='/api/bee-sync-status'||url.pathname==='/api/bee-sync-now'){
      if(req.method!=='POST')return json({error:'Method not allowed.'},405);
      if(!configured(env))return json({error:'Commonplace authentication is not configured yet.'},503);
      if(url.origin!==env.APP_ORIGIN||req.headers.get('Origin')!==env.APP_ORIGIN||req.headers.get('Sec-Fetch-Site')==='cross-site')return json({error:'Cross-site request blocked.'},403);
      try{
        await session(req,env);
        const enabled=!!this.state?.storage&&webBeeImportEnabled(env);
        if(url.pathname==='/api/bee-sync-status')return json(this.state?.storage?{...await beeImportStatus(this.state.storage,enabled),paused:!webBeeImportEnabled(env),running:!!this.beeRun}:{configured:false,paused:!webBeeImportEnabled(env)});
        return json(await this.syncBee(true));
      }catch(e){return json({error:e.status===401?'Please sign in to Commonplace.':'Bee import status unavailable.'},e.status===401?401:503);}
    }
    return backendFetch(req,env);
  }
}
export default {
  async scheduled(_event,env){
    if(!usesDirectMega(env)||!env.MEGA_COMPUTE)return;
    const work=[];
    if(env.BEE_API_TOKEN){const stub=env.MEGA_COMPUTE.get(env.MEGA_COMPUTE.idFromName('private-vault'));if(webBeeImportEnabled(env))work.push(stub.fetch(new Request(BEE_INTERNAL_URL,{method:'POST'})));if(env.SESSION_KEY)work.push(stub.fetch(new Request(BEE_TASKS_INTERNAL_URL,{method:'POST'})));}
    if(env.SESSION_KEY)work.push(env.MEGA_COMPUTE.get(env.MEGA_COMPUTE.idFromName('private-note-index')).fetch(new Request(NOTE_INTERNAL_URL,{method:'POST'})));
    if(env.AI)work.push(env.MEGA_COMPUTE.get(env.MEGA_COMPUTE.idFromName('private-photo-index')).fetch(new Request(PHOTO_INTERNAL_URL,{method:'POST'})));
    if(env.AI&&env.SESSION_KEY)work.push(env.MEGA_COMPUTE.get(env.MEGA_COMPUTE.idFromName('private-media-archive')).fetch(new Request(MEDIA_INTERNAL_URL,{method:'POST'})));
    await Promise.all(work);
  },
  async fetch(req,env){
    const path=new URL(req.url).pathname;
    if(usesDirectMega(env)&&(path.startsWith('/api/')||path.startsWith('/auth/'))){
      if(env.MEGA_COMPUTE){
        const stub=env.MEGA_COMPUTE.get(env.MEGA_COMPUTE.idFromName(archivePaths.has(path)?'private-media-archive':notePaths.has(path)?'private-note-index':photoPaths.has(path)?'private-photo-index':'private-vault'));
        return stub.fetch(req);
      }
      if(env.MEGA_COMPUTE_REQUIRED==='true')return json({error:'MEGA compute is not configured.'},503);
    }
    return backendFetch(req,env);
  }
};
