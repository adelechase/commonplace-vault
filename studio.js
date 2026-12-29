// Presentation: content from the authenticated vault, never sample artwork or external URLs.
import {previewKind,fileType} from './attachments.js';
import {relativeDate,noteProperties,renderToday,renderMarginThreads} from './today.js?v=30';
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
export function logPhoto(f,url){
  const frame=el('span','log-photo-frame');frame.append(cover(f,url),makePhotoCaption(f,url(f.id),'photo-caption'));return frame;
}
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
function addExcerpt(node,id,preview,media,url,{allowPhoto=false,threadContainer=null,onLink=null}={}){
  if(!preview)return;
  preview(id,node,result=>{
    if(result.text)node.append(el('span','note-excerpt',result.text));
    if(threadContainer)renderMarginThreads(threadContainer,result.links,onLink);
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
export function renderStudio({data,media,mediaLoaded,loading,indexReady,collections,onNote,onFolder,onMedia,url,today,onUpload,onCapture,preview,onTask,onLink,counts,onToggleBee}){
  renderStudioWeek($('studio-week'),today);
  const projects=$('studio-projects'),index=$('studio-project-index'),photos=$('studio-media'),log=$('studio-log');
  const active=(data?.activeProjects||[]).slice().sort((a,b)=>String(b.modifiedTime||'').localeCompare(String(a.modifiedTime||''))||a.title.localeCompare(b.title));
  const visuals=media.filter(f=>previewKind(f.name)==='image').slice().sort(newer).slice(0,5);
  function drawPhotos(project){
    const covered=project&&exactPicture(media,project.cover);
    const visible=visuals.filter(f=>f.id!==covered?.id);
    const photoKey=JSON.stringify([visible.map(f=>[f.id,f.name,f.modifiedTime,f.version]),mediaLoaded]);
    if(photos.dataset.key===photoKey)return;
    photos.dataset.key=photoKey;photos.replaceChildren();
    if(visible.length)for(const [i,f] of visible.entries()){
      const b=button('studio-photo'+(i===0?' latest-photo':''),()=>onMedia(f));b.append(cover(f,url),makePhotoCaption(f,url(f.id),'photo-caption'));photos.append(b);
    }
    else if(!covered)empty(photos,mediaLoaded?'No photographs saved yet.':'Loading photographs…');
    photos.closest('.studio-contact-sheet').hidden=!!covered&&!visible.length;
  }
  const key=JSON.stringify([active.map(r=>[r.id,r.title,r.targetDate,r.cover,r.modifiedTime]),visuals.map(f=>[f.id,f.modifiedTime]),media.map(f=>[f.id,f.path,f.modifiedTime]),collections.map(f=>[f.id,f.name,counts?.get(f.id)]),loading,indexReady,mediaLoaded]);
  if(projects.dataset.key!==key){
    projects.dataset.key=key;index.replaceChildren();
    const chosen=active.find(r=>r.id===projects.dataset.selected)||active[0];
    $('studio-feature-heading').textContent='Current project';
    function draw(r){
      projects.dataset.selected=r?.id||'';projects.closest('.studio-work').hidden=!r;drawPhotos(r);
      for(const b of index.querySelectorAll('[data-project]'))b.setAttribute('aria-pressed',String(b.dataset.project===r?.id));
      const coverFile=r&&exactPicture(media,r.cover);
      const featureKey=JSON.stringify([r?.id,r?.title,r?.modifiedTime,r?.targetDate,r?.links,coverFile?.id,coverFile?.version]);
      if(projects.dataset.featureKey===featureKey)return;
      projects.dataset.featureKey=featureKey;projects.replaceChildren();
      if(r){
        const main=button('project-feature',()=>onNote(r.id));const picture=exactPicture(media,r.cover);
        if(picture){main.classList.add('has-image');const frame=el('span','project-image');frame.append(cover(picture,url),makePhotoCaption(picture,url(picture.id),'feature-photo-caption'));main.append(frame)}
        const copy=el('span','feature-copy');copy.append(el('span','feature-label','In progress'),el('strong','feature-title',r.title));
        if(r.targetDate)copy.append(el('span','feature-meta','Target '+relativeDate(r.targetDate,today)));
        const excerpt=el('span','feature-excerpt');copy.append(excerpt);addExcerpt(excerpt,r.id,preview,media,url,{allowPhoto:false});copy.append(el('span','feature-open','Open project'));main.append(copy);projects.append(main);renderMarginThreads(projects,r.links,onLink);
      }

    }
    for(const [i,r] of active.slice(0,12).entries()){
      const b=button('project-index-row',()=>{draw(r);if(matchMedia('(max-width:740px)').matches)projects.scrollIntoView({block:'start'})});b.dataset.project=r.id;b.append(el('span','index-number',String(i+1).padStart(2,'0')),el('span','index-title',r.title));index.append(b);
    }
    if(!active.length)empty(index,loading?'Loading projects…':'No active projects.');
    if(collections.length){const dirs=el('div','index-folders');
      for(const f of collections.filter(f=>!active.length||!/^\d*\s*Projects$/i.test(f.name))){
        const b=button('folder-index-row ruled-index-row',()=>onFolder(f.id));const n=counts?.get(f.id)||0;
        b.append(el('span','index-name',f.name.replace(/^\d{2}\s+/,'')),el('span','index-dots'),el('span','index-count',indexReady?String(n):n?n+'+':'…'));
        dirs.append(b);
      }index.append(dirs);
    }
    draw(chosen);
  }
  $('studio-log-date').textContent=new Date(today+'T12:00:00Z').toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric',timeZone:'UTC'});
  renderToday(log,data,today,onNote,{includePhotos:false,loading,onTask,onLink,onToggleBee});
}
export function renderCabinet({notes,media,filter,query,sort,limit,ready,mediaLoaded,partial,onNote,onMedia,url,path,layout,size,preview,aiResults=null,similarOnly=false,noteResults=[]}){
  const container=$('cabinet-grid');
  const items=[...notes.map(f=>({...f,category:'note',displayName:cleanTitle(f),path:path(f.id)})),...media.map(f=>({...f,category:mediaCategory(f),displayName:f.name}))];
  const q=query.trim().toLowerCase();
  const ranked=aiResults===null?null:new Map(aiResults.map((r,i)=>[r.id,{version:String(r.version),i}]));
  const noteHits=new Map(noteResults.map(r=>[r.id,String(r.version)]));
  const bodyMatch=f=>f.category==='note'&&noteHits.get(f.id)===String(f.version);
  const localMatch=f=>!!q&&(f.displayName+' '+(f.path||'')).toLowerCase().includes(q);
  const visualRank=f=>{const hit=ranked?.get(f.id);return hit?.version===String(f.version)?hit.i:Infinity};
  const results=items.filter(f=>(filter==='all'||f.category===filter)&&(similarOnly?Number.isFinite(visualRank(f)):!q||localMatch(f)||bodyMatch(f)||Number.isFinite(visualRank(f))));
  const usual=sort==='name'?(a,b)=>a.displayName.localeCompare(b.displayName):newer;
  // Exact title/file matches keep their selected ordering; append ranked AI
  // matches rather than replacing ordinary search results.
  results.sort((a,b)=>similarOnly?visualRank(a)-visualRank(b):q?Number(localMatch(b))-Number(localMatch(a))||Number(bodyMatch(b))-Number(bodyMatch(a))||(localMatch(a)&&localMatch(b)||bodyMatch(a)&&bodyMatch(b)?usual(a,b):(visualRank(a)-visualRank(b)||usual(a,b))):usual(a,b));
  const labels={photo:'Photo',note:'Note',pdf:'PDF',video:'Video',audio:'Audio',ebook:'EPUB',file:'File'};
  const shown=results.slice(0,limit),key=JSON.stringify([layout,shown.map(f=>[f.id,f.modifiedTime,f.version,f.displayName,f.category,bodyMatch(f)]),q,similarOnly,ready,mediaLoaded]);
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
        else{copy.append(el('strong','',f.displayName));if(bodyMatch(f)&&!localMatch(f))copy.append(el('small','note-content-match','Match in note text'));const folder=(f.path||'').replace(/(?:\/|\s\/\s)[^/]*$/,'').trim();
          if(folder&&folder!==f.displayName&&folder!==f.name)copy.append(el('small','file-location',folder));
          b.append(copy,el('time','archive-file-date',dayLabel(f.modifiedTime)));}
        list.append(b);
      }
      container.append(list);
    }
    if(!results.length)empty(container,(!ready||!mediaLoaded)?'Loading files…':ranked||q?'No matching files.':'No files in this view.');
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
      addExcerpt(excerpt,f.id,options.preview,options.media||[],options.url,{allowPhoto:true,threadContainer:article,onLink:options.onLink});previous=date;
    }else{
      if(date!==previous){container.append(el('p','journal-date',date));previous=date}
      const b=line(cleanTitle(f),'',()=>onOpen(f.id),'journal-entry');if(f.id===activeId)b.classList.add('selected');container.append(b);
    }
  }
}
