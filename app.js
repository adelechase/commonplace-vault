import {Drive,DemoDrive,FOLDER,isNote,parseFolder,DRIVE_SCOPE} from './drive.js';
import {renderMarkdown} from './markdown.js';

const $=id=>document.getElementById(id);
const state={store:null,entries:new Map(),folder:null,note:null,saving:false,loading:false,mode:'read',demo:false,serial:0};
const source=$('source');
const dirty=()=>!!state.note && source.value!==state.note.body;
const allowDiscard=()=>!dirty() || confirm('Discard unsaved changes to this note?');
let toastTimer, gisPromise;
function toast(s,error=false){$('toast').textContent=s;$('toast').classList.toggle('error',error);$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,error?8500:4200)}
function busy(flag){state.loading=flag;controls()}
function controls(){
  const active=!!state.store;
  for(const id of ['new-folder','new-note','refresh','search']) $(id).disabled=!active||state.loading||state.saving;
  $('settings').disabled=state.loading||state.saving;
  $('save').disabled=!dirty()||state.saving||state.loading||state.note?.file.capabilities?.canEdit===false;
  $('save').textContent=state.saving?'Saving…':'Save note';
  source.readOnly=state.saving||state.loading||state.note?.file.capabilities?.canEdit===false;
  $('save-state').textContent=dirty()?'Unsaved changes':state.note?(state.demo?'Sample · memory only':'Saved in Drive'):'';
  $('disconnect').hidden=!active;
  window.onbeforeunload=dirty()?e=>{e.preventDefault();e.returnValue=''}:null;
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
  if(!notes.length){const p=document.createElement('p');p.className='file-empty';p.textContent=q?'No matching note titles or paths.':'No notes in this folder.';files.append(p)}
  $('vault-summary').textContent=[...state.entries.values()].filter(isNote).length+' notes · '+(path(state.folder)||root.name);
}
function goFolder(id){if(state.loading||state.saving)return;state.folder=id;$('search').value='';nav()}
function showMode(mode){
  state.mode=mode;$('read-tab').setAttribute('aria-pressed',String(mode==='read'));$('edit-tab').setAttribute('aria-pressed',String(mode==='edit'));source.hidden=mode!=='edit';$('preview').hidden=mode!=='read';
  if(mode==='read')drawPreview();
}
function drawPreview(){
  renderMarkdown($('preview'),source.value,followLink,(idx,checked)=>{
    if(state.saving||state.loading||source.readOnly){drawPreview();return;}
    // Replace just the selected line's marker; preserve line endings.
    const rows=source.value.split('\n');rows[idx]=rows[idx].replace(/^(\s*[-*] \[)[ xX](\])/,(_,a,b)=>a+(checked?'x':' ')+b);source.value=rows.join('\n');controls();
  });
}
function followLink(dest){
  const goal=dest.split('#')[0].replace(/\.md$/i,'').toLowerCase();
  const match=[...state.entries.values()].filter(f=>isNote(f)&&(f.name.replace(/\.md$/i,'').toLowerCase()===goal||path(f.id).replaceAll(' / ','/').replace(/\.md$/i,'').toLowerCase()===goal));
  if(match.length===1)openNote(match[0].id);else if(match.length>1){$('search').value=goal;nav();openSidebar();toast('Multiple matching notes. Choose one from the results.')}else toast('Linked note does not exist in this vault.',true)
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
    state.note=note;source.value=note.body;
    state.folder=note.file.parents?.[0]||state.store.root;
    $('breadcrumbs').textContent=state.entries.get(state.store.root).name+' / '+(path(state.folder)?path(state.folder)+' / ':'')+note.file.name;
    $('note-title').textContent=note.file.name.replace(/\.md$/i,'');
    $('welcome').hidden=true;$('editor').hidden=false;
    showMode('read');nav();closeSidebar();$('main').focus({preventScroll:true});
  }catch(e){toast(e.message,true)}finally{busy(false)}
}
async function refresh(){
  if(!state.store||state.loading||state.saving)return;
  busy(true);
  try{state.entries=await state.store.index();if(!state.entries.has(state.folder))state.folder=state.store.root;nav();toast(dirty()?'Vault refreshed. Unsaved note left untouched.':'Vault refreshed.');}
  catch(e){toast(e.message,true)}finally{busy(false)}
  if(state.note&&!dirty()&&state.entries.has(state.note.file.id))await openNote(state.note.file.id,true);
}
async function activate(store,demo){
  const list=await store.index(); // Do not clear previous session until new vault verified.
  state.store?.disconnect();
  state.store=store;state.entries=list;state.demo=demo;state.folder=store.root;state.note=null;source.value='';$('search').value='';
  $('connection').textContent=demo?'Sample vault':'Drive connected';
  $('welcome').hidden=false;$('editor').hidden=true;
  $('welcome').querySelector('.eyebrow').textContent=demo?'SAMPLE DATA':'GOOGLE DRIVE CONNECTED';
  $('welcome').querySelector('h1').textContent=demo?'Explore your sample vault.':'Your vault is ready.';
  $('welcome').querySelector('.intro').textContent='Select a note from the vault browser, or create a new one.';
  nav();controls();
}
function loadGIS(){
  if(window.google?.accounts?.oauth2)return Promise.resolve();
  if(!gisPromise)gisPromise=new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';script.async=true;script.onload=()=>resolve();script.onerror=()=>{gisPromise=null;script.remove();reject(Error('Google sign-in did not load. Check your connection.'))};document.head.append(script);
  });
  return gisPromise;
}
function connectionDialog(){
  $('connection-dialog').showModal();
  $('auth-message').textContent='Loading Google sign-in…';$('connect').disabled=true;
  loadGIS().then(()=>{$('connect').disabled=false;$('auth-message').textContent=''}).catch(e=>{$('auth-message').textContent=e.message});
}
$('client-id').value=window.COMMONPLACE_CONFIG?.clientId||'';
$('connect-welcome').onclick=connectionDialog;$('settings').onclick=connectionDialog;
$('connection-form').onsubmit=e=>{
  e.preventDefault();if(!allowDiscard())return;
  let root;try{root=parseFolder($('folder-id').value);if(!/^[\w.-]+\.apps\.googleusercontent\.com$/.test($('client-id').value.trim()))throw Error('Enter a valid Google OAuth web client ID.');}catch(e){$('auth-message').textContent=e.message;return}
  $('connect').disabled=true;$('auth-message').textContent='Waiting for Google authorization…';
  try{
    const client=google.accounts.oauth2.initTokenClient({
      client_id:$('client-id').value.trim(),scope:DRIVE_SCOPE,
      callback:async res=>{
        if(res.error){$('connect').disabled=false;$('auth-message').textContent=res.error_description||res.error;return}
        if(!google.accounts.oauth2.hasGrantedAllScopes(res,DRIVE_SCOPE)){$('connect').disabled=false;$('auth-message').textContent='The Drive permission is required for existing vault files.';return}
        $('auth-message').textContent='Checking vault folder…';busy(true);
        try{await activate(new Drive(res.access_token,Number(res.expires_in),root),false);$('connection-dialog').close();toast('Connected to Google Drive.');openSidebar()}
        catch(e){$('auth-message').textContent=e.message}
        finally{$('connect').disabled=false;busy(false)}
      },
      error_callback:e=>{$('connect').disabled=false;$('auth-message').textContent='Sign-in was not completed: '+(e.type||'unknown error')}
    });
    client.requestAccessToken({prompt:'select_account',include_granted_scopes:false});
  }catch(e){$('connect').disabled=false;$('auth-message').textContent=e.message}
};
$('disconnect').onclick=()=>{
  if(!allowDiscard()||state.saving||state.loading)return;
  const token=state.store?.disconnect();if(token&&window.google?.accounts?.oauth2)google.accounts.oauth2.revoke(token,()=>{});
  state.store=null;state.entries=new Map();state.note=null;state.folder=null;source.value='';$('preview').replaceChildren();$('search').value='';$('folder-id').value='';$('connection').textContent='Not connected';$('editor').hidden=true;$('welcome').hidden=false;$('welcome').querySelector('.eyebrow').textContent='YOUR PERSONAL KNOWLEDGE BASE';$('welcome').querySelector('h1').textContent='A place for everything you want to keep.';$('welcome').querySelector('.intro').textContent='Read and edit your Obsidian notes on the go, without downloading a full copy of your vault.';$('vault-summary').textContent='Connect a vault to begin';nav();controls();$('connection-dialog').close();toast('Disconnected.');
};
$('demo').onclick=async()=>{if(!allowDiscard())return;busy(true);try{await activate(new DemoDrive(),true)}finally{busy(false)}await openNote('welcome')};
$('browse-toggle').onclick=()=>{if($('sidebar').classList.contains('open'))closeSidebar();else openSidebar()};
$('search').oninput=nav;$('refresh').onclick=refresh;
$('read-tab').onclick=()=>showMode('read');$('edit-tab').onclick=()=>{showMode('edit');source.focus()};source.oninput=controls;
$('save').onclick=async()=>{
  if(!dirty()||state.saving||state.loading)return;
  state.saving=true;controls();const body=source.value;
  try{state.note=await state.store.save(state.note,body);state.entries.set(state.note.file.id,state.note.file);toast(state.demo?'Saved in sample memory.':'Saved to Google Drive.');}
  catch(e){toast(e.message,true)}finally{state.saving=false;controls()}
};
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
  try{f=await state.store.create(state.folder,name,createFolder);state.entries.set(f.id,f);$('create-dialog').close();nav();toast(createFolder?'Folder created.':'Note created.')}
  catch(e){toast(e.message,true)}finally{$('create-submit').disabled=false;busy(false)}
  if(f){if(createFolder)goFolder(f.id);else {state.note=null;await openNote(f.id);showMode('edit');source.focus()}}
};
document.querySelectorAll('.close-dialog').forEach(b=>b.onclick=()=>b.closest('dialog').close());
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'&&state.note){e.preventDefault();$('save').click()}});
controls();
if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('./sw.js').catch(()=>{/* App remains usable without install support. */});
