import {rememberView,restoreView,clearView} from './view-state.js?v=34';
import {createMediaArchive} from './media-archive.js?v=46';
import {DemoDrive,FOLDER,isNote} from './drive.js';
import {SessionDrive, sessionStatus, signOut, startSignIn} from './session-drive.js?v=30';
import {renderMarkdown} from './markdown.js';
import {createRichEditor} from './rich-editor.js';
import {buildCapture,captureFolder,TYPES,projectKind,buildProjectTemplate,buildNoteDraft,recoverPendingNote} from './capture.js';
import {dailyCandidates,summarize,dashboard,renderToday,dateString,localNoteLinks,renderMarginThreads,folderNoteCounts,noteProperties} from './today.js?v=30';
import {createAttachmentUI} from './attachment-ui.js?v=24';
import {fileType,previewKind,attachmentLink,validName,MAX_ATTACHMENT,formatSize} from './attachments.js';
import {renderStudio,renderCabinet,renderJournal,noteExcerpt,logPhoto,renderStudioWeek} from './studio.js?v=30';
import {makePhotoCaption,resetPhotoMetadata,setPhotoAddressEnabled} from './photo-metadata.js';

const $=id=>document.getElementById(id);
const state={store:null,entries:new Map(),folder:null,note:null,saving:false,loading:false,mode:'read',demo:false,serial:0};
const source=$('source');
const dirty=()=>!!state.note && (source.value!==state.note.body||(state.note.draft&&!!$('draft-title').value.trim()));
const allowDiscard=()=>!dirty() || confirm('Discard unsaved changes to this note?');
const rich=createRichEditor({onChange:text=>{source.value=text;controls()},onAtom:previewEditorAttachment});
function previewEditorAttachment(node,raw){
  const store=state.store;if(!store?.attachments||!raw)return;
  const dest=raw.replace(/^!\[\[/,'').replace(/\]\]$/,'').split('|')[0];
  if(previewKind(dest)!=='image')return;
  ensureMedia().then(()=>{
    if(!node.isConnected||state.store!==store||sessionLost)return;
    const wanted=dest.toLowerCase(),matches=mediaList.filter(f=>dest.includes('/')?f.path.toLowerCase()===wanted:f.name.toLowerCase()===wanted);
    if(matches.length!==1)return;
    const img=document.createElement('img');img.src=store.attachmentURL(matches[0].id);img.loading='lazy';img.alt=matches[0].name;img.className='cp-atom-image';img.onerror=()=>img.remove();node.append(img);
  });
}
function focusEditor(){if(state.mode==='markdown')source.focus();else if(state.mode==='edit')rich.focus()}

const attachmentUI=createAttachmentUI({getStore:()=>state.store,canInsert:()=>!!state.note&&!source.readOnly,insertLink:link=>{if(!state.note||source.readOnly)return;source.value=source.value.trimEnd()+'\n\n'+link+'\n';showMode('edit');controls();focusEditor()},attachFile:attachToCurrentNote,notify:toast,onUpload:savedAttachment,onSimilar:similarPhotos});
$('attachments-nav').onclick=()=>{if(state.note&&!$('editor').hidden&&!source.readOnly)attachmentUI.open(null,state.note.file.name.replace(/\.md$/i,''));else attachmentUI.open()};
$('note-attach').onclick=()=>{if(state.note&&!source.readOnly)attachmentUI.open(null,state.note.file.name.replace(/\.md$/i,''))};
window.addEventListener('beforeunload',e=>{if(attachmentUI.dirty()||!$('reading-log-dialog').hidden||$('archive-edit-dialog').open){e.preventDefault();e.returnValue=''}});
const beeTogglePending=new Set();
function linkedBeeTask(body){const p=noteProperties(body);return p?.type==='task'&&p.source==='bee'&&p.source_id?{id:p.source_id,completed:['done','completed'].includes(p.status)||!!p.completed_on}:null;}
let toastTimer, sessionLost=false;
let indexReady=false,indexPromise=null,folderReady=new Set(),folderPending=new Map(),localRevision=0,localChanges=new Map();
let mediaRevision=0,mediaList=[],mediaLoaded=false,mediaPartial=false,mediaPromise=null,mediaError='',cabinetFilter='all',cabinetLimit=18,cabinetLayout='gallery',cabinetSize='2',journalLimit=12;
const views=['welcome','studio-view','today-view','cabinet-view','journal-view','media-archive-view','editor'];
const archiveUI=createMediaArchive({getStore:()=>state.demo||sessionLost?null:state.store,notify:toast});
let studioStickerIndex=0;
function rotateStudioSticker(){
  const items=[...document.querySelectorAll('#studio-sticker-rotation .studio-sticker-item')];
  if(!items.length||$('studio-view').hidden||document.visibilityState==='hidden')return;
  studioStickerIndex=(studioStickerIndex+1)%items.length;
  items.forEach((el,index)=>el.classList.toggle('is-current',index===studioStickerIndex));
}
setInterval(rotateStudioSticker,8000);

const summaryCache=new Map();
// Excerpts are fetched only for visible project/journal entries, at most two at a time.
// Keep short rendered excerpts in memory only; never persist note bodies or previews.
const excerptCache=new Map(),excerptNodes=new WeakMap();
let excerptQueue=[],excerptRunning=0,excerptGeneration=0;
const excerptObserver=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){excerptObserver.unobserve(entry.target);const job=excerptNodes.get(entry.target);if(job)excerptQueue.push(job)}
  pumpExcerpts();
},{rootMargin:'80px'});
function clearExcerpts(){excerptGeneration++;excerptObserver.disconnect();excerptQueue=[];excerptCache.clear()}
function excerptVisible(node){return node.isConnected&&!node.closest('[hidden]')&&!sessionLost}
function notePreview(id,node,apply){
  const file=state.entries.get(id);if(!file||!state.store)return;
  const version=file.version,hit=excerptCache.get(id);
  if(version&&hit?.version===version){apply(hit.result);return}
  excerptNodes.set(node,{id,node,apply,version,store:state.store,generation:excerptGeneration});
  excerptObserver.observe(node);
}
function pumpExcerpts(){
  while(excerptRunning<2&&excerptQueue.length){
    const job=excerptQueue.shift();
    if(job.generation!==excerptGeneration||job.store!==state.store||!excerptVisible(job.node))continue;
    const hit=excerptCache.get(job.id);
    if(job.version&&hit?.version===job.version){job.apply(hit.result);continue}
    excerptRunning++;
    job.store.read(job.id).then(note=>{
      if(job.generation!==excerptGeneration||job.store!==state.store||sessionLost)return;
      const current=state.entries.get(job.id);
      if(!current||(current.version&&current.version!==note.file.version))return;
      const result={...noteExcerpt(note.body,note.file.name.replace(/\.md$/i,'')),links:localNoteLinks(note.body)};
      if(note.file.version){
        excerptCache.set(job.id,{version:note.file.version,result});
        if(excerptCache.size>48)excerptCache.delete(excerptCache.keys().next().value);
      }
      if(excerptVisible(job.node))job.apply(result);
    }).catch(()=>{}).finally(()=>{excerptRunning--;pumpExcerpts()});
  }
}
function toast(s,error=false){$('toast').textContent=s;$('toast').classList.toggle('error',error);$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,error?8500:4200)}
function busy(flag){state.loading=flag;controls()}
function leadingHeading(text){
  const body=String(text||'').replace(/^\uFEFF/,'').replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/,'').trimStart();
  return /^#(?:[ \t]+)\S/.test(body);
}
function updateNoteHeading(){
  const draft=!!state.note?.draft;
  $('draft-title').hidden=!draft;
  $('draft-title').readOnly=state.saving||state.loading;
  $('note-title').hidden=draft||(!!state.note&&state.mode!=='markdown'&&leadingHeading(source.value));
  $('note-title').parentElement.classList.toggle('single-title',!draft&&$('note-title').hidden);
}
function controls(){
  const active=!!state.store;
  const beeTask=state.note&&!state.note.draft?linkedBeeTask(state.note.body):null;
  $('bee-task-toggle').hidden=!beeTask||state.demo;
  $('bee-task-toggle').disabled=!!beeTask&&(dirty()||state.saving||state.loading||beeTogglePending.has(state.note.file.id));
  if(beeTask)$('bee-task-toggle').textContent=beeTask.completed?'Reopen in Bee':'Mark complete in Bee';
  updateNoteHeading();
  for(const id of ['new-folder','new-note','new-project','refresh','search','capture','capture-welcome','today-nav','today-welcome','today-capture','studio-nav','cabinet-nav','media-archive-nav','journal-nav','global-search','mobile-studio','mobile-journal','mobile-today','mobile-cabinet','mobile-media-archive','mobile-search','studio-capture','studio-today-link','studio-upload','studio-projects-link','studio-library-link','studio-all-notes','journal-new','editor-new','mobile-refresh']) $(id).disabled=!active||state.loading||state.saving;
  $('media-archive-nav').disabled=!active||state.demo||state.loading||state.saving||sessionLost;
  $('mobile-media-archive').disabled=$('media-archive-nav').disabled;
  $('attachments-nav').disabled=!active||state.demo||state.loading||state.saving||sessionLost;
  $('cabinet-upload').disabled=$('attachments-nav').disabled;$('studio-upload').disabled=$('attachments-nav').disabled;const attachContext=state.note&&!$('editor').hidden&&state.note.file.capabilities?.canEdit!==false;$('attachments-nav').title=attachContext?'Attach media to this note':'Attachments';$('attachments-nav').setAttribute('aria-label',$('attachments-nav').title);
  $('mobile-nav').hidden=!active;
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
  rich.setReadOnly(source.readOnly||!state.note);
  $('save-state').textContent=dirty()?'Unsaved changes':state.note?.draft?'New note · not yet saved':state.note?(state.demo?'Sample · memory only':'Saved to '+(state.provider||'Google Drive')):'';
  $('disconnect').hidden=!active;
  $('connect').hidden=active&&!state.demo&&!sessionLost;
  $('connect-welcome').hidden=active&&!state.demo&&!sessionLost;
  $('demo').hidden=active;
  window.onbeforeunload=(dirty()||captureDirty()||attachmentUI.dirty())?e=>{e.preventDefault();e.returnValue=''}:null;
}
function tabStorage(){try{return window.sessionStorage}catch{return null}}
function rememberCurrentView(){
  if(!state.store||state.demo||sessionLost)return;
  const view=views.find(v=>!$(v).hidden);
  if(!view||view==='welcome'||(view==='editor'&&state.note?.draft))return;
  rememberView({view,note:view==='editor'?state.note?.file.id:null,folder:state.folder,mode:state.mode,
    filter:cabinetFilter,layout:cabinetLayout,size:cabinetSize,sort:$('cabinet-sort').value,query:view==='cabinet-view'?$('cabinet-search').value:''},location,history,tabStorage());
}
async function openSavedView(saved){
  if(saved.view==='editor'&&saved.note){
    await openNote(saved.note,true,saved.mode);
    if(state.note?.file.id===saved.note){if(state.folder)loadFolder(state.folder);return;}
    toast('The previously opened note is unavailable. Opening Studio instead.',true);
  }else if(saved.view==='media-archive-view'){showArchive();return}
  else if(saved.view==='today-view'){showToday(true);return}
  else if(saved.view==='journal-view'){showJournal();return}
  else if(saved.view==='cabinet-view'){
    showCabinet(false,saved.filter);setCabinetLayout(saved.layout);
    if(saved.folder&&state.entries.get(saved.folder)?.mimeType===FOLDER)goFolder(saved.folder);
    $('cabinet-sort').value=saved.sort;cabinetSize=saved.size;$('cabinet-size').value=saved.size;
    $('cabinet-search').value=saved.query;startUnifiedSearch(true);rememberCurrentView();return;
  }
  showToday(true,'studio-view');
}
function setView(id){
  if(id!=='editor')rich.clear();
  for(const v of views)$(v).hidden=v!==id;
  const selected=id==='editor'?'journal-view':id;
  for(const [v,nav] of [['studio-view','studio-nav'],['today-view','today-nav'],['cabinet-view','cabinet-nav'],['media-archive-view','media-archive-nav'],['journal-view','journal-nav'],['studio-view','mobile-studio'],['today-view','mobile-today'],['cabinet-view','mobile-cabinet'],['media-archive-view','mobile-media-archive'],['journal-view','mobile-journal']]){
    if(v===selected)$(nav).setAttribute('aria-current','page');else $(nav).removeAttribute('aria-current');
  }
  if(id!=='media-archive-view')archiveUI.stop();
  $('main').focus({preventScroll:true});controls();rememberCurrentView();
}
function withinFolder(id,ancestor){
  if(!ancestor)return false;const seen=new Set();
  while(id&&!seen.has(id)){if(id===ancestor)return true;seen.add(id);id=state.entries.get(id)?.parents?.[0]}
  return false;
}
function namedRoot(names){return [...state.entries.values()].find(f=>f.mimeType===FOLDER&&f.parents?.includes(state.store?.root)&&names.includes(f.name))}
function journalRoot(){return namedRoot(['02 Journal','Journal','Memories'])}
function mediaURL(id){return state.store?.attachmentURL?.(id)||''}
function openMedia(f){if(state.store?.attachments){if(typeof attachmentUI.openFile==='function')attachmentUI.openFile(f);else attachmentUI.open(f.path)}}
function savedAttachment(f){
  mediaRevision++;mediaList=[f,...mediaList.filter(x=>x.id!==f.id)];renderCreative();
}
function resetCreative(){
  archiveUI.reset();
  resetPhotoSearch();cancelNoteFind(sidebarNoteFind);lastNoteListing=0;resetPhotoMetadata();
  mediaRevision=0;mediaList=[];mediaLoaded=false;mediaPartial=false;mediaPromise=null;mediaError='';cabinetFilter='all';cabinetLimit=18;cabinetLayout='gallery';cabinetSize='2';journalLimit=12;clearExcerpts();delete $('studio-projects').dataset.selected;$('cabinet-grid-view').setAttribute('aria-pressed','true');$('cabinet-list-view').setAttribute('aria-pressed','false');$('cabinet-size').value='2';$('cabinet-size').disabled=false;
  for(const id of ['studio-projects','studio-project-index','studio-media','studio-log','studio-recent','studio-tasks','studio-deadlines','cabinet-grid','journal-entries','editor-siblings']){$(id).replaceChildren();delete $(id).dataset.key;delete $(id).dataset.featureKey;}
}
async function ensureMedia(force=false){
  if(!state.store?.attachments){mediaLoaded=true;return}
  if(mediaPromise)return mediaPromise;
  if(mediaLoaded&&!force)return;
  const store=state.store,revision=mediaRevision;mediaError='';
  let work=store.attachments().then(r=>{
    if(state.store===store&&!sessionLost){mediaList=mediaRevision===revision?r.files:[...r.files,...mediaList.filter(f=>!r.files.some(x=>x.id===f.id))];mediaPartial=r.partial;mediaLoaded=true;}
  }).catch(e=>{if(state.store===store){mediaError=e.message;mediaLoaded=false}}).finally(()=>{
    if(mediaPromise===work)mediaPromise=null;if(state.store===store)renderCreative();
  });
  mediaPromise=work;return work;
}
function searchableNotes(){
  const hidden=namedRoot(['99 System']);return [...state.entries.values()].filter(f=>isNote(f)&&(!hidden||!withinFolder(f.id,hidden.id))&&!(/^template\s*-/i.test(f.name)));
}
function visibleNotes(){
  const archive=namedRoot(['12 Archive']);return searchableNotes().filter(f=>!archive||!withinFolder(f.id,archive.id));
}
function openCollection(id){
  if(!state.store||state.loading||state.saving)return;
  if(!allowDiscard())return;
  resetPhotoSearch();
  state.note=null;source.value='';goFolder(id);openSidebar();setView('cabinet-view');
  $('cabinet-search').value=state.entries.get(id)?.name||'';cabinetFilter='note';cabinetLimit=18;
  markFilter();ensureIndex().catch(()=>{});ensureMedia();renderCreative();rememberCurrentView();
}
function renderCreative(){
  if(!state.store||sessionLost)return;
  const active=todayState?.records||[],data=dashboard(active,dateString());
  if(!$('studio-view').hidden){
    const projectRoot=namedRoot(['05 Projects','Projects']);const projectFolders=projectRoot?['Pottery','Writing','Other'].map(n=>children(projectRoot.id).find(f=>f.mimeType===FOLDER&&f.name===n)).filter(Boolean):[];const collections=[...projectFolders,...['05 Projects','09 Collections','07 Media','Projects','Media'].map(n=>namedRoot([n])).filter(Boolean).filter(f=>f.id!==projectRoot?.id)].slice(0,6);
    renderStudio({data,media:mediaList,mediaLoaded:mediaLoaded||!!mediaError,loading:!todayState?.files||todayState.running,indexReady,collections,onNote:id=>openNote(id),onFolder:openCollection,onMedia:openMedia,url:mediaURL,today:dateString(),onUpload:()=>state.store?.attachments?attachmentUI.open():toast('Attach files after connecting Drive.'),onCapture:captureDialog,preview:notePreview,onTask:()=>captureDialog('task'),onLink:followLink,counts:folderNoteCounts(state.entries),onToggleBee:toggleLinkedBeeTask});
    if(mediaError&&!mediaList.length){$('studio-media').textContent='Attachments could not load. Refresh to try again.';delete $('studio-media').dataset.key}
  }
  if(!$('today-view').hidden){
    renderStudioWeek($('today-week'),dateString());
    renderToday($('today-content'),data,dateString(),id=>openNote(id),{media:mediaList,includePhotos:true,makePhoto:f=>logPhoto(f,mediaURL),onMedia:openMedia,onLink:followLink,onTask:()=>captureDialog('task'),onToggleBee:toggleLinkedBeeTask,loading:!todayState?.files||todayState.running});
  }
  if(!$('cabinet-view').hidden){
    updateSearchControls();
    renderCabinet({notes:$('cabinet-search').value.trim()?searchableNotes():visibleNotes(),noteResults:libraryNoteFind.results,media:mediaList,filter:cabinetFilter,query:$('cabinet-search').value,aiResults:photoSearchResults,similarOnly:photoSearchSimilar,sort:$('cabinet-sort').value,limit:cabinetLimit,ready:indexReady,mediaLoaded:mediaLoaded||!!mediaError,partial:mediaPartial,onNote:id=>openNote(id),onMedia:openMedia,url:mediaURL,path,layout:cabinetLayout,size:cabinetSize,preview:notePreview});
    if(mediaError)$('cabinet-status').textContent+=' · Attachments could not load. Refresh to retry.';
  }
  if(!$('journal-view').hidden){
    const root=journalRoot(),entries=root?visibleNotes().filter(f=>withinFolder(f.id,root.id)):[];
    $('journal-status').textContent=root?root.name.replace(/^\d{2}\s+/,'')+' · '+entries.length+' '+(entries.length===1?'entry':'entries')+' · Last modified'+(!indexReady?' · Loading more…':''):'No Journal folder found. Use the Index to select a notebook.';
    $('journal-new').disabled=!root||state.loading||state.saving;
    renderJournal($('journal-entries'),entries,id=>openNote(id),null,indexReady,{limit:journalLimit,preview:notePreview,media:mediaList,url:mediaURL,onLink:followLink});
  }
  if(!$('editor').hidden&&state.note){
    const currentFolder=state.note.file.parents?.[0],label=state.entries.get(currentFolder)?.name||'Notes';
    $('editor-index-title').textContent=label.replace(/^\d{2}\s+/,'');
    renderJournal($('editor-siblings'),children(currentFolder).filter(isNote),id=>openNote(id),state.note.file.id,indexReady||folderReady.has(currentFolder));
  }
}
function markFilter(){for(const b of $('cabinet-filters').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.filter===cabinetFilter))}
function showCabinet(focus=false,filter='all'){
  if(!state.store||state.loading||state.saving||!allowDiscard())return false;
  resetPhotoSearch();
  state.note=null;source.value='';setView('cabinet-view');closeSidebar();cabinetFilter=filter;cabinetLimit=18;$('cabinet-search').value='';markFilter();
  ensureIndex().then(renderCreative).catch(()=>{$('cabinet-status').textContent='Vault index unavailable. Refresh to retry.'});ensureMedia();renderCreative();if(focus)$('cabinet-search').focus();if(filter==='photo')getPhotoStatus();rememberCurrentView();return true;
}
function showJournal(){
  if(!state.store||state.loading||state.saving||!allowDiscard())return;
  state.note=null;source.value='';journalLimit=12;setView('journal-view');closeSidebar();ensureMedia();
  const root=journalRoot();if(root)goFolder(root.id);
  ensureIndex().then(renderCreative).catch(()=>{$('journal-status').textContent='Index unavailable. Refresh to retry.'});renderCreative();
}
function path(id){
  const names=[];const seen=new Set();
  while(id&&id!==state.store?.root&&!seen.has(id)){seen.add(id);const f=state.entries.get(id);if(!f)break;names.unshift(f.name);id=f.parents?.[0]}
  return names.join(' / ');
}
function itemBtn(cls,symbol,title,current,fn){
  const b=document.createElement('button');b.type='button';b.className=cls+(current?' selected':'');const icon=document.createElement('span');if(symbol==='▱'||symbol==='⌂'){icon.innerHTML='<svg class="folder-sticker" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><path d="M3 11V7q0-2 2-2h8l3 4h11q2 0 2 2v14q0 2-2 2H5q-2 0-2-2Z" fill="#c6b4e3" stroke="#f6e2bd" stroke-width="1.5" stroke-linejoin="round"/><path d="M3 13h26v12q0 2-2 2H5q-2 0-2-2Z" fill="#a9c8d7" stroke="#344b3f" stroke-width="1.2" stroke-linejoin="round"/><rect x="11" y="17" width="10" height="5" rx="1.4" fill="#f9de74"/><path d="M13 19.5h6" stroke="#344b3f" stroke-width="1.1" stroke-linecap="round"/></svg>';}else icon.textContent=symbol;icon.setAttribute('aria-hidden','true');const text=document.createElement('span');text.textContent=title;b.append(icon,text);b.onclick=fn;return b;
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
  const kind=projectKind(state.entries,state.folder,state.store.root);$('new-project').hidden=!kind;$('new-project-label').textContent=kind?'New '+kind.toLowerCase()+' project':'New project';
  const up=state.entries.get(state.folder)?.parents?.[0];
  const counts=folderNoteCounts(state.entries);
  const indexRow=(f,current)=>{
    const b=document.createElement('button');b.type='button';b.className='tree-btn ruled-index-row'+(current?' selected':'');
    b.setAttribute('aria-label',f.name);if(current)b.setAttribute('aria-current','location');
    const name=document.createElement('span');name.className='index-name';name.textContent=f.name.replace(/^\d{2}\s+/,'');
    const dots=document.createElement('span');dots.className='index-dots';dots.setAttribute('aria-hidden','true');
    const count=document.createElement('span');count.className='index-count';const n=counts.get(f.id)||0;count.textContent=indexReady?String(n):n?n+'+':'…';b.title=f.name+' · '+n+(indexReady?' notes':' notes indexed so far');
    b.append(name,dots,count);b.onclick=()=>goFolder(f.id);return b;
  };
  tree.append(indexRow(root,state.folder===root.id));
  if(up&&state.folder!==root.id){tree.append(itemBtn('tree-btn','↑','Up one level',false,()=>goFolder(up)))}
  const dirs=foldersInDisplayOrder(state.folder);
  for(const d of dirs)tree.append(indexRow(d,false));
  const q=$('search').value.trim().toLowerCase();
  const noteHits=sidebarNoteFind.query===q?new Map(sidebarNoteFind.results.map(r=>[r.id,r.version])):new Map();
  const notes=(q?searchableNotes().filter(f=>path(f.id).toLowerCase().includes(q)||noteHits.get(f.id)===String(f.version)):children(state.folder).filter(isNote)).sort(byName);
  for(const f of notes){
    const b=itemBtn('file-btn','–',f.name.replace(/\.md$/i,''),state.note?.file.id===f.id,()=>openNote(f.id));
    if(q){const small=document.createElement('span');small.className='smallpath';small.textContent=path(f.parents?.[0])||root.name;b.lastChild.append(small)}
    files.append(b);
  }
  if(!notes.length||q&&sidebarNoteFind.query===q&&sidebarNoteFind.busy){const p=document.createElement('p');p.className='file-empty';p.textContent=q&&sidebarNoteFind.query===q&&sidebarNoteFind.busy?'Searching note contents…':!indexReady&&(q||!folderReady.has(state.folder))?'Loading notes…':q?'No matching notes.':'No notes in this folder.';files.append(p)}
  $('vault-summary').textContent=[...state.entries.values()].filter(isNote).length+' notes'+(!indexReady?' indexed so far':'')+' · '+(path(state.folder)||root.name);
  renderCreative();
}
function goFolder(id){
  if(state.loading||state.saving)return;state.folder=id;$('search').value='';nav();rememberCurrentView();
  if(!indexReady&&!folderReady.has(id))loadFolder(id);
}
function recordLocal(file){state.entries.set(file.id,file);localChanges.set(file.id,{file,revision:++localRevision});summaryCache.delete(file.id);excerptCache.delete(file.id);renderCreative()}
function resetIndex(ready=false){
  indexReady=ready;indexPromise=null;folderReady=new Set();folderPending=new Map();localRevision=0;localChanges=new Map();summaryCache.clear();resetCreative();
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
    for(const [id,hit] of excerptCache)if(list.get(id)?.version!==hit.version)excerptCache.delete(id);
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
  state.mode=mode;$('read-tab').setAttribute('aria-pressed',String(mode==='read'));$('edit-tab').setAttribute('aria-pressed',String(mode==='edit'));$('markdown-tab').setAttribute('aria-pressed',String(mode==='markdown'));source.hidden=mode!=='markdown';$('rich-edit-view').hidden=mode!=='edit';$('preview').hidden=mode!=='read';
  if(mode==='read'){rich.clear();drawPreview()}else if(mode==='markdown'){rich.clear()}else if(mode==='edit'){rich.load(source.value);rich.setReadOnly(source.readOnly||!state.note)}
  updateNoteHeading();rememberCurrentView();
}
function attachmentReference(dest){return !!fileType(dest)&&(/^10 Attachments\//i.test(dest)||!dest.includes('/'))}
function drawPreview(){
  const store=state.store,noteID=state.note?.file.id;let listing;
  const embed=(dest,label)=>{
    if(!store?.attachments||!attachmentReference(dest))return null;
    const box=document.createElement('span');box.className='note-attachment';box.dataset.previewKind=previewKind(dest);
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
        if(kind==='image'){media.alt=label&&!/^\d+(?:x\d+)?$/.test(label)?label:'Photograph';media.loading='lazy';if(!label||/^\d+(?:x\d+)?$/.test(label))title.remove();}else{media.controls=true;media.preload='metadata';if(kind==='video')media.playsInline=true}
        media.addEventListener('error',()=>{detail.textContent='Preview unavailable. Download the original.';box.append(detail)},{once:true});
        media.src=href;box.append(media);if(kind==='image')box.append(makePhotoCaption(file,href,'note-photo-caption'));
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
    const rows=source.value.split('\n');rows[idx]=rows[idx].replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)[ xX](\])/,(_,a,b)=>a+(checked?'x':' ')+b);source.value=rows.join('\n');controls();
  },embed);
  // A leading heading is displayed once in the content, not duplicated in the header.
  const preview=$('preview');
  // Consecutive standalone image embeds form a responsive photo spread.
  const nodes=[...preview.children];let group=[];
  const flush=()=>{if(group.length>1){const grid=document.createElement('div');grid.className='note-photo-spread';group[0].before(grid);for(const n of group)grid.append(n)}group=[]};
  for(const n of nodes){
    const photo=n.tagName==='P'&&n.children.length===1&&n.firstElementChild?.matches('.note-attachment[data-preview-kind="image"]')&&[...n.childNodes].every(c=>c.nodeType!==3||!c.textContent.trim());
    if(photo)group.push(n);else flush();
  }flush();
  renderMarginThreads(preview,localNoteLinks(source.value),followLink);
}
async function attachToCurrentNote(file){
  if(!state.note||source.readOnly){toast('File uploaded to 10 Attachments. Open a writable note to attach it.',true);return}
  const wasDirty=dirty(),link='!'+attachmentLink(file.path);
  if(!source.value.split(/\r?\n/).includes(link)){
    const photoPlaceholder='Add or take a photograph with the attachment button.';
    if(previewKind(file.name)==='image'&&projectKind(state.entries,state.note.file.parents?.[0],state.store.root)==='Pottery'&&source.value.includes(photoPlaceholder))source.value=source.value.replace(photoPlaceholder,link);
    else source.value+=(source.value.endsWith('\n')?'\n':'\n\n')+link+'\n';
  }
  controls();
  if(state.note.draft){showMode('edit');toast('Attachment added to your draft. Save the note when ready.');}
  else if(!wasDirty){const saved=await saveNote();showMode('read');if(saved)toast('Attachment saved in this note.');else toast('File uploaded; note was not saved. Your attachment link is in the draft.',true)}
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
function presentNote(note,mode='read'){
  state.note=note;source.value=note.body;if(!note.draft)state.entries.set(note.file.id,note.file);$('draft-title').value='';
  state.folder=note.file.parents?.[0]||state.store.root;
  $('breadcrumbs').textContent=state.entries.get(state.store.root).name+(path(state.folder)?' / '+path(state.folder):'');
  $('note-title').textContent=note.file.name.replace(/\.md$/i,'');
  setView('editor');showMode(mode);nav();closeSidebar();$('main').focus({preventScroll:true});
}
async function openNote(id,force=false,mode='read'){
  if(state.loading||state.saving)return;
  if(!force&&state.note?.file.id===id){closeSidebar();return}
  if(!allowDiscard())return;
  const ticket=++state.serial;
  busy(true);
  try{
    const note=await state.store.read(id);if(ticket!==state.serial)return;
    presentNote(note,mode);
  }catch(e){toast(e.message,true)}finally{busy(false)}
}
async function refresh(){
  if(!state.store||state.loading||state.saving)return;
  if(!$('media-archive-view').hidden){await archiveUI.reload();return}
  if(!$('today-view').hidden){await showToday();return}
  if(!$('studio-view').hidden){ensureMedia(true);await showToday(false,'studio-view');return}
  if(!$('cabinet-view').hidden){ensureMedia(true);await ensureIndex(true).catch(e=>toast(e.message,true));if(!$('cabinet-view').hidden&&$('cabinet-search').value.trim())startUnifiedSearch(true);else renderCreative();return}
  if(!$('journal-view').hidden){await ensureIndex(true).catch(e=>toast(e.message,true));renderCreative();return}
  busy(true);
  try{await ensureIndex(true);toast(dirty()?'Vault refreshed. Unsaved note left untouched.':'Vault refreshed.');}
  catch(e){toast(e.message,true)}finally{busy(false)}
  if(state.note&&!dirty()&&state.entries.has(state.note.file.id))await openNote(state.note.file.id,true,state.mode);
}
async function activate(store,demo){
  const list=await store.index(!demo); // Only root and direct children on the critical path.
  state.store?.disconnect();
  state.store=store;sessionLost=false;resetIndex(demo);setPhotoAddressEnabled(!demo&&store.addressLookup===true);folderReady.add(store.root);state.entries=list;state.demo=demo;state.folder=store.root;state.note=null;source.value='';$('search').value='';
  $('connection').textContent=demo?'Sample vault':(state.provider||'Google Drive')+' connected';
  setView('welcome');
  $('welcome').querySelector('.eyebrow').textContent=demo?'SAMPLE DATA':(state.provider||'Google Drive').toUpperCase()+' CONNECTED';
  $('welcome').querySelector('h1').textContent=demo?'Explore your sample vault.':'Your vault is ready.';
  $('welcome').querySelector('.intro').textContent='Select a note from the vault browser, or create a new one.';
  nav();controls();
}
function lostSession(){
  sessionLost=true;summaryCache.clear();resetCreative();
  $('connection').textContent='Sign-in needed';
  $('connect-welcome').hidden=false;
  $('auth-message').textContent='Google needs you to sign in again. Copy any unsaved note text before continuing.';
  controls();
}
async function checkBeeImport(force=false){
  const panel=$('bee-sync-panel'),line=$('bee-sync-status'),button=$('bee-sync-now');
  if(!panel||!line||!button)return;
  panel.hidden=!state.store||state.demo||sessionLost;if(panel.hidden)return;
  button.disabled=true;line.textContent=force?'Importing a batch from Bee…':'Checking cloud import status…';
  try{
    const result=await state.store.call(force?'bee-sync-now':'bee-sync-status',{});
    if(result.paused){line.textContent='Cloud archive import is paused while the native Android importer is tested. Previously imported records remain available.';button.hidden=true;return}
    button.hidden=false;
    if(!result.configured){line.textContent='Bee API secret is not configured yet.';return}
    const c=result.counts||{},changed=(c.created||0)+(c.updated||0)+(c.preserved_edit||0);
    const phase=result.phase==='idle'?'Up to date':result.phase==='full'?'Backfilling '+(result.category||'Bee data'):result.phase==='recent'?'Importing recent Bee data':result.phase==='changes'?'Checking for changes':'Ready to import';
    const timestamp=result.lastSuccess?new Date(result.lastSuccess).toLocaleString():null;
    line.textContent=(result.running?'Import running · ':'')+phase+' · '+changed+' saved changes'+(c.unchanged?' · '+c.unchanged+' unchanged':'')+(timestamp?' · Last completed '+timestamp:'')+(result.lastError?' · '+result.lastError.replaceAll('_',' '):'');
    button.disabled=!!result.running;
  }catch{line.textContent='Could not check Bee import. Try again shortly.';button.disabled=false}
}
$('bee-sync-now')?.addEventListener('click',()=>checkBeeImport(true));
async function checkBeeTasks(force=false){
  const panel=$('bee-tasks-panel'),line=$('bee-tasks-status'),button=$('bee-tasks-now');
  panel.hidden=state.demo||sessionLost||typeof state.store?.call!=='function';if(panel.hidden)return;
  const store=state.store;button.disabled=true;line.textContent=force?'Synchronizing Bee tasks…':'Checking Bee tasks…';
  try{
    const r=await store.call(force?'bee-todo-now':'bee-todo-status',{});
    if(store!==state.store)return;
    line.textContent=r.configured===false?'Bee is not connected.':r.open+' open in Bee · '+r.mirrored+' linked tasks'+(r.pending?' · '+r.pending+' pending':'')+(r.lastError?' · '+r.lastError.replaceAll('_',' '):'');
    if(force){await ensureIndex(true);toast('Bee task list refreshed.');}
  }catch{line.textContent='Bee task sync is temporarily unavailable.'}
  finally{button.disabled=false;}
}
$('bee-tasks-now').onclick=()=>checkBeeTasks(true);
async function toggleLinkedBeeTask(row,completed,button){
  const store=state.store;if(!store?.call||beeTogglePending.has(row.id))return;
  beeTogglePending.add(row.id);if(button)button.disabled=true;controls();
  try{
    const result=await store.call('bee-todo-toggle',{id:row.id,version:String(row.version),completed});
    if(store!==state.store)return;
    if(!result.confirmed)throw Error('Bee did not confirm this change.');
    if(result.saved&&result.note){
      const summary=summarize(result.note);
      if(todayState&&summary.kind==='record'){
        todayState.records=todayState.records.filter(r=>r.id!==row.id);todayState.records.push(summary.record);
      }
      recordLocal(result.note.file);
      if(state.note?.file.id===row.id&&!dirty())presentNote(result.note,state.mode);
      renderCreative();
      toast(completed?'Completed in Bee and Commonplace.':'Reopened in Bee and Commonplace.');
    }else{toast('Bee confirmed the change. Commonplace will refresh during its next sync.');}
  }catch(e){toast(e.message,true);}
  finally{beeTogglePending.delete(row.id);if(button?.isConnected)button.disabled=false;controls();}
}
$('bee-task-toggle').onclick=()=>{const n=state.note,link=n&&linkedBeeTask(n.body);if(link&&!dirty())toggleLinkedBeeTask({id:n.file.id,version:n.file.version},!link.completed,$('bee-task-toggle'));};
async function checkNoteIndex(force=false){
  const panel=$('note-index-panel'),line=$('note-index-status'),button=$('note-index-now');
  panel.hidden=state.demo||sessionLost||typeof state.store?.call!=='function';if(panel.hidden)return;
  const store=state.store;button.disabled=true;line.textContent=force?'Indexing a batch of notes…':'Checking note index…';
  try{const result=await store.call(force?'note-search-now':'note-search-status',{});if(store!==state.store)return;
    line.textContent=result.configured===false?'Note index unavailable.':(result.running?'Indexing · ':'')+result.indexed+' of '+result.total+' notes indexed'+(result.pending?' · '+result.pending+' pending':'')+(result.lastError?' · '+result.lastError:'');
    button.disabled=!!result.running;
  }catch{if(store===state.store)line.textContent='Could not check the note index.'}
  finally{if(store===state.store)button.disabled=false;}
}
$('note-index-now').onclick=()=>checkNoteIndex(true);
function connectionDialog(){
  $('connection-dialog').showModal();
  $('auth-message').textContent=sessionLost?'Google needs you to sign in again. Copy any unsaved note text before continuing.':state.store&&!state.demo?'This device is signed in. Your session renews automatically.':'Sign in with your Google account to access your vault.';
  $('connect').disabled=false;controls();checkBeeImport();checkBeeTasks();checkNoteIndex();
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
  attachmentUI.close(true);clearView(location,history,tabStorage());sessionLost=false;state.store=null;resetIndex();state.entries=new Map();state.note=null;state.folder=null;source.value='';$('preview').replaceChildren();$('search').value='';$('connection').textContent='Not connected';$('editor').hidden=true;$('today-view').hidden=true;$('today-content').replaceChildren();todayState=null;setView('welcome');$('welcome').querySelector('.eyebrow').textContent='COMMONPLACE';$('welcome').querySelector('h1').textContent='Open your vault';$('welcome').querySelector('.intro').textContent='Sign in to browse and edit your Obsidian vault.';$('vault-summary').textContent='Connect a vault to begin';nav();busy(false);$('connection-dialog').close();toast('Signed out on this device.');
};
async function restoreSession(){
  const previous=restoreView(location.hash,tabStorage());busy(true);
  try{
    const status=await sessionStatus();
    state.provider=status.provider;
    if(status.connected){const store=new SessionDrive(status.root,lostSession);store.addressLookup=status.photoLocations===true||status.addressLookup===true;await activate(store,false)}
  }catch(e){$('connection').textContent='Connection unavailable';toast(e.message,true)}
  finally{busy(false)}
  if(state.store&&!state.demo)await openSavedView(previous);
  const code=new URLSearchParams(location.search).get('auth');
  if(code){
    history.replaceState(null,'',location.pathname+location.hash);
    const messages={cancelled:'Google sign-in was cancelled.',invalid:'Sign-in expired. Please try again.',permission:'Google Drive access and offline permission are required.',account:'Please use the Google account authorized for this vault.',vault:'The configured vault could not be opened.',google:'Google sign-in could not be completed. Please try again.'};
    toast(messages[code]||'Sign-in could not be completed.',true);
  }
}
$('demo').onclick=async()=>{if(!allowDiscard())return;busy(true);try{await activate(new DemoDrive(),true)}finally{busy(false)}await openNote('welcome')};
$('browse-toggle').onclick=()=>{if($('sidebar').classList.contains('open'))closeSidebar();else openSidebar()};
$('search').oninput=()=>{nav();scheduleNoteFind('sidebar',$('search').value);};$('refresh').onclick=refresh;
$('read-tab').onclick=()=>showMode('read');$('edit-tab').onclick=()=>{showMode('edit');focusEditor()};$('markdown-tab').onclick=()=>{showMode('markdown');focusEditor()};source.oninput=controls;
$('draft-title').oninput=controls;
$('draft-title').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();showMode('edit');focusEditor()}};
$('save').onclick=()=>saveNote();
async function saveDraftNote(){
  const draft=state.note;
  if(!draft?.draft||state.loading||state.saving)return false;
  let finalized;
  try{finalized=buildNoteDraft($('draft-title').value,source.value,draft.kind);}
  catch(error){toast(error.message+' Your draft is intact.',true);$('draft-title').focus();return false;}
  const {name,body}=finalized,parent=draft.file.parents[0];
  state.saving=true;controls();
  try{
    let file;
    if(draft.pending){
      file=await recoverPendingNote(state.store,parent,draft.pending,{name,body});
      if(!file)draft.pending=null;
    }
    if(!file){
      draft.pending={name,body};
      try{file=await state.store.create(parent,name,false,body)}
      catch(error){if(!error.uncertain)draft.pending=null;throw error}
    }
    recordLocal(file);
    const mode=state.mode;
    presentNote({file,body},mode);
    toast(state.demo?'Saved in sample memory.':'Note saved to '+(state.provider||'your vault')+'.');
    return true;
  }catch(error){toast(error.message+' Your draft is intact.',true);return false}
  finally{state.saving=false;controls()}
}
async function saveNote(){
  if(state.note?.draft)return saveDraftNote();
  if(!dirty())return true;
  if(state.saving||state.loading||source.readOnly)return false;
  state.saving=true;controls();const body=source.value;
  try{state.note=await state.store.save(state.note,body);recordLocal(state.note.file);toast(state.demo?'Saved in sample memory.':'Saved to '+(state.provider||'Google Drive')+'.');return true;}
  catch(e){
    // A failed response does not prove a write failed. Never retry blind.
    if(e.uncertain&&state.note&&state.store?.read){
      const before=state.note;
      const current=await state.store.read(before.file.id).catch(()=>null);
      if(current?.body===body){state.note=current;recordLocal(current.file);toast('Saved to '+(state.provider||'Google Drive')+'.');return true;}
      if(current&&current.file.version!==before.file.version){toast('The note changed in storage. Your draft is intact; reload the latest version before retrying.',true);return false;}
      toast(current?'The save did not complete. Your draft is intact; select Save note to retry.':'The save could not be confirmed. Your draft is intact; check the saved note before retrying.',true);return false;
    }
    toast(e.message,true);return false
  }finally{state.saving=false;controls()}
}
function startNoteDraft(parent=state.folder){
  if(!state.store||state.saving||state.loading||!allowDiscard())return;
  const folder=state.entries.get(parent);
  if(!folder||folder.capabilities?.canEdit===false){toast('Choose a writable folder.',true);return;}
  const kind=projectKind(state.entries,parent,state.store.root);
  // New notes exist only as a draft until Save. No placeholders in the real vault.
  const placeholder='Commonplace draft title';
  const body=kind?buildProjectTemplate(kind,placeholder).replace('# '+placeholder+'\n\n','').replace('title: "'+placeholder+'"','title: ""'):'';
  const file={id:'draft-'+crypto.randomUUID(),name:'Untitled note.md',parents:[parent],mimeType:'text/markdown',capabilities:{canEdit:true}};
  presentNote({file,body,draft:true,kind,pending:null},'edit');
  window.scrollTo({top:0,behavior:'auto'});$('draft-title').focus({preventScroll:true});
}
function createDialog(folder){
  if(!folder){startNoteDraft();return;}
  $('create-heading').textContent='New folder';$('create-template').hidden=true;
  $('create-name').value='';$('create-location').textContent='Location: '+(path(state.folder)||state.entries.get(state.store.root).name);
  $('create-dialog').showModal();$('create-name').focus();
}
$('new-note').onclick=()=>startNoteDraft();$('new-project').onclick=()=>startNoteDraft();$('new-folder').onclick=()=>createDialog(true);
$('create-form').onsubmit=async e=>{
  e.preventDefault();if(state.loading||state.saving)return;
  const name=$('create-name').value.trim();
  if(!name||name.startsWith('.')||/[\\/\u0000-\u001f]/.test(name)){toast('Enter a visible folder name without slashes or control characters.',true);return}
  const parent=state.folder;$('create-submit').disabled=true;busy(true);
  try{
    let file;
    try{file=await state.store.create(parent,name,true)}
    catch(error){
      if(!error.uncertain||!state.store.folder)throw error;
      const entries=await state.store.folder(parent).catch(()=>[]);
      const matches=entries.filter(item=>item.parents?.includes(parent)&&item.name===name&&item.mimeType===FOLDER);
      if(matches.length!==1)throw Error('Folder creation could not be confirmed. Refresh before retrying.');
      file=matches[0];
    }
    recordLocal(file);$('create-dialog').close();nav();busy(false);goFolder(file.id);toast('Folder created.');
  }catch(error){toast(error.message,true)}finally{$('create-submit').disabled=false;busy(false)}
};
function captureDirty(){
  return $('capture-dialog').open&&(captureFiles.length>0||['capture-title','capture-details','capture-tags','capture-date'].some(id=>$(id).value.trim()));
}
function captureClose(){
  if(state.saving||state.loading)return;
  if(captureDirty()&&!confirm('Discard this unsaved capture?'))return;
  $('capture-dialog').close();$('capture-form').reset();resetCaptureFiles();controls();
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
let captureFiles=[];
let capturePendingCreate=null;
function resetCaptureFiles(){captureFiles=[];capturePendingCreate=null;$('capture-file-list').replaceChildren();$('capture-file-error').hidden=true;}
function renderCaptureFiles(){
  const list=$('capture-file-list');list.replaceChildren();
  for(const item of captureFiles){
    const row=document.createElement('li'),desc=document.createElement('span'),remove=document.createElement('button');
    desc.textContent=item.name+' · '+formatSize(item.file.size)+(item.saved?' · uploaded':item.uncertain?' · check upload status':'');
    remove.type='button';remove.className='iconbtn';remove.textContent='×';remove.setAttribute('aria-label','Remove '+item.name);
    remove.onclick=()=>{if(state.saving)return;if(item.saved&&!confirm('Remove this link from the draft? The uploaded file will remain in Attachments.'))return;captureFiles=captureFiles.filter(f=>f!==item);renderCaptureFiles();controls()};row.append(desc,remove);list.append(row);
  }
}
function queueCaptureFiles(input){
  const rejected=[];
  for(const file of input.files||[]){
    if(!validName(file.name)||file.size>MAX_ATTACHMENT||file.size===0){rejected.push(file.name);continue}
    if(captureFiles.some(f=>f.file.name===file.name&&f.file.size===file.size&&f.file.lastModified===file.lastModified))continue;
    captureFiles.push({file,name:file.name,saved:null});
  }
  input.value='';$('capture-file-error').hidden=!rejected.length;
  $('capture-file-error').textContent=rejected.length?'Unsupported, empty or over 25 MB: '+rejected.join(', '):'';
  renderCaptureFiles();controls();
}
$('capture-files').onchange=e=>queueCaptureFiles(e.target);
$('capture-camera').onchange=e=>queueCaptureFiles(e.target);
async function captureAttachmentLinks(){
  if(!captureFiles.length)return [];
  const store=state.store;
  if(!store?.uploadAttachment)throw Error('Attachments are unavailable.');
  const listing=await store.attachments(),names=new Set(listing.files.map(f=>f.name.toLowerCase()));
  for(const item of captureFiles){
    if(item.saved)continue;
    if(item.uncertain)throw Error('Upload status for '+item.name+' is uncertain. Check Attachments before removing or selecting that file again.');
    let name=item.name,attempt=0;
    while(names.has(name.toLowerCase())){
      const pos=item.name.lastIndexOf('.');
      name=item.name.slice(0,Math.min(pos,145))+'-'+crypto.randomUUID().slice(0,8)+item.name.slice(pos);if(++attempt>5)throw Error('Could not choose a unique attachment filename.');
    }
    item.name=name;try{item.saved=await store.uploadAttachment(name,item.file)}catch(error){if(/could not be confirmed|uncertain|connection|reach/i.test(error.message)||error.uncertain)item.uncertain=true;throw error;}names.add(name.toLowerCase());savedAttachment(item.saved);
  }
  return captureFiles.map(f=>'!'+attachmentLink(f.saved.path));
}

function captureDialog(type){
  if(!state.store||state.loading||state.saving)return;
  captureDraftTime=new Date();$('capture-form').reset();if(typeof type==='string'&&Object.hasOwn(TYPES,type))$('capture-type').value=type;resetCaptureFiles();$('capture-options')?.removeAttribute('open');
  $('capture-error').hidden=true;captureTypeChanged();
  const canAttach=!!state.store?.uploadAttachment&&!state.demo;$('capture-files').disabled=!canAttach;$('capture-camera').disabled=!canAttach;
  $('capture-dialog').showModal();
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
  if(captureFiles.length&&!draft.details.trim())draft.details=draft.title.trim()||captureFiles[0].name.replace(/\.[^.]+$/,'');
  try{note=buildCapture(draft,captureDraftTime??new Date())}catch(error){err.textContent=error.message;err.hidden=false;return}
  state.saving=true;controls();const fields=[...$('capture-form').querySelectorAll('input,textarea,select,button')];fields.forEach(f=>f.disabled=true);
  $('capture-submit').textContent='Saving…';
  let file;
  try{
    const links=await captureAttachmentLinks();
    if(links.length)note.body=note.body.trimEnd()+'\n\n## Attachments\n\n'+links.join('\n\n')+'\n';
    if(capturePendingCreate){
      // An uncertain prior create may have succeeded. Verify exact name and body first.
      if(!state.store.folder)throw Error('Check the destination folder before retrying the capture.');
      const entries=await state.store.folder(capturePendingCreate.parent);
      file=await recoverPendingNote(state.store,capturePendingCreate.parent,capturePendingCreate,note,entries);
      if(!file)capturePendingCreate=null;
    }
    if(!file){
      capturePendingCreate={parent:folder.id,name:note.name,body:note.body};
      try{file=await state.store.create(folder.id,note.name,false,note.body)}
      catch(error){if(!error.uncertain)capturePendingCreate=null;throw error;}
    }
    recordLocal(file);$('capture-dialog').close();$('capture-form').reset();resetCaptureFiles();
    nav();toast(state.demo?'Capture saved in sample memory.':'Capture saved to '+folder.name+'.');
  }catch(error){
    err.textContent=error.message+' Your capture has not been cleared. If the connection failed, check the destination folder before retrying.';err.hidden=false;
  }finally{state.saving=false;fields.forEach(f=>f.disabled=false);if(state.demo){$('capture-files').disabled=true;$('capture-camera').disabled=true;}$('capture-submit').textContent='Save capture';renderCaptureFiles();controls()}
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

  const remaining=files.length-cursor;
  const message=[(running?'Checking ':'Checked ')+cursor+' of '+files.length+' candidate notes'];
  if(errors)message.push(errors+' could not be read');
  if(excluded)message.push(excluded+' restricted '+(excluded===1?'note excluded':'notes excluded'));
  if(remaining>0)message.push(running?'Results are partial while loading':'Results are partial; load more to include older records');
  $('today-status').textContent=message.join(' · ')+'.';
  $('studio-status').textContent=running?'Loading projects and notes…':remaining>0?'More notes are available in Today.':errors?errors+' notes could not be read.':'';renderCreative();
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
async function showToday(reuseIndex=false,view='today-view'){
  if(!state.store||state.loading||state.saving)return;
  if(!allowDiscard())return;
  const store=state.store,scan={files:null,cursor:0,records:[],errors:0,excluded:0,running:false};
  todayState=scan;
  state.note=null;source.value='';setView(view);
  $('today-date').textContent=new Date().toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric',year:'numeric'});
  $('today-status').textContent='Indexing the vault in the background. You can browse or capture now.';
  $('studio-date').textContent=new Date().toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});$('studio-status').textContent=$('today-status').textContent;$('today-content').replaceChildren();$('today-more').hidden=true;
  closeSidebar();$('main').focus({preventScroll:true});controls();
  ensureMedia();renderCreative();
  try{
    await ensureIndex(!reuseIndex);
    if(todayState!==scan||state.store!==store||sessionLost)return;
    scan.files=dailyCandidates(state.entries,store.root,state.demo,dateString());
    await scanToday();
  }catch(e){if(todayState===scan&&state.store===store){$('today-status').textContent='Could not finish loading the vault. Refresh to try again.';$('studio-status').textContent=$('today-status').textContent}}
}
$('studio-nav').onclick=()=>showToday(false,'studio-view');$('mobile-studio').onclick=$('studio-nav').onclick;
$('brand-home').onclick=e=>{if(state.store){e.preventDefault();showToday(false,'studio-view')}};
function showArchive(){
  if(!state.store||state.demo||state.loading||state.saving||!allowDiscard())return;
  state.note=null;source.value='';setView('media-archive-view');closeSidebar();archiveUI.start();
}
$('media-archive-nav').onclick=showArchive;$('mobile-media-archive').onclick=showArchive;
$('cabinet-nav').onclick=()=>showCabinet();$('mobile-cabinet').onclick=$('cabinet-nav').onclick;
$('global-search').onclick=()=>showCabinet(true);$('mobile-search').onclick=$('global-search').onclick;
$('journal-nav').onclick=showJournal;$('mobile-journal').onclick=showJournal;
$('studio-today-link').onclick=()=>showToday();$('studio-library-link').onclick=()=>showCabinet();$('studio-all-notes').onclick=()=>showCabinet(false,'note');
$('studio-projects-link').onclick=()=>{const root=namedRoot(['05 Projects','Projects']);if(root)openCollection(root.id);else showCabinet(false,'note')};
$('studio-upload').onclick=()=>attachmentUI.open();$('studio-capture').onclick=captureDialog;
$('cabinet-upload').onclick=()=>attachmentUI.open();
let photoSearchResults=null,photoSearchSerial=0,photoSearchTimer=null,photoSearchSimilar=false,photoSearchKey='',photoSearchPending=false;
const photoSearchCache=new Map();
function canSearchPhotos(){return !state.demo&&typeof state.store?.call==='function'&&(cabinetFilter==='all'||cabinetFilter==='photo');}
function updateSearchControls(){
  const enabled=canSearchPhotos(),showIndex=enabled&&cabinetFilter==='photo',hasStatus=!!$('photo-search-status').textContent||!!$('note-search-status').textContent;
  $('photo-search-controls').hidden=!(hasStatus||enabled&&(showIndex||photoSearchSimilar));
  $('photo-index-now').hidden=!showIndex;
  $('photo-search-clear').hidden=!photoSearchSimilar;
}
function resetPhotoSearch(){
  photoSearchSerial++;clearTimeout(photoSearchTimer);photoSearchTimer=null;photoSearchResults=null;photoSearchSimilar=false;photoSearchKey='';photoSearchPending=false;photoSearchCache.clear();
  $('photo-search-status').textContent='';cancelNoteFind(libraryNoteFind);$('note-search-status').textContent='';updateSearchControls();
}
function indexSummary(r){
  return r.configured===false?'Photo indexing is not configured.':(r.visualIndexed>r.indexed?r.visualIndexed+' visual matches indexed · ':'')+r.indexed+' of '+r.total+' photos fully indexed'+(r.pending?' · '+r.pending+' pending':'')+(r.skipped?' · '+r.skipped+' unsupported or too large':'')+(r.partial?' · Partial library listing':'')+(r.lastError?' · '+r.lastError:'');
}
async function getPhotoStatus(force=false){
  if(!canSearchPhotos())return;
  const store=state.store,serial=photoSearchSerial;
  $('photo-index-now').disabled=true;
  if(force){$('photo-search-status').textContent='Indexing photos…';updateSearchControls();}
  try{const r=await store.call(force?'photo-ai-now':'photo-ai-status',{});if(serial===photoSearchSerial&&store===state.store&&!photoSearchPending){
    if(force)photoSearchCache.clear();
    if(force&&$('cabinet-search').value.trim()){startUnifiedSearch(true);return;}
    $('photo-search-status').textContent=indexSummary(r);updateSearchControls();
  }}
  catch(e){if(serial===photoSearchSerial&&!photoSearchPending){$('photo-search-status').textContent=e.message;updateSearchControls();}}
  finally{$('photo-index-now').disabled=false;}
}
function applyPhotoMatches(result,photo){
  photoSearchResults=result.results||[];photoSearchPending=false;cabinetLimit=18;
  $('photo-search-status').textContent=(photo?'Similar photographs':result.visual?'Photo contents included':'Photo text included')+' · '+indexSummary(result);
  renderCreative();
}
async function searchPhotoContents(photo=null){
  clearTimeout(photoSearchTimer);photoSearchTimer=null;
  const store=state.store,query=$('cabinet-search').value.trim();
  if(!canSearchPhotos()||(!query&&!photo))return;
  const serial=++photoSearchSerial,key=query.toLowerCase();
  photoSearchKey=key;photoSearchPending=true;
  const cached=!photo&&photoSearchCache.get(key);
  if(cached&&Date.now()-cached.at<45000){applyPhotoMatches(cached.data,false);return;}
  $('photo-search-status').textContent=photo?'Finding similar photographs…':'Searching photo contents…';updateSearchControls();
  try{
    const r=await store.call('photo-ai-search',photo?{photo:{id:photo.id,version:String(photo.version)}}:{query});
    if(serial!==photoSearchSerial||store!==state.store)return;
    if(!photo){photoSearchCache.set(key,{at:Date.now(),data:r});if(photoSearchCache.size>12)photoSearchCache.delete(photoSearchCache.keys().next().value);}
    applyPhotoMatches(r,!!photo);
  }catch(e){if(serial===photoSearchSerial){photoSearchResults=null;photoSearchPending=false;$('photo-search-status').textContent=photo?e.message:'Photo contents unavailable; filename and note matches are still shown.';renderCreative();}}
}
// Query the owner-approved keyed-word index first, then scan only missing
// versions on demand using the existing authenticated MEGA read path. No
// note bodies or plaintext word lists are persisted or submitted to an AI.
const newNoteFind=()=>({serial:0,query:'',results:[],timer:null,busy:false});
const libraryNoteFind=newNoteFind(),sidebarNoteFind=newNoteFind();
let lastNoteListing=0;
function cancelNoteFind(work){work.serial++;clearTimeout(work.timer);work.timer=null;work.query='';work.results=[];work.busy=false;}
function scheduleNoteFind(where,raw,immediate=false){
  const work=where==='sidebar'?sidebarNoteFind:libraryNoteFind,query=raw.trim().toLowerCase();
  cancelNoteFind(work);
  const store=state.store,allowed=!!store&&typeof store.call==='function'&&!state.demo&&(where==='sidebar'||['all','note'].includes(cabinetFilter));
  const draw=()=>{if(where==='sidebar')nav();else renderCreative();};
  if(!allowed||!query){if(where==='library')$('note-search-status').textContent='';draw();return;}
  work.query=query;work.busy=true;const serial=work.serial;
  const current=()=>work.serial===serial&&store===state.store&&!sessionLost&&(where==='sidebar'?$('search').value.trim().toLowerCase()===query:!$('cabinet-view').hidden&&$('cabinet-search').value.trim().toLowerCase()===query);
  const status=message=>{if(where==='library')$('note-search-status').textContent=message;draw();};
  status('Searching note contents…');
  const search=async()=>{
    let checked=0,failed=0;
    try{
      // Refresh once per 30 seconds to pick up newly imported Bee records;
      // never block the app's initial page load.
      if(Date.now()-lastNoteListing>30000){await ensureIndex(true);lastNoteListing=Date.now()}else await ensureIndex();
      if(!current())return;
      const files=searchableNotes().sort((a,b)=>Number(path(b.id).startsWith('11 Imports / Bee /'))-Number(path(a.id).startsWith('11 Imports / Bee /'))||String(b.modifiedTime||'').localeCompare(String(a.modifiedTime||'')));
      let remaining=files,indexed=0;
      try{
        const result=await store.call('note-search',{query});
        if(!current())return;
        const coverage=new Map((result.coverage||[]).map(x=>[x.id,String(x.version)]));
        const versions=new Map(files.map(x=>[x.id,String(x.version)]));
        work.results=(result.results||[]).filter(r=>versions.get(r.id)===String(r.version));
        remaining=files.filter(f=>coverage.get(f.id)!==String(f.version));
        indexed=files.length-remaining.length;checked=indexed;
        status(indexed+' indexed notes searched'+(remaining.length?' · Checking '+remaining.length+' new or changed notes…':''));
      }catch{/* Retain the verified on-demand search if the index is unavailable. */}
      for(let i=0;i<remaining.length;i+=12){
        if(!current())return;
        const result=await store.call('note-find',{query,ids:remaining.slice(i,i+12).map(f=>f.id)});
        if(!current())return;
        work.results.push(...(result.results||[]));checked+=result.checked||remaining.slice(i,i+12).length;failed+=result.failed||0;
        status('Searched '+checked+' of '+files.length+' notes'+(failed?' · '+failed+' unavailable':'')+'…');
      }
      work.busy=false;status('Searched '+checked+' note bodies'+(indexed?' · '+indexed+' from cloud index':'')+(failed?' · '+failed+' unavailable':'')+'.');
    }catch{if(current()){work.busy=false;status('Some note contents could not be searched. Try again or refresh the vault.');}}
  };
  if(immediate)search();else work.timer=setTimeout(search,650);
}
function startUnifiedSearch(immediate=false){
  const query=$('cabinet-search').value.trim();rememberCurrentView();
  const key=query.toLowerCase();
  // File/title matches appear immediately, without waiting for AI, and filters
  // continue to work. Invalidate an older query before debouncing the new one.
  photoSearchSerial++;clearTimeout(photoSearchTimer);photoSearchTimer=null;photoSearchResults=null;photoSearchSimilar=false;photoSearchKey=key;photoSearchPending=false;cabinetLimit=18;
  const search=canSearchPhotos()&&query.length>0;
  $('photo-search-status').textContent=search?'Searching photo contents…':'';
  scheduleNoteFind('library',query,immediate);
  renderCreative();
  if(search){
    if(immediate)searchPhotoContents();else photoSearchTimer=setTimeout(()=>searchPhotoContents(),850);
  }else if(canSearchPhotos()&&cabinetFilter==='photo')getPhotoStatus();
}
function similarPhotos(photo){
  attachmentUI.close(true);if(!showCabinet(false,'photo'))return;
  photoSearchSimilar=true;photoSearchResults=[];searchPhotoContents(photo);renderCreative();
}
$('photo-index-now').onclick=()=>getPhotoStatus(true);
$('photo-search-clear').onclick=()=>{$('cabinet-search').value='';startUnifiedSearch(true);};
$('cabinet-search').oninput=()=>startUnifiedSearch();
$('cabinet-search').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();if(!(photoSearchPending&&photoSearchKey===$('cabinet-search').value.trim().toLowerCase()))startUnifiedSearch(true)}};
$('cabinet-sort').onchange=()=>{cabinetLimit=18;renderCreative();rememberCurrentView()};
$('cabinet-more').onclick=()=>{cabinetLimit+=18;renderCreative()};
function setCabinetLayout(layout){
  cabinetLayout=layout;$('cabinet-grid-view').setAttribute('aria-pressed',String(layout==='gallery'));$('cabinet-list-view').setAttribute('aria-pressed',String(layout==='list'));$('cabinet-size').disabled=layout==='list';renderCreative();rememberCurrentView();
}
$('cabinet-grid-view').onclick=()=>setCabinetLayout('gallery');
$('cabinet-list-view').onclick=()=>setCabinetLayout('list');
$('cabinet-size').oninput=()=>{cabinetSize=$('cabinet-size').value;renderCreative();rememberCurrentView()};
$('journal-more').onclick=()=>{journalLimit+=12;renderCreative()};
for(const b of $('cabinet-filters').querySelectorAll('button'))b.onclick=()=>{cabinetFilter=b.dataset.filter;markFilter();startUnifiedSearch(true)};
$('journal-new').onclick=()=>{const root=journalRoot();if(root)startNoteDraft(root.id)};
$('editor-new').onclick=()=>startNoteDraft(state.note?.file.parents?.[0]||state.folder);
$('mobile-settings').onclick=connectionDialog;$('mobile-refresh').onclick=refresh;
$('today-nav').onclick=()=>showToday();$('mobile-today').onclick=$('today-nav').onclick;$('today-welcome').onclick=()=>showToday();
$('today-more').onclick=scanToday;
$('today-capture').onclick=captureDialog;

document.querySelectorAll('.close-dialog').forEach(b=>b.onclick=()=>b.closest('dialog').id==='capture-dialog'?captureClose():b.closest('dialog').close());
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'&&state.note){e.preventDefault();$('save').click()}});
controls();
restoreSession();
if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('./sw.js').catch(()=>{/* App remains usable without install support. */});
