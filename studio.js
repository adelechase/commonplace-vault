// Presentation: content from the authenticated vault, never sample artwork or external URLs.
import {previewKind,fileType} from './attachments.js';
import {relativeDate,noteProperties} from './today.js';
import {makePhotoCaption} from './photo-metadata.js';
export const $=id=>document.getElementById(id);
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e};
const button=(cls,fn)=>{const b=el('button',cls);b.type='button';b.onclick=fn;return b};
const empty=(container,text)=>container.append(el('p','creative-empty',text));
const cleanTitle=f=>f.name.replace(/\.md$/i,'');
const dayLabel=value=>{if(!value)return 'Date unavailable';const d=new Date(value);return Number.isNaN(d.valueOf())?'Date unavailable':d.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})};
const newer=(a,b)=>(b.modifiedTime||'').localeCompare(a.modifiedTime||'')||a.name.localeCompare(b.name);
// Avoid multiple near-limit original downloads as background thumbnails.
// The surrounding clickable row still opens the original on demand.
export const autoPhotoPreview=f=>!Number.isFinite(Number(f.size))||Number(f.size)<=8*1024*1024;
const cover=(f,url)=>{if(!autoPhotoPreview(f))return el('span','media-fallback','Open full-size photograph');const img=el('img','creative-cover');img.alt='Photograph';img.loading='lazy';img.decoding='async';img.src=url(f.id);img.addEventListener('error',()=>{img.replaceWith(el('span','media-fallback','Preview unavailable'))},{once:true});return img};
function line(title,detail,fn,cls=''){
  const b=button('creative-line '+cls,fn),content=el('span','line-copy');content.append(el('strong','',title));if(detail)content.append(el('small','',detail));b.append(content);return b;
}
export function mediaCategory(f){
  const kind=previewKind(f.name),type=fileType(f.name);
  if(kind==='image'||type?.startsWith('image/'))return 'photo';
  if(kind==='pdf')return 'pdf';if(kind==='video'||kind==='audio')return kind;
  if(type==='application/epub+zip')return 'ebook';return 'file';
}
// Render a brief plain-text excerpt, not HTML; frontmatter, hidden comments and code are omitted.
// Do not show previews of restricted notes or notes with ambiguous privacy metadata.
export function noteExcerpt(body,title=''){
  let text=String(body??'').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  if(/^---[ \t]*\n/.test(text)){
    const front=text.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
    if(!front)return {text:'',cover:''};
    const props=noteProperties(text);
    if(!props||(/^(?:\s*)privacy\s*:/im.test(front[1])&&!props.privacy)||String(props.privacy||'').toLowerCase()==='restricted')return {text:'',cover:''};
    text=text.slice(front[0].length);
  }
  text=text.replace(/%%[\s\S]*?%%|%%[\s\S]*$/g,'').replace(/<!--[^]*?-->|<!--[^]*$/g,'').replace(/^`{3,}[^]*?^`{3,}[^\n]*|^~{3,}[^]*?^~{3,}[^\n]*/gm,'');
  const localCover=text.match(/!\[\[((?:10 Attachments\/)[^\]#|]+\.(?:jpe?g|png|gif|webp|avif))(?:\|[^\]]*)?\]\]/i)?.[1]||'';
  const lines=text.replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g,'').split('\n').map(x=>x.trim()).filter(x=>x&&!/^#{1,6}\s|^[-*=_]{3,}$|^\||^<|^\[!/.test(x));
  const result=lines.join(' ').replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,(_,name,alias)=>alias||name).replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/<[^>]*>/g,'').replace(/[*_`~]/g,'').replace(/\s+/g,' ').trim();
  return {text:result===title?'':result.length>280?result.slice(0,277).replace(/\s+\S*$/,'')+'…':result,cover:localCover};
}
function exactPicture(media,location){
  if(!location)return null;const matches=media.filter(f=>f.path?.toLowerCase()===location.toLowerCase()&&previewKind(f.name)==='image');return matches.length===1?matches[0]:null;
}
function addExcerpt(node,id,preview,media,url,{allowPhoto=false}={}){
  if(!preview)return;
  preview(id,node,result=>{
    if(result.text)node.append(el('span','note-excerpt',result.text));
    if(allowPhoto){const pic=exactPicture(media,result.cover);if(pic){const mat=el('span','excerpt-photo');mat.append(cover(pic,url));node.append(mat,makePhotoCaption(pic,url(pic.id),'excerpt-caption'))}}
  });
}
export function renderStudioWeek(container,today){
  if(!container || !/^\d{4}-\d{2}-\d{2}$/.test(today||'') || container.dataset.today===today)return;
  const date=new Date(today+'T12:00:00Z');if(Number.isNaN(+date))return;
  const monday=new Date(date);monday.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);
  container.dataset.today=today;container.replaceChildren();
  for(let i=0;i<7;i++){const d=new Date(monday);d.setUTCDate(monday.getUTCDate()+i);const iso=d.toISOString().slice(0,10);
    const cell=el('span','week-day');cell.append(el('span','week-name',d.toLocaleDateString(undefined,{weekday:'short',timeZone:'UTC'})),el('span','week-number',String(d.getUTCDate())));
    if(iso===today){cell.setAttribute('aria-current','date');cell.classList.add('week-current')}
    cell.setAttribute('aria-label',d.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric',timeZone:'UTC'}));container.append(cell);
  }
}
export function renderStudio({data,media,mediaLoaded,loading,indexReady,collections,onNote,onFolder,onMedia,url,today,onUpload,onCapture,preview}){
  renderStudioWeek($('studio-week'),today);
  const projects=$('studio-projects'),index=$('studio-project-index'),recent=$('studio-recent'),photos=$('studio-media'),tasks=$('studio-tasks'),deadlines=$('studio-deadlines');
  const active=(data?.activeProjects||[]).slice().sort((a,b)=>String(b.modifiedTime||'').localeCompare(String(a.modifiedTime||''))||a.title.localeCompare(b.title));
  const visuals=media.filter(f=>previewKind(f.name)==='image').slice().sort(newer).slice(0,5);
  const key=JSON.stringify([active.map(r=>[r.id,r.title,r.targetDate,r.cover,r.modifiedTime]),visuals.map(f=>[f.id,f.modifiedTime]),media.map(f=>[f.id,f.path,f.modifiedTime]),collections.map(f=>[f.id,f.name]),data?.recent?.map(r=>[r.id,r.title,r.modifiedTime]),loading,indexReady,mediaLoaded]);
  if(projects.dataset.key!==key){
    projects.dataset.key=key;index.replaceChildren();
    const chosen=active.find(r=>r.id===projects.dataset.selected)||active[0];
    $('studio-feature-heading').textContent=chosen?'Current project':visuals.length?'Latest photograph':data?.recent?.length?'Recent note':'Studio notes';
    function draw(r){
      projects.replaceChildren();projects.dataset.selected=r?.id||'';
      for(const b of index.querySelectorAll('[data-project]'))b.setAttribute('aria-pressed',String(b.dataset.project===r?.id));
      if(r){
        const main=button('project-feature',()=>onNote(r.id));const picture=exactPicture(media,r.cover);
        if(picture){main.classList.add('has-image');const frame=el('span','project-image');frame.append(cover(picture,url),makePhotoCaption(picture,url(picture.id),'feature-photo-caption'));main.append(frame)}
        const copy=el('span','feature-copy');copy.append(el('span','feature-label','In progress'),el('strong','feature-title',r.title));
        if(r.targetDate)copy.append(el('span','feature-meta','Target '+relativeDate(r.targetDate,today)));
        const excerpt=el('span','feature-excerpt');copy.append(excerpt);addExcerpt(excerpt,r.id,preview,media,url,{allowPhoto:!picture});copy.append(el('span','feature-open','Open project'));main.append(copy);projects.append(main);
      }else if(visuals.length){
        const f=visuals[0],main=button('project-feature has-image',()=>onMedia(f)),frame=el('span','project-image');frame.append(cover(f,url),makePhotoCaption(f,url(f.id),'feature-photo-caption'));const copy=el('span','feature-copy');copy.append(el('span','feature-label','Latest photograph'),el('span','feature-open','Open photograph'));main.append(frame,copy);projects.append(main);
      }else if(data?.recent?.length){
        const r=data.recent[0],main=button('project-feature',()=>onNote(r.id)),copy=el('span','feature-copy');copy.append(el('span','feature-label','Recent note'),el('strong','feature-title',r.title));const excerpt=el('span','feature-excerpt');copy.append(excerpt);addExcerpt(excerpt,r.id,preview,media,url,{allowPhoto:true});copy.append(el('span','feature-open','Open note'));main.append(copy);projects.append(main);
      }else{
        const block=el('div','studio-empty');block.append(el('h2','','Start with what you have'),el('p','creative-empty',loading?'Loading your projects…':'Add a photograph, or open a folder to begin.'));const b=button('primary attachment-button',onUpload);b.setAttribute('aria-label','Add media');b.title='Add media';b.innerHTML='<svg class="nav-icon control-sticker sticker-paperclip" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><path d="M17.4 2 24.5 2.4 29.5 7.6 29.2 14.7 15.7 28.5 8.6 30 2.1 24.8 2 17.4 16.4 3.4Z" fill="#f6e2bd"/><g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M11 16.2 20.1 7.1c3.1-3 7.4 1.2 4.4 4.3L12.1 24.2c-4.3 4-9.9-1.8-5.8-6.2L19 5.4M10.7 21.7c1.2 1.2 2.4.8 3.7-.5l7.6-7.8" stroke="#344b3f" stroke-width="5.3"/><path d="M11 16.2 20.1 7.1c3.1-3 7.4 1.2 4.4 4.3L12.1 24.2c-4.3 4-9.9-1.8-5.8-6.2L19 5.4M10.7 21.7c1.2 1.2 2.4.8 3.7-.5l7.6-7.8" stroke="#a9c8d7" stroke-width="2.9"/></g></svg>';block.append(b);projects.append(block);
      }
    }
    for(const [i,r] of active.slice(0,12).entries()){
      const b=button('project-index-row',()=>{draw(r);if(matchMedia('(max-width:740px)').matches)projects.scrollIntoView({block:'start'})});b.dataset.project=r.id;b.append(el('span','index-number',String(i+1).padStart(2,'0')),el('span','index-title',r.title));index.append(b);
    }
    if(!active.length)empty(index,loading?'Loading projects…':'No active projects.');
    if(collections.length){const dirs=el('div','index-folders');for(const f of collections.filter(f=>!active.length||!/^\d*\s*Projects$/i.test(f.name))){const b=button('folder-index-row',()=>onFolder(f.id));b.innerHTML='<svg class="folder-sticker" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><path d="M3 11V7q0-2 2-2h8l3 4h11q2 0 2 2v14q0 2-2 2H5q-2 0-2-2Z" fill="#c6b4e3" stroke="#f6e2bd" stroke-width="1.5" stroke-linejoin="round"/><path d="M3 13h26v12q0 2-2 2H5q-2 0-2-2Z" fill="#a9c8d7" stroke="#344b3f" stroke-width="1.2" stroke-linejoin="round"/><rect x="11" y="17" width="10" height="5" rx="1.4" fill="#f9de74"/><path d="M13 19.5h6" stroke="#344b3f" stroke-width="1.1" stroke-linecap="round"/></svg>';b.append(el('span','',f.name.replace(/^\d{2}\s+/,'')));dirs.append(b)}index.append(dirs)}
    draw(chosen);
  }
  const photoKey=JSON.stringify([visuals.map(f=>[f.id,f.name,f.modifiedTime]),mediaLoaded]);
  if(photos.dataset.key!==photoKey){photos.dataset.key=photoKey;photos.replaceChildren();
    if(visuals.length){for(const f of visuals){const b=button('studio-photo',()=>onMedia(f));b.append(cover(f,url),makePhotoCaption(f,url(f.id),'photo-caption'));photos.append(b)}}
    else empty(photos,mediaLoaded?'No photographs saved yet.':'Loading photographs…');
  }
  for(const node of [recent,tasks,deadlines])node.replaceChildren();
  const captures=data?.recent||[];
  if(captures.length)for(const r of captures.slice(0,4))recent.append(line(r.title,r.type==='memory'?'Memory':'Idea',()=>onNote(r.id)));
  else{empty(recent,loading?'Loading notes…':'No recent captures.');const b=button('text-action',onCapture);b.textContent='New capture';recent.append(b)}
  if(data?.tasks.length){for(const r of data.tasks.slice(0,4))tasks.append(line(r.title,r.due?'Due '+relativeDate(r.due,today):'',()=>onNote(r.id)))}
  else empty(tasks,loading?'Loading tasks…':'No open tasks in scanned notes.');
  $('studio-upcoming').hidden=!data?.dueEntries.length;
  if(data?.dueEntries.length)for(const r of data.dueEntries.slice(0,3)){
    const b=button('deadline-line',()=>onNote(r.id));b.append(el('span','deadline-stamp',relativeDate(r.deadline,today)),el('span','',r.title));if(r.deadline<today)b.classList.add('overdue');deadlines.append(b);
  }
}
export function renderCabinet({notes,media,filter,query,sort,limit,ready,mediaLoaded,partial,onNote,onMedia,url,path,layout,size,preview}){
  const container=$('cabinet-grid');
  const items=[...notes.map(f=>({...f,category:'note',displayName:cleanTitle(f),path:path(f.id)})),...media.map(f=>({...f,category:mediaCategory(f),displayName:f.name}))];
  const q=query.trim().toLowerCase();
  const results=items.filter(f=>(filter==='all'||f.category===filter)&&(!q||(f.displayName+' '+(f.path||'')).toLowerCase().includes(q)));
  results.sort(sort==='name'?(a,b)=>a.displayName.localeCompare(b.displayName):newer);
  const labels={photo:'Photo',note:'Note',pdf:'PDF',video:'Video',audio:'Audio',ebook:'EPUB',file:'File'};
  const shown=results.slice(0,limit),key=JSON.stringify([layout,shown.map(f=>[f.id,f.modifiedTime,f.version,f.displayName,f.category]),q,ready,mediaLoaded]);
  container.dataset.size=size;container.classList.toggle('archive-list-mode',layout==='list');
  if(container.dataset.key!==key){container.dataset.key=key;container.replaceChildren();
    const photoItems=layout==='gallery'?shown.filter(f=>f.category==='photo'&&previewKind(f.name)==='image'):[];
    const rest=layout==='gallery'?shown.filter(f=>!photoItems.includes(f)):shown;
    if(photoItems.length){
      const grid=el('div','contact-grid');
      for(const f of photoItems){const b=button('cabinet-item contact-item',()=>onMedia(f));b.append(cover(f,url),makePhotoCaption(f,url(f.id),'contact-caption'));grid.append(b)}
      container.append(grid);
    }
    if(rest.length){
      const list=el('div','archive-file-list');
      for(const f of rest){
        const b=button('cabinet-item archive-file',()=>f.category==='note'?onNote(f.id):onMedia(f));
        if(f.category==='photo'&&previewKind(f.name)==='image')b.append(cover(f,url));else b.append(el('span','file-type',labels[f.category]||'File'));
        const copy=el('span','archive-file-copy');
        if(f.category==='photo'){copy.append(makePhotoCaption(f,url(f.id),'archive-photo-caption'));b.append(copy);}
        else{copy.append(el('strong','',f.displayName));const folder=(f.path||'').replace(/(?:\/|\s\/\s)[^/]*$/,'').trim();
          if(folder&&folder!==f.displayName&&folder!==f.name)copy.append(el('small','file-location',folder));
          b.append(copy,el('time','archive-file-date',dayLabel(f.modifiedTime)));}
        list.append(b);
      }
      container.append(list);
    }
    if(!results.length)empty(container,(!ready||!mediaLoaded)?'Loading files…':q?'No matching files.':'No files in this view.');
  }
  $('cabinet-status').textContent=results.length+' '+(results.length===1?'item':'items')+(!ready||!mediaLoaded?' · Loading more…':'')+(partial?' · Partial attachment list':'');
  $('cabinet-more').hidden=results.length<=limit;
}
export function renderJournal(container,files,onOpen,activeId,ready,options={}){
  const timeline=container.id==='journal-entries',rows=files.slice().sort(newer),shown=timeline?rows.slice(0,options.limit||12):rows;
  const key=JSON.stringify([shown.map(f=>[f.id,f.name,f.modifiedTime,f.version]),activeId,ready,options.media?.map(f=>[f.id,f.modifiedTime])]);
  if(timeline){$('journal-more').hidden=rows.length<=shown.length;if(container.dataset.key===key)return;container.dataset.key=key}
  container.replaceChildren();
  if(!rows.length){empty(container,ready?'No entries yet.':'Loading entries…');return}
  let previous='';
  for(const f of shown){
    const date=dayLabel(f.modifiedTime);
    if(timeline){
      const article=el('article','notebook-entry'),stamp=el('time','notebook-date',date===previous?'':date);stamp.setAttribute('aria-label','Modified '+date);article.append(stamp);
      const b=button('notebook-note',()=>onOpen(f.id));b.append(el('strong','notebook-title',cleanTitle(f)));
      const excerpt=el('span','notebook-excerpt');b.append(excerpt);article.append(b);container.append(article);
      addExcerpt(excerpt,f.id,options.preview,options.media||[],options.url,{allowPhoto:true});previous=date;
    }else{
      if(date!==previous){container.append(el('p','journal-date',date));previous=date}
      const b=line(cleanTitle(f),'',()=>onOpen(f.id),'journal-entry');if(f.id===activeId)b.classList.add('selected');container.append(b);
    }
  }
}
