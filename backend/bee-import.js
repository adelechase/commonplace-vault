// One-way Bee archive. Provider data is read only; raw material is confined to
// 11 Imports/Bee and marked restricted. Durable state holds IDs/cursors/counts,
// not transcript text, credentials or generated content.
const FOLDER='application/vnd.google-apps.folder';
const BASE='https://api.developer.bee.amazon.dev';
const STATE_KEY='bee-import-v1';
const BATCH=6,PAGE=20;
const MAX_PART_CHARS=500000;
export const BEE_TYPES=Object.freeze([
  {key:'dailies',path:'daily',list:'daily_summaries',detail:'daily_summary',folder:'Daily Summaries',label:'Daily summary'},
  {key:'conversations',path:'conversations',list:'conversations',detail:'conversation',folder:'Conversations',label:'Conversation'},
  {key:'journals',path:'journals',list:'journals',folder:'Journals',label:'Journal'},
  {key:'insights',path:'insights',list:'insights',folder:'Insights',label:'Insight'},
  {key:'facts',path:'facts',list:'facts',folder:'Facts',label:'Fact'},
  {key:'todos',path:'todos',list:'todos',folder:'Todos',label:'To-do'}
]);
const types=new Map(BEE_TYPES.map(t=>[t.key,t]));
const validId=x=>(typeof x==='string'||typeof x==='number')&&/^[A-Za-z0-9_-]{1,120}$/.test(String(x));
const safeCursor=x=>typeof x==='string'&&x.length>0&&x.length<4096;
const iso=x=>{if(x===null||x===undefined||x==='')return '';const d=new Date(x);return Number.isFinite(+d)?d.toISOString():'';};
const readDate=x=>iso(x).slice(0,10);
const enc=new TextEncoder();
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const cleanTitle=x=>String(x||'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,180);
const fence=s=>{const longest=Math.max(2,...(String(s).match(/`+/g)||[]).map(x=>x.length));return '`'.repeat(longest+1)};
const block=(s,lang='text')=>{const f=fence(s);return f+lang+'\n'+s+'\n'+f+'\n';};
const safeError=code=>{const e=Error(code);e.code=code;return e;};
export function localDay(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(now);
 const v=k=>parts.find(p=>p.type===k)?.value;return {day:v('year')+'-'+v('month')+'-'+v('day'),hour:Number(v('hour'))};
}
export async function beeGet(token,path,fetcher=fetch){
 if(typeof token!=='string'||!token.trim()||!/^\/v1\/[A-Za-z0-9_/-]+(?:\?.*)?$/.test(path))throw safeError('bee_not_configured');
 let response;
 try{response=await fetcher(BASE+path,{method:'GET',headers:{Authorization:'Bearer '+token.trim(),Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(15000)});}catch{throw safeError('bee_connection_failed');}
 if(response.status===404)return null;
 if(response.status===401||response.status===403)throw safeError('bee_authorization_failed');
 if(!response.ok){
   if(response.status===400){try{const data=await response.json();if(data.error==='cursor_too_old')throw safeError('cursor_too_old');}catch(e){if(e.code==='cursor_too_old')throw e;}}
   throw safeError('bee_http_'+response.status);
 }
 try{return await response.json();}catch{throw safeError('bee_invalid_response');}
}
function itemDate(type,item){
 return readDate(item.date_time||item.start_time||item.generated_at||item.created_at||item.updated_at)||'';
}
function noteBody(type,item){
 const date=itemDate(type,item),label=type.label;
 let title=label+(date?' · '+date:'');
 if(type.key==='insights'&&item.title)title=cleanTitle(item.title);
 const front='---\nsource: bee\nbee_type: '+type.key+'\nbee_id: '+JSON.stringify(String(item.id))+'\nprivacy: restricted\n'+(date?'created: '+date+'\n':'')+'---\n';
 const sections=[front+'# '+title+'\n\n'];
 const section=(name,value)=>{if(value!==null&&value!==undefined&&value!=='')sections.push('## '+name+'\n\n'+(typeof value==='string'?value:block(JSON.stringify(canonical(value),null,2),'json'))+'\n\n');};
 if(type.key==='conversations'){
  section('Short summary',item.short_summary);section('Summary',item.summary);
  for(const trans of item.transcriptions||[]){
   const lines=(trans.utterances||[]).map(u=>[iso(u.spoken_at),cleanTitle(u.speaker)||'Speaker',String(u.text||'')].filter(Boolean).join(' · '));
   if(lines.length)section('Transcript '+String(trans.id||''),block(lines.join('\n')));
  }
 }else if(type.key==='dailies'){
  section('Short summary',item.short_summary);section('Summary',item.summary);section('Email summary',item.email_summary);section('Calendar summary',item.calendar_summary);
 }else if(type.key==='insights'){
  section('Insight',item.description);section('Suggested actions',Array.isArray(item.suggested_actions)?item.suggested_actions.map(x=>'- '+x).join('\n'):item.suggested_actions);
 }else{
  section('Text',item.text);
  if(type.key==='todos')section('Status',item.completed?'Completed':'Open');
  if(type.key==='facts')section('Status',item.confirmed?'Confirmed':'Unconfirmed');
 }
 return sections.join('');
}
async function managedBody(text){return text+'\n<!-- commonplace-bee-sha256:'+await digest(text)+' -->\n';}
export async function formatBeeNotes(typeKey,item){
 const type=types.get(typeKey);
 if(!type||!validId(item?.id))throw safeError('bee_invalid_item');
 const id=String(item.id),name=type.label+' '+id;
 const raw=JSON.stringify(canonical(item),null,2);
 const readable=noteBody(type,item);
 // Store the complete source record without dropping fields, utterances, or
 // corrections. Oversize documents are split deterministically into parts.
 const full=readable+'## Complete source record\n\n'+block(raw,'json');
 if(enc.encode(full).length<=4_500_000)return [{name:name+'.md',body:await managedBody(full)}];
 const parts=[];let at=0;
 while(at<raw.length){let end=Math.min(at+MAX_PART_CHARS,raw.length);if(end<raw.length&&/[\uD800-\uDBFF]/.test(raw[end-1]))end--;parts.push(raw.slice(at,end));at=end;}
 const overview=readable.slice(0,300000)+'\n\n## Source record\n\nComplete source record split into '+parts.length+' numbered parts. Concatenate their fenced contents in order to recover the JSON.\n';
 const out=[{name:name+'.md',body:await managedBody(overview)}];
 for(let i=0;i<parts.length;i++)out.push({name:name+' - source part '+String(i+1).padStart(4,'0')+'.md',body:await managedBody('# '+name+' · source part '+(i+1)+' of '+parts.length+'\n\n'+block(parts[i]))});
 return out;
}
async function isManaged(body){
 const match=String(body).match(/\n<!-- commonplace-bee-sha256:([a-f0-9]{64}) -->\n$/);
 return !!match&&await digest(body.slice(0,match.index))===match[1];
}
async function folder(drive,parent,name,create=false){
 const hits=(await drive.listFolder(parent)).filter(x=>x.id!==parent&&x.name===name);
 if(hits.length>1||hits.length===1&&hits[0].mimeType!==FOLDER)throw safeError('bee_import_folder_conflict');
 if(hits.length===1)return hits[0].id;
 if(!create)throw safeError('bee_import_folder_missing');
 return (await drive.create(parent,name,true)).id;
}
async function upsert(drive,parent,note){
 const all=(await drive.listFolder(parent)).filter(x=>x.id!==parent&&x.name===note.name);
 if(all.length>1)throw safeError('bee_duplicate_import_name');
 if(!all.length){await drive.create(parent,note.name,false,note.body);return 'created';}
 if(all[0].mimeType===FOLDER)throw safeError('bee_import_folder_conflict');
 const existing=await drive.read(all[0].id);
 if(existing.body===note.body)return 'unchanged';
 if(await isManaged(existing.body)){await drive.save(existing,note.body);return 'updated';}
 // A human-edited archive file stays untouched. A deterministic revision keeps
 // the newer source record without clobbering their changes or duplicating retries.
 const rev=note.name.replace(/\.md$/,'')+' - Bee revision '+(await digest(note.body)).slice(0,16)+'.md';
 const prior=(await drive.listFolder(parent)).filter(x=>x.id!==parent&&x.name===rev);
 if(prior.length>1||prior.length===1&&prior[0].mimeType===FOLDER)throw safeError('bee_import_conflict');
 if(!prior.length)await drive.create(parent,rev,false,note.body);
 else if((await drive.read(prior[0].id)).body!==note.body)throw safeError('bee_import_conflict');
 return 'preserved_edit';
}
function freshState(){return {version:1,phase:'initial',ownerId:null,changeCursor:null,pendingCursor:null,typeIndex:0,listCursor:null,nextListCursor:null,pageLoaded:false,queue:[],lastRun:null,lastSuccess:null,completedDay:null,counts:{created:0,updated:0,unchanged:0,preserved_edit:0,unavailable:0},lastError:null};}
export async function beeImportStatus(storage,configured){
 const state=await storage.get(STATE_KEY);
 if(!state)return {configured,phase:'not_started',counts:{},lastRun:null,lastSuccess:null};
 return {configured,phase:state.phase,counts:state.counts,lastRun:state.lastRun,lastSuccess:state.lastSuccess,lastError:state.lastError||null,category:state.phase==='full'?BEE_TYPES[state.typeIndex]?.label||null:null,pending:state.queue.length};
}
function changedQueue(data){
 const queue=[],seen=new Set();
 for(const type of BEE_TYPES){
  if(!Array.isArray(data[type.key]))throw safeError('bee_invalid_changefeed');
  for(const raw of data[type.key]){
   const id=typeof raw==='object'?raw?.id:raw;if(!validId(id))throw safeError('bee_invalid_item');
   const key=type.key+':'+id;if(!seen.has(key)){queue.push({type:type.key,id:String(id)});seen.add(key);}
  }
 }
 return queue;
}
export async function runBeeImport({storage,token,openDrive,now=new Date(),force=false,fetcher=fetch,batch=BATCH}){
 let s=await storage.get(STATE_KEY)||freshState();
 if(!token)return beeImportStatus(storage,false);
 const {day,hour}=localDay(now);
 // Daily check after 5 a.m. Eastern; continue unfinished backlog every tick.
 if(s.phase==='idle'&&!force&&(s.completedDay===day||hour<5))return beeImportStatus(storage,true);
 if(!force&&s.lastError==='bee_authorization_failed'&&now- new Date(s.lastRun)<60*60*1000)return beeImportStatus(storage,true);
 const save=()=>storage.put(STATE_KEY,s),get=path=>beeGet(token,path,fetcher);
 s.lastRun=now.toISOString();s.lastError=null;
 let drive,beeRoot,folders=new Map();
 try{
  const profile=await get('/v1/me');
  if(!validId(profile?.id))throw safeError('bee_invalid_profile');
  if(s.ownerId!==null&&s.ownerId!==String(profile.id))throw safeError('bee_account_changed');
  s.ownerId=String(profile.id);
  if(s.phase==='idle'){s.phase='changes';s.queue=[];s.pendingCursor=null;}
  if(s.phase==='initial'){
   const data=await get('/v1/changes');if(!safeCursor(data?.next_cursor))throw safeError('bee_invalid_changefeed');
   s.pendingCursor=data.next_cursor;s.queue=changedQueue(data);s.phase='recent';await save();
  }
  async function prepare(){
   while(!s.queue.length){
    if(s.phase==='recent'){s.changeCursor=s.pendingCursor;s.pendingCursor=null;s.phase='full';s.typeIndex=0;s.listCursor=null;s.pageLoaded=false;await save();}
    if(s.phase==='full'){
     if(s.pageLoaded){
      if(s.nextListCursor){s.listCursor=s.nextListCursor;}
      else{s.typeIndex++;s.listCursor=null;}
      s.pageLoaded=false;s.nextListCursor=null;await save();
     }
     if(s.typeIndex>=BEE_TYPES.length){s.phase='changes';s.queue=[];s.pendingCursor=null;await save();continue;}
     const type=BEE_TYPES[s.typeIndex],query=new URLSearchParams({limit:String(PAGE)});if(s.listCursor)query.set('cursor',s.listCursor);
     const page=await get('/v1/'+type.path+'?'+query.toString());
     if(!Array.isArray(page?.[type.list]))throw safeError('bee_invalid_list');
     const next=page.next_cursor||null;if(next&&(!safeCursor(next)||next===s.listCursor))throw safeError('bee_invalid_pagination');
     s.queue=page[type.list].map(item=>{if(!validId(item?.id))throw safeError('bee_invalid_item');return {type:type.key,id:String(item.id)};});
     s.nextListCursor=next;s.pageLoaded=true;await save();if(s.queue.length)break;continue;
    }
    if(s.phase==='changes'){
     if(s.pendingCursor){s.changeCursor=s.pendingCursor;s.pendingCursor=null;s.phase='idle';s.completedDay=day;s.lastSuccess=now.toISOString();await save();return;}
     const query=s.changeCursor?'?'+new URLSearchParams({cursor:s.changeCursor}).toString():'';
     const data=await get('/v1/changes'+query);if(!safeCursor(data?.next_cursor))throw safeError('bee_invalid_changefeed');
     s.queue=changedQueue(data);s.pendingCursor=data.next_cursor;await save();if(s.queue.length)break;continue;
    }
    if(s.phase==='idle')return;
   }
  }
  for(let i=0;i<batch;i++){
   await prepare();if(!s.queue.length)break;
   const entry=s.queue[0],type=types.get(entry.type);
   if(!type||!validId(entry.id))throw safeError('bee_invalid_queue');
   const detail=await get('/v1/'+type.path+'/'+encodeURIComponent(entry.id));
   if(!detail){s.counts.unavailable++;s.queue.shift();await save();continue;}
   const item=type.detail?detail[type.detail]:detail;
   if(!item||String(item.id)!==entry.id)throw safeError('bee_invalid_detail');
   // One MEGA login/tree read per bounded batch; all writes stay in the
   // already-authorized, pinned vault subtree and never alter Bee itself.
   if(!drive){drive=await openDrive();const imports=await folder(drive,drive.root,'11 Imports');beeRoot=await folder(drive,imports,'Bee');}
   if(!folders.has(type.key))folders.set(type.key,await folder(drive,beeRoot,type.folder,true));
   const notes=await formatBeeNotes(type.key,item);
   for(const note of notes){const result=await upsert(drive,folders.get(type.key),note);s.counts[result]++;}
   s.queue.shift();await save();
  }
  // If the final change page was drained, finish the job without waiting a tick.
  if(s.phase==='changes'&&!s.queue.length&&s.pendingCursor){s.changeCursor=s.pendingCursor;s.pendingCursor=null;s.phase='idle';s.completedDay=day;s.lastSuccess=now.toISOString();}
  await save();
 }catch(e){
  if(e.code==='cursor_too_old'){
   const counts=s.counts,ownerId=s.ownerId; s=freshState();s.counts=counts;s.ownerId=ownerId;s.lastError='bee_cursor_expired_restarting';s.lastRun=now.toISOString();
  }else s.lastError=typeof e.code==='string'&&/^bee_[a-z0-9_]+$/.test(e.code)?e.code:'bee_import_failed';
  await save();
 }
 return beeImportStatus(storage,true);
}
