// Presentation only: vault files and summaries are passed in by app.js.
// No permanent cache, sample artwork, external requests, or HTML injection.
import {previewKind,fileType} from './attachments.js';
import {relativeDate} from './today.js';
export const $=id=>document.getElementById(id);
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e};
const button=(cls,fn)=>{const b=el('button',cls);b.type='button';b.onclick=fn;return b};
const empty=(container,text)=>container.append(el('p','creative-empty',text));
const cleanTitle=f=>f.name.replace(/\.md$/i,'');
const dayLabel=value=>{if(!value)return 'Date not available';const d=new Date(value);return Number.isNaN(d.valueOf())?'Date not available':d.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})};
const newer=(a,b)=>(b.modifiedTime||'').localeCompare(a.modifiedTime||'')||a.name.localeCompare(b.name);
const cover=(f,url)=>{const img=el('img','creative-cover');img.alt=f.name;img.loading='lazy';img.decoding='async';img.src=url(f.id);img.addEventListener('error',()=>{img.replaceWith(el('span','media-fallback','Photo · preview unavailable'))},{once:true});return img};
function line(title,detail,fn,icon){
  const b=button('creative-line',fn);if(icon)b.append(el('span','line-icon',icon));const content=el('span','line-copy');content.append(el('strong','',title));if(detail)content.append(el('small','',detail));b.append(content,el('span','line-arrow','›'));return b;
}
export function mediaCategory(f){
  const kind=previewKind(f.name),type=fileType(f.name);
  if(kind==='image'||type?.startsWith('image/'))return 'photo';
  if(kind==='pdf')return 'pdf';if(kind==='video'||kind==='audio')return kind;
  if(type==='application/epub+zip')return 'ebook';return 'file';
}
export function renderStudio({data,media,mediaLoaded,loading,indexReady,collections,onNote,onFolder,onMedia,url,today,onUpload,onCapture}){
  const projects=$('studio-projects'),recent=$('studio-recent'),photos=$('studio-media'),tasks=$('studio-tasks'),deadlines=$('studio-deadlines');
  for(const node of [recent,tasks,deadlines])node.replaceChildren();
  const active=data?.activeProjects||[];
  const coverKey=active.map(r=>[r.id,r.title,r.targetDate,r.cover,...media.filter(f=>r.cover&&f.path===r.cover).map(f=>f.id+':'+f.modifiedTime)]);
  const projectKey=JSON.stringify([coverKey,collections.map(f=>[f.id,f.name]),indexReady]);
  if(projects.dataset.key!==projectKey){projects.dataset.key=projectKey;projects.replaceChildren();
  for(const r of active.slice(0,4)){
    const b=button('project-paper',()=>onNote(r.id));const linked=r.cover&&media.filter(f=>f.path.toLowerCase()===r.cover.toLowerCase()&&previewKind(f.name)==='image');if(linked?.length===1){b.classList.add('project-with-cover');b.append(cover(linked[0],url))}b.append(el('span','project-type','Active project'),el('strong','project-title',r.title),el('span','project-hint',r.targetDate?'Target '+relativeDate(r.targetDate,today):'Open project ↗'));projects.append(b);
  }
  const target=active.some(r=>r.cover&&media.some(f=>f.path.toLowerCase()===r.cover.toLowerCase()))?3:2;
  if(active.length<target){
    for(const f of collections.filter(f=>!active.some(r=>r.title===f.name.replace(/^\d{2}\s+/,''))).slice(0,Math.max(0,target-active.length))){const b=button('project-paper folder-paper',()=>onFolder(f.id));b.append(el('span','project-type','Vault collection'),el('strong','project-title',f.name.replace(/^\d{2}\s+/,'')),el('span','project-hint','Browse folder ↗'));projects.append(b)}
    if(!collections.length&&!active.length)empty(projects,indexReady?'Your active projects and collections will appear here.':'Finding your collections…');
  }
  }
  const visuals=media.filter(f=>previewKind(f.name)==='image').slice().sort(newer).slice(0,3);
  const photoKey=JSON.stringify([visuals.map(f=>[f.id,f.name,f.modifiedTime]),mediaLoaded]);
  if(photos.dataset.key!==photoKey){photos.dataset.key=photoKey;photos.replaceChildren();
  if(visuals.length){
    for(const f of visuals){const b=button('studio-photo',()=>onMedia(f));b.append(cover(f,url),el('span','photo-caption',f.name));photos.append(b)}

  }else if(!mediaLoaded)empty(photos,'Loading the things you have saved…');
  else{const b=button('studio-add-photo studio-add-empty',onUpload);b.append(el('span','add-photo-symbol','＋'),el('strong','','Collect a photo or file'),el('span','muted','Start with something you want to keep.'));photos.append(b)}
  }
  const captures=data?.recent||[];
  if(captures.length)for(const r of captures.slice(0,4))recent.append(line(r.title,r.type==='memory'?'Memory':'Idea',()=>onNote(r.id),'✎'));
  else{empty(recent,loading?'Looking for recent captures…':'No recent captures yet.');const b=button('text-action creative-inline',onCapture);b.textContent='＋ Capture an idea or memory';recent.append(b)}
  if(data?.tasks.length){for(const r of data.tasks.slice(0,5))tasks.append(line(r.title,r.due?'Due '+relativeDate(r.due,today):'',()=>onNote(r.id),'□'))}
  else empty(tasks,loading?'Checking your tasks…':'No open tasks in the checked notes.');
  if(data?.dueEntries.length){for(const r of data.dueEntries.slice(0,4)){
    const date=new Date(r.deadline+'T12:00:00');const b=button('deadline-line',()=>onNote(r.id));
    const day=el('span','deadline-day',String(date.getDate()));const copy=el('span','line-copy');copy.append(el('strong','',r.title),el('small','',(r.deadline<today?'Overdue · ':'')+date.toLocaleDateString(undefined,{month:'short'})+' · '+r.type));b.append(day,copy);deadlines.append(b);
  }}else empty(deadlines,loading?'Checking dates…':'No upcoming deadlines in the checked notes.');
}
export function renderCabinet({notes,media,filter,query,sort,limit,ready,mediaLoaded,partial,onNote,onMedia,url,path}){
  const container=$('cabinet-grid');
  const items=[...notes.map(f=>({...f,category:'note',displayName:cleanTitle(f),path:path(f.id)})),...media.map(f=>({...f,category:mediaCategory(f),displayName:f.name}))];
  const q=query.trim().toLowerCase();
  const results=items.filter(f=>(filter==='all'||f.category===filter)&&(!q||(f.displayName+' '+(f.path||'')).toLowerCase().includes(q)));
  results.sort(sort==='name'?(a,b)=>a.displayName.localeCompare(b.displayName):newer);
  const labels={photo:'Photo',note:'Note',pdf:'PDF',video:'Video',audio:'Audio',ebook:'EPUB',file:'File'};
  const shown=results.slice(0,limit),key=JSON.stringify([shown.map(f=>[f.id,f.modifiedTime,f.displayName,f.category]),q,ready,mediaLoaded]);
  if(container.dataset.key!==key){container.dataset.key=key;container.replaceChildren();
  for(const f of shown){
    const b=button('cabinet-item',()=>f.category==='note'?onNote(f.id):onMedia(f));
    if(f.category==='photo'&&previewKind(f.name)==='image')b.append(cover(f,url));
    else{const paper=el('span','cabinet-paper cabinet-'+f.category);paper.append(el('span','paper-type',labels[f.category]||'File'),el('strong','paper-title',f.displayName),el('span','paper-footer',f.category==='note'?'Markdown ↗':'Open file ↗'));b.append(paper)}
    const caption=el('span','cabinet-caption');caption.append(el('span','',f.displayName),el('small','',labels[f.category]||'File'));b.append(caption);container.append(b);
  }
  if(!results.length)empty(container,(!ready||!mediaLoaded)?'Loading your collection…':q?'No matching saved items.':'Nothing in this view yet.');
  }
  $('cabinet-status').textContent=results.length+' '+(results.length===1?'item':'items')+(!ready||!mediaLoaded?' · Loading more…':'')+(partial?' · Attachment listing is partial.':'');
  $('cabinet-more').hidden=results.length<=limit;
}
export function renderJournal(container,files,onOpen,activeId,ready){
  container.replaceChildren();const rows=files.slice().sort(newer);
  if(!rows.length){empty(container,ready?'No entries yet. Create a note to begin.':'Loading entries…');return}
  let previous='';
  for(const f of rows){
    const date=dayLabel(f.modifiedTime);
    if(date!==previous){container.append(el('p','journal-date',date==='Date not available'?date:'Modified '+date));previous=date}
    const b=line(cleanTitle(f),'Markdown note',()=>onOpen(f.id),'✎');b.classList.add('journal-entry');if(f.id===activeId)b.classList.add('selected');container.append(b);
  }
}
