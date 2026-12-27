import {DemoDrive,FOLDER,isNote} from './drive.js';
import {SessionDrive, sessionStatus, signOut, startSignIn} from './session-drive.js';
import {renderMarkdown} from './markdown.js';
import {buildCapture,captureFolder,TYPES} from './capture.js';
import {candidates,summarize,dashboard,renderToday,dateString} from './today.js';
import {createAttachmentUI} from './attachment-ui.js';
import {fileType,previewKind,attachmentLink} from './attachments.js';

const $=id=>document.getElementById(id);
const state={store:null,entries:new Map(),folder:null,note:null,saving:false,loading:false,mode:'read',demo:false,serial:0};
const source=$('source');
const dirty=()=>!!state.note && source.value!==state.note.body;
const allowDiscard=()=>!dirty() || confirm('Discard unsaved changes to this note?');
const attachmentUI=createAttachmentUI({getStore:()=>state.store,canInsert:()=>!!state.note&&!source.readOnly,insertLink:link=>{if(!state.note||source.readOnly)return;source.value=source.value.trimEnd()+'\n\n'+link+'\n';showMode('edit');controls();source.focus()},attachFile:attachToCurrentNote,notify:toast});
$('attachments-nav').onclick=()=>attachmentUI.open();
$('note-attach').onclick=()=>{if(state.note&&!source.readOnly)attachmentUI.open(null,state.note.file.name.replace(/\.md$/i,''))};
window.addEventListener('beforeunload',e=>{if(attachmentUI.dirty()){e.preventDefault();e.returnValue=''}});
let toastTimer, sessionLost=false;
let indexReady=false,indexPromise=null,folderReady=new Set(),folderPending=new Map(),localRevision=0,localChanges=new Map();
const summaryCache=new Map();
function toast(s,error=false){$('toast').textContent=s;$('toast').classList.toggle('error',error);$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,error?8500:4200)}
function busy(flag){state.loading=flag;controls()}
function controls(){
  const active=!!state.store;
  for(const id of ['new-folder','new-note','refresh','search','capture','capture-welcome','today-nav','today-welcome','today-capture']) $(id).disabled=!active||state.loading||state.saving;
  $('attachments-nav').disabled=!active||state.demo||state.loading||state.saving||sessionLost;
  $('note-attach').disabled=!active||state.demo||!state.note||state.loading||state.saving||sessionLost||state.note?.file.capabilities?.canEdit===false;
  $('capture-welcome').hidden=!active;
  $('today-welcome').hidden=!active;
  $('today-nav').setAttribute('aria-pressed',String(!$('today-view').hidden));
  $('today-more').disabled=state.loading||state.saving||!!todayState?.running;
  $('settings').disabled=state.loading||state.saving;
  $('connect-welcome').disabled=state.loading||state.saving;
  $('demo').disabled=state.loading||state.saving;
  $('save').disabled=!dirty()||state.saving||state.loading||state.note?.file.capabilities?.canEdit===false;
  $('save').textContent=state.saving?'Saving…':'Save note';
  source.readOnly=state.saving||state.loading||state.note?.file.capabilities?.canEdit===false;
  $('save-state').textContent=dirty()?'Unsaved changes':state.note?(state.demo?'Sample · memory only':'Saved in Drive'):'';
  $('disconnect').hidden=!active;
  $('connect').hidden=active&&!state.demo&&!sessionLost;
  $('connect-welcome').hidden=active&&!state.demo&&!sessionLost;
  $('demo').hidden=active;
  window.onbeforeunload=(dirty()||captureDirty()||attachmentUI.dirty())?e=>{e.preventDefault();e.returnValue=''}:null;
}
function path(id){
  const names=[];const seen=new Set();
  while(id&&id!==state.store?.root&&!seen.has(id)){seen.add(id);const f=state.entries.get(id);if(!f)break;names.unshift(f.name);id=f.parents?.[0]}
  return names.join(' / ');
}
function itemBtn(cls,symbol,title,current,fn){
  const b=document.createElement('button');b.type='button';b.className=cls+(current?' selected':'');const icon=document.createElement('span');icon.textContent=symbol;icon.setAttribute('aria-hidden','true');const text=document.createElement('span');text.textContent=title;b.append(icon,text);b.onclick=fn;return b;
}
const byName=(a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'});
const children=id=>[...state.entries.values()].filter(f=>f.parents?.includes(id)).sort(byName);
function foldersInDisplayOrder(id){
  const dirs=children(id).filter(f=>f.mimeType===FOLDER);
  const parent=state.entries.get(id);
  if(!parent?.parents?.includes(state.store.root))return dirs;
  const move=(names,after)=>{
    const selected=names.map(name=>dirs.find(f=>f.name===name)).filter(Boolean);
    const remaining=dirs.filter(f=>!selected.includes(f));
    const anchorIndex=remaining.findIndex(f=>f.name===after);
    remaining.splice(anchorIndex<0?remaining.length:anchorIndex+1,0,...selected);
    return remaining;
  };
  if(parent.name==='07 Media')return move(['Manga','Anime']);
  if(parent.name==='11 Imports')return move(['Instagram','Google Photos'],'Spotify');
  return dirs;
}
function nav(){
  const tree=$('folder-nav'),files=$('file-list');tree.replaceChildren();files.replaceChildren();if(!state.store)return;
  const root=state.entries.get(state.store.root);
  if(!root)return;
  const up=state.entries.get(state.folder)?.parents?.[0];
  const rootB=itemBtn('tree-btn','⌂',root.name,state.folder===root.id,()=>goFolder(root.id));tree.append(rootB);
  if(up&&state.folder!==root.id){tree.append(itemBtn('tree-btn','↑','Up one level',false,()=>goFolder(up)))}
  const dirs=foldersInDisplayOrder(state.folder);
  for(const d of dirs)tree.append(itemBtn('tree-btn','▱',d.name,false,()=>goFolder(d.id)));
  const q=$('search').value.trim().toLowerCase();
  const notes=(q?[...state.entries.values()].filter(f=>isNote(f)&&path(f.id).toLowerCase().includes(q)):children(state.folder).filter(isNote)).sort(byName);
  for(const f of notes){
    const b=itemBtn('file-btn','▤',f.name.replace(/\.md$/i,''),state.note?.file.id===f.id,()=>openNote(f.id));
    if(q){const small=document.createElement('span');small.className='smallpath';small.textContent=path(f.parents?.[0])||root.name;b.lastChild.append(small)}
    files.append(b);
  }
  if(!notes.length){const p=document.createElement('p');p.className='file-empty';p.textContent=!indexReady&&(q||!folderReady.has(state.folder))?(q?'Searching indexed notes; the index is still loading.':'Loading folder contents…'):q?'No matching note titles or paths.':'No notes in this folder.';files.append(p)}
  $('vault-summary').textContent=[...state.entries.values()].filter(isNote).length+' notes'+(!indexReady?' indexed so far':'')+' · '+(path(state.folder)||root.name);
}
function goFolder(id){
  if(state.loading||state.saving)return;state.folder=id;$('search').value='';nav();
  if(!indexReady&&!folderReady.has(id))loadFolder(id);
}
function recordLocal(file){state.entries.set(file.id,file);localChanges.set(file.id,{file,revision:++localRevision});summaryCache.delete(file.id)}
function resetIndex(ready=false){
  indexReady=ready;indexPromise=null;folderReady=new Set();folderPending=new Map();localRevision=0;localChanges=new Map();summaryCache.clear();
}
function ensureIndex(force=false){
  if(!state.store)return Promise.reject(Error('Connect your vault first.'));
  if(indexPromise)return indexPromise;
  if(indexReady&&!force)return Promise.resolve(state.entries);
  const store=state.store,revision=localRevision;
  const work=(async()=>{
    const list=await store.index();
    if(state.store!==store||sessionLost)throw Error('Vault connection changed.');
    for(const {file,revision:r} of localChanges.values())if(r>revision)list.set(file.id,file);
    state.entries=list;
    indexReady=true;
    for(const [id,change] of localChanges)if(change.revision<=revision)localChanges.delete(id);
    for(const id of summaryCache.keys())if(!list.has(id))summaryCache.delete(id);
    if(!list.has(state.folder))state.folder=store.root;
    nav();
    return list;
  })();
  indexPromise=work;
  work.finally(()=>{if(indexPromise===work)indexPromise=null}).catch(()=>{});
  return work;
}
function loadFolder(id){
  const store=state.store;if(!store?.folder||folderPending.has(id)||indexReady)return;
  const revision=localRevision;
  const work=store.folder(id).then(files=>{
    if(state.store!==store||sessionLost||indexReady)return;
    for(const file of files)if(!(localChanges.get(file.id)?.revision>revision))state.entries.set(file.id,file);
    folderReady.add(id);nav();
  }).catch(e=>{if(state.store===store&&!indexReady&&state.folder===id)toast('Folder could not load. Refresh to retry.',true)})
    .finally(()=>{if(folderPending.get(id)===work)folderPending.delete(id)});
  folderPending.set(id,work);
}
function showMode(mode){
  state.mode=mode;$('read-tab').setAttribute('aria-pressed',String(mode==='read'));$('edit-tab').setAttribute('aria-pressed',String(mode==='edit'));source.hidden=mode!=='edit';$('preview').hidden=mode!=='read';
  if(mode==='read')drawPreview();
}
function attachmentReference(dest){return !!fileType(dest)&&(/^10 Attachments\//i.test(dest)||!dest.includes('/'))}
function drawPreview(){
  const store=state.store,noteID=state.note?.file.id;let listing;
  const embed=(dest,label)=>{
    if(!store?.attachments||!attachmentReference(dest))return null;
    const box=document.createElement('span');box.className='note-attachment';
    const title=document.createElement('span');title.className='note-attachment-title';title.textContent=label&&!/^\d+(?:x\d+)?$/.test(label)?label:dest.split('/').pop();
    const detail=document.createElement('span');detail.className='muted';detail.textContent='Loading attachment…';box.append(title,detail);
    listing??=store.attachments();
    listing.then(result=>{
      if(!box.isConnected||state.store!==store||state.note?.file.id!==noteID)return;
      const wanted=dest.toLowerCase(),matches=result.files.filter(f=>dest.includes('/')?f.path.toLowerCase()===wanted:f.name.toLowerCase()===wanted);
      if(matches.length!==1){detail.textContent=matches.length?'Several files match this name. Open Attachments to choose one.':'Attachment not found'+(result.partial?' in the partial listing.':'.');return}
      const file=matches[0],kind=previewKind(file.name),href=store.attachmentURL(file.id);
      detail.remove();
      if(['image','video','audio'].includes(kind)){
        const media=document.createElement(kind==='image'?'img':kind);
        if(kind==='image'){media.alt=file.name;media.loading='lazy'}else{media.controls=true;media.preload='metadata';if(kind==='video')media.playsInline=true}
        media.addEventListener('error',()=>{detail.textContent='Preview unavailable. Download the original.';box.append(detail)},{once:true});
        media.src=href;box.append(media);
      }
      const actions=document.createElement('span');actions.className='note-attachment-actions';
      if(kind==='pdf'){const open=document.createElement('a');open.href=href;open.target='_blank';open.rel='noopener noreferrer';open.textContent='Open PDF';actions.append(open)}
      else if(kind==='download'){const hint=document.createElement('span');hint.className='muted';hint.textContent='Open in a compatible reader';actions.append(hint)}
      const download=document.createElement('a');download.href=store.attachmentURL(file.id,true);download.download=file.name;download.textContent='Download';actions.append(download);box.append(actions);
    }).catch(()=>{if(box.isConnected)detail.textContent='Could not load the attachment. Refresh and try again.'});
    return box;
  };
  renderMarkdown($('preview'),source.value,followLink,(idx,checked)=>{
    if(state.saving||state.loading||source.readOnly){drawPreview();return;}
    // Replace just the selected line's marker; preserve line endings.
    const rows=source.value.split('\n');rows[idx]=rows[idx].replace(/^(\s*[-*] \[)[ xX](\])/,(_,a,b)=>a+(checked?'x':' ')+b);source.value=rows.join('\n');controls();
  },embed);
}
async function attachToCurrentNote(file){
  if(!state.note||source.readOnly){toast('File uploaded to 10 Attachments. Open a writable note to attach it.',true);return}
  const wasDirty=dirty(),link='!'+attachmentLink(file.path);
  if(!source.value.split(/\r?\n/).includes(link))source.value+=(source.value.endsWith('\n')?'\n':'\n\n')+link+'\n';
  controls();
  if(!wasDirty){const saved=await saveNote();showMode('read');if(saved)toast('Attachment saved in this note.');else toast('File uploaded; note was not saved. Your attachment link is in the draft.',true)}
  else{showMode('read');toast('Attachment added to your unsaved draft. Select Save note to keep your changes.')}
}
function followLink(dest){
  if(attachmentReference(dest)&&state.store?.attachments){attachmentUI.open(dest);return}
  const goal=dest.split('#')[0].replace(/\.md$/i,'').toLowerCase();
  if(goal==='today'&&state.store){showToday();return}
  const match=[...state.entries.values()].filter(f=>isNote(f)&&(f.name.replace(/\.md$/i,'').toLowerCase()===goal||path(f.id).replaceAll(' / ','/').replace(/\.md$/i,'').toLowerCase()===goal));
  if(match.length===1)openNote(match[0].id);else if(match.length>1){$('search').value=goal;nav();openSidebar();toast('Multiple matching notes. Choose one from the results.')}else if(!indexReady){const current=state.note?.file.id,store=state.store;toast('Finishing the vault index…');ensureIndex().then(()=>{if(store===state.store&&state.note?.file.id===current)followLink(dest)}).catch(()=>toast('Could not finish indexing the vault.',true))}else toast('Linked note does not exist in this vault.',true)
}
function openSidebar(){$('sidebar').classList.add('open');$('browse-toggle').setAttribute('aria-expanded','true')}
function closeSidebar(){$('sidebar').classList.remove('open');$('browse-toggle').setAttribute('aria-expanded','false')}
async function openNote(id,force=false){
  if(state.loading||state.saving)return;
  if(!force&&state.note?.file.id===id){closeSidebar();return}
  if(!allowDiscard())return;
  const ticket=++state.serial;
  busy(true);
  try{
    const note=await state.store.read(id);if(ticket!==state.serial)return;
    state.note=note;source.value=note.body;state.entries.set(note.file.id,note.file);
    state.folder=note.file.parents?.[0]||state.store.root;
    $('breadcrumbs').textContent=state.entries.get(state.store.root).name+' / '+(path(state.folder)?path(state.folder)+' / ':'')+note.file.name;
    $('note-title').textContent=note.file.name.replace(/\.md$/i,'');
    $('welcome').hidden=true;$('today-view').hidden=true;$('editor').hidden=false;
    showMode('read');nav();closeSidebar();$('main').focus({preventScroll:true});
  }catch(e){toast(e.message,true)}finally{busy(false)}
}
async function refresh(){
  if(!state.store||state.loading||state.saving)return;
  if(!$('today-view').hidden){await showToday();return}
  busy(true);
  try{await ensureIndex(true);toast(dirty()?'Vault refreshed. Unsaved note left untouched.':'Vault refreshed.');}
  catch(e){toast(e.message,true)}finally{busy(false)}
  if(state.note&&!dirty()&&state.entries.has(state.note.file.id))await openNote(state.note.file.id,true);
}
async function activate(store,demo){
  const list=await store.index(!demo); // Only root and direct children on the critical path.
  state.store?.disconnect();
  state.store=store;sessionLost=false;resetIndex(demo);folderReady.add(store.root);state.entries=list;state.demo=demo;state.folder=store.root;state.note=null;source.value='';$('search').value='';
  $('connection').textContent=demo?'Sample vault':'Drive connected';
  $('welcome').hidden=false;$('today-view').hidden=true;$('editor').hidden=true;
  $('welcome').querySelector('.eyebrow').textContent=demo?'SAMPLE DATA':'GOOGLE DRIVE CONNECTED';
  $('welcome').querySelector('h1').textContent=demo?'Explore your sample vault.':'Your vault is ready.';
  $('welcome').querySelector('.intro').textContent='Select a note from the vault browser, or create a new one.';
  nav();controls();
}
function lostSession(){
  sessionLost=true;summaryCache.clear();
  $('connection').textContent='Sign-in needed';
  $('connect-welcome').hidden=false;
  $('auth-message').textContent='Google needs you to sign in again. Copy any unsaved note text before continuing.';
  controls();
}
function connectionDialog(){
  $('connection-dialog').showModal();
  $('auth-message').textContent=sessionLost?'Google needs you to sign in again. Copy any unsaved note text before continuing.':state.store&&!state.demo?'This device is signed in. Google access renews automatically.':'Sign in with your Google account to access your vault.';
  $('connect').disabled=false;controls();
}
$('connect-welcome').onclick=connectionDialog;
$('settings').onclick=connectionDialog;
$('connection-form').onsubmit=async e=>{
  e.preventDefault();if(state.loading||state.saving||!allowDiscard())return;
  $('connect').disabled=true; $('auth-message').textContent='Opening Google sign-in…';
  try{const url=await startSignIn();window.onbeforeunload=null;location.assign(url)}catch(error){$('auth-message').textContent=error.message;$('connect').disabled=false}
};
$('disconnect').onclick=async()=>{
  if(!allowDiscard()||state.saving||state.loading)return;
  busy(true);
  try{if(!state.demo)await signOut();state.store?.disconnect();}
  catch(e){toast(e.message,true);busy(false);return}
  attachmentUI.close(true);sessionLost=false;state.store=null;resetIndex();state.entries=new Map();state.note=null;state.folder=null;source.value='';$('preview').replaceChildren();$('search').value='';$('connection').textContent='Not connected';$('editor').hidden=true;$('today-view').hidden=true;$('today-content').replaceChildren();todayState=null;$('welcome').hidden=false;$('welcome').querySelector('.eyebrow').textContent='YOUR PERSONAL KNOWLEDGE BASE';$('welcome').querySelector('h1').textContent='A place for everything you want to keep.';$('welcome').querySelector('.intro').textContent='Read and edit your Obsidian notes on the go, without downloading a full copy of your vault.';$('vault-summary').textContent='Connect a vault to begin';nav();busy(false);$('connection-dialog').close();toast('Signed out on this device.');
};
async function restoreSession(){
  busy(true);
  try{
    const status=await sessionStatus();
    if(status.connected){await activate(new SessionDrive(status.root,lostSession),false)}
  }catch(e){$('connection').textContent='Connection unavailable';toast(e.message,true)}
  finally{busy(false)}
  if(state.store&&!state.demo)showToday(true);
  const code=new URLSearchParams(location.search).get('auth');
  if(code){
    history.replaceState(null,'',location.pathname);
    const messages={cancelled:'Google sign-in was cancelled.',invalid:'Sign-in expired. Please try again.',permission:'Google Drive access and offline permission are required.',account:'Please use the Google account authorized for this vault.',vault:'The configured vault could not be opened.',google:'Google sign-in could not be completed. Please try again.'};
    toast(messages[code]||'Sign-in could not be completed.',true);
  }
}
$('demo').onclick=async()=>{if(!allowDiscard())return;busy(true);try{await activate(new DemoDrive(),true)}finally{busy(false)}await openNote('welcome')};
$('browse-toggle').onclick=()=>{if($('sidebar').classList.contains('open'))closeSidebar();else openSidebar()};
$('search').oninput=nav;$('refresh').onclick=refresh;
$('read-tab').onclick=()=>showMode('read');$('edit-tab').onclick=()=>{showMode('edit');source.focus()};source.oninput=controls;
$('save').onclick=()=>saveNote();
async function saveNote(){
  if(!dirty())return true;
  if(state.saving||state.loading||source.readOnly)return false;
  state.saving=true;controls();const body=source.value;
  try{state.note=await state.store.save(state.note,body);recordLocal(state.note.file);toast(state.demo?'Saved in sample memory.':'Saved to Google Drive.');return true;}
  catch(e){toast(e.message,true);return false}finally{state.saving=false;controls()}
}
let createFolder=false;
function createDialog(folder){createFolder=folder;$('create-heading').textContent=folder?'New folder':'New note';$('create-name').value='';$('create-location').textContent='Location: '+(path(state.folder)||state.entries.get(state.store.root).name);$('create-dialog').showModal();$('create-name').focus()}
$('new-note').onclick=()=>createDialog(false);$('new-folder').onclick=()=>createDialog(true);
$('create-form').onsubmit=async e=>{
  e.preventDefault();if(state.loading||state.saving)return;
  let name=$('create-name').value.trim();if(!name||name.startsWith('.')||/[\\/\u0000-\u001f]/.test(name)){toast('Enter a visible name without slashes or control characters.',true);return}
  if(!createFolder&&!/\.md$/i.test(name))name+='.md';
  if(!createFolder&&!allowDiscard())return;
  $('create-submit').disabled=true;busy(true);
  let f;
  try{f=await state.store.create(state.folder,name,createFolder);recordLocal(f);$('create-dialog').close();nav();toast(createFolder?'Folder created.':'Note created.')}
  catch(e){toast(e.message,true)}finally{$('create-submit').disabled=false;busy(false)}
  if(f){if(createFolder)goFolder(f.id);else {state.note=null;await openNote(f.id);showMode('edit');source.focus()}}
};
function captureDirty(){
  return $('capture-dialog').open&&['capture-title','capture-details','capture-tags','capture-date'].some(id=>$(id).value.trim());
}
function captureClose(){
  if(state.saving||state.loading)return;
  if(captureDirty()&&!confirm('Discard this unsaved capture?'))return;
  $('capture-dialog').close();$('capture-form').reset();controls();
}
function captureTypeChanged(){
  const type=$('capture-type').value,config=TYPES[type];
  $('capture-title').required=type==='task';
  $('capture-title-hint').textContent=type==='task'?'(required)':'(optional)';
  $('capture-details-label').textContent=type==='task'?'Context or details (optional)':type==='memory'?'What happened?':"What's the idea?";
  $('capture-date-field').hidden=type==='idea';
  $('capture-date-label').textContent=type==='task'?'Due date (optional)':'Date it happened (optional)';
  $('capture-date').value='';
  const folder=captureFolder(state.entries,state.store.root,type,state.demo);
  $('capture-location').textContent=folder?'Saves to '+folder.name:'Cannot find a unique writable '+(state.demo?config.sample:config.folder)+' folder. Refresh your vault.';
  $('capture-submit').disabled=!folder;
  $('capture-error').hidden=true;
}
let captureDraftTime=null;
function captureDialog(){
  if(!state.store||state.loading||state.saving)return;
  captureDraftTime=new Date();$('capture-form').reset();$('capture-options')?.removeAttribute('open');
  $('capture-error').hidden=true;captureTypeChanged();$('capture-dialog').showModal();
  $('capture-title').focus();controls();
}
$('capture').onclick=captureDialog;$('capture-welcome').onclick=captureDialog;
$('capture-type').onchange=captureTypeChanged;
$('capture-form').oninput=controls;
$('capture-cancel').onclick=captureClose;
$('capture-dialog').addEventListener('cancel',e=>{e.preventDefault();captureClose()});
$('capture-form').onsubmit=async e=>{
  e.preventDefault();if(state.loading||state.saving)return;
  const type=$('capture-type').value,folder=captureFolder(state.entries,state.store.root,type,state.demo);
  const err=$('capture-error');err.hidden=true;
  if(!folder){err.textContent='The destination folder is unavailable. Refresh the vault and try again.';err.hidden=false;return}
  const draft={type,title:$('capture-title').value,details:$('capture-details').value,date:$('capture-date').value,tags:$('capture-tags').value,privacy:$('capture-privacy').value};
  let note;
  try{note=buildCapture(draft,captureDraftTime??new Date())}catch(error){err.textContent=error.message;err.hidden=false;return}
  state.saving=true;controls();const fields=[...$('capture-form').querySelectorAll('input,textarea,select,button')];fields.forEach(f=>f.disabled=true);
  $('capture-submit').textContent='Saving…';
  let file;
  try{
    // Send metadata and complete note in one Drive create, not create then edit.
    file=await state.store.create(folder.id,note.name,false,note.body);
    recordLocal(file);$('capture-dialog').close();$('capture-form').reset();
    nav();toast(state.demo?'Capture saved in sample memory.':'Capture saved to '+folder.name+'.');
  }catch(error){
    err.textContent=error.message+' Your capture has not been cleared. If the connection failed, check the destination folder before retrying.';err.hidden=false;
  }finally{state.saving=false;fields.forEach(f=>f.disabled=false);$('capture-submit').textContent='Save capture';controls()}
  // Preserve any existing editor draft, otherwise open the new note.
  if(file&&!dirty()){state.note=null;await openNote(file.id)}
};
// Today is read-only and non-blocking. Keep derived summaries, never note
// bodies, in this page's memory; re-use them only with a matching fresh version.
let todayState=null;
const SCAN_BATCH=40;
function renderDashboard(){
  if(!todayState||!todayState.files)return;
  const {files,cursor,records,errors,excluded,running}=todayState;
  const current=dateString();
  renderToday($('today-content'),dashboard(records,current),current,id=>openNote(id));
  const remaining=files.length-cursor;
  const message=[(running?'Checking ':'Checked ')+cursor+' of '+files.length+' candidate notes'];
  if(errors)message.push(errors+' could not be read');
  if(excluded)message.push(excluded+' restricted '+(excluded===1?'note excluded':'notes excluded'));
  if(remaining>0)message.push(running?'Results are partial while loading':'Results are partial; load more to include older records');
  $('today-status').textContent=message.join(' · ')+'.';
  $('today-more').hidden=remaining<=0||sessionLost||running;
  controls();
}
async function scanToday(){
  const scan=todayState;
  if(!scan?.files||scan.running||sessionLost)return;
  scan.running=true;controls();
  const store=state.store,end=Math.min(scan.files.length,scan.cursor+SCAN_BATCH);
  try{
    while(scan.cursor<end&&todayState===scan&&state.store===store&&!sessionLost){
      const group=scan.files.slice(scan.cursor,Math.min(end,scan.cursor+6)),summaries=new Map(),missing=[];
      for(const f of group){const hit=summaryCache.get(f.id);if(f.version&&hit?.version===f.version)summaries.set(f.id,hit.summary);else missing.push(f)}
      if(missing.length){
        let results;
        if(store.today)try{results=await store.today(missing.map(f=>f.id))}catch(e){if(sessionLost)throw e;results=missing.map(f=>({id:f.id,error:true}))}
        else results=await Promise.all(missing.map(async f=>{try{const n=await store.read(f.id);return {id:f.id,version:n.file.version,summary:summarize(n)}}catch{return {id:f.id,error:true}}}));
        if(todayState!==scan||state.store!==store||sessionLost)return;
        for(const r of results){if(r.summary&&!r.error){summaries.set(r.id,r.summary);if(r.version)summaryCache.set(r.id,{version:r.version,summary:r.summary})}}
      }
      for(const f of group){const summary=summaries.get(f.id);if(!summary)scan.errors++;else if(summary.kind==='record')scan.records.push(summary.record);else if(summary.kind==='restricted')scan.excluded++}
      scan.cursor+=group.length;
      renderDashboard(); // show useful results before the remaining groups finish
    }
  }catch(e){if(todayState===scan){$('today-status').textContent='Unable to finish loading Today. Refresh to try again.';if(!sessionLost)toast(e.message,true)}}
  finally{
    scan.running=false;
    if(todayState===scan&&state.store===store){renderDashboard();if(sessionLost)$('today-status').textContent+=' Sign in again to continue.'}
  }
}
async function showToday(reuseIndex=false){
  if(!state.store||state.loading||state.saving)return;
  if(!allowDiscard())return;
  const store=state.store,scan={files:null,cursor:0,records:[],errors:0,excluded:0,running:false};
  todayState=scan;
  state.note=null;source.value='';$('editor').hidden=true;$('welcome').hidden=true;$('today-view').hidden=false;
  $('today-date').textContent=new Date().toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric',year:'numeric'});
  $('today-status').textContent='Indexing the vault in the background. You can browse or capture now.';$('today-content').replaceChildren();$('today-more').hidden=true;
  closeSidebar();$('main').focus({preventScroll:true});controls();
  try{
    await ensureIndex(!reuseIndex);
    if(todayState!==scan||state.store!==store||sessionLost)return;
    scan.files=candidates(state.entries,store.root,state.demo);
    await scanToday();
  }catch(e){if(todayState===scan&&state.store===store)$('today-status').textContent='Could not finish loading the vault. Refresh to try again.'}
}
$('today-nav').onclick=()=>showToday();$('today-welcome').onclick=()=>showToday();
$('today-more').onclick=scanToday;
$('today-capture').onclick=captureDialog;

document.querySelectorAll('.close-dialog').forEach(b=>b.onclick=()=>b.closest('dialog').id==='capture-dialog'?captureClose():b.closest('dialog').close());
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'&&state.note){e.preventDefault();$('save').click()}});
controls();
restoreSession();
if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('./sw.js').catch(()=>{/* App remains usable without install support. */});
