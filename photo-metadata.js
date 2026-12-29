// Read only capture metadata from the user's own photographs, in the browser.
// No reverse-geocoding service, no persistent metadata cache, no EXIF markup insertion.
import {createReader,tagFilter} from 'exifreader/core';
import {jpeg,tiff,png,heic,avif,webp} from 'exifreader/formats';
import {exif,gps,xmp,iptc} from 'exifreader/groups';

const reader=createReader({formats:[jpeg,tiff,png,heic,avif,webp],groups:typeof DOMParser==="function"?[exif,gps,xmp,iptc]:[exif,gps,iptc],tagFilter});
const filters={exif:['DateTimeOriginal','OffsetTimeOriginal','GPSLatitude','GPSLatitudeRef','GPSLongitude','GPSLongitudeRef'],gps:true,xmp:['DateTimeOriginal','DateCreated','City','State','Country','Location','Sublocation'],iptc:['Date Created','Time Created','City','Province/State','Country/Primary Location Name','Sub-location']};
const infoText=tag=>{
  const value=typeof tag==='string'?tag:tag?.description;
  return typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,120):'';
};
const safeDate=raw=>{
  const m=String(raw||'').match(/^(\d{4})[:-](\d\d)[:-](\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?(?:\.\d+)?\s*(Z|[+-]\d\d:?\d\d)?)?$/i);
  if(!m)return null;
  const [year,month,day,hour,minute,second]=m.slice(1,7).map((v,i)=>v===undefined?0:Number(v));
  const d=new Date(Date.UTC(year,month-1,day,hour,minute,second));
  if(year<1900||year>2200||d.getUTCFullYear()!==year||d.getUTCMonth()!==month-1||d.getUTCDate()!==day||d.getUTCHours()!==hour||d.getUTCMinutes()!==minute||d.getUTCSeconds()!==second)return null;
  const date=new Intl.DateTimeFormat(undefined,{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'}).format(d);
  const time=m[4]!==undefined?new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit',timeZone:'UTC'}).format(d):'';
  return {date,time,offset:m[7]||''};
};
const offsetLabel=raw=>{
  const m=String(raw||'').match(/^([+-])(\d\d):?(\d\d)$/);
  return raw==='Z'?'UTC':m&&Number(m[2])<=14&&Number(m[3])<60?'UTC'+m[1]+m[2]+':'+m[3]:'';
};
export function formatCaptureTags(tags={}){
  const {exif={},xmp={},iptc={},gps={}}=tags;
  const iptcDate=infoText(iptc['Date Created']),iptcTime=infoText(iptc['Time Created']);
  const raw=infoText(exif.DateTimeOriginal)||infoText(xmp.DateTimeOriginal)||infoText(xmp.DateCreated)||
    (iptcDate?iptcDate.replace(/^(\d{4})(\d\d)(\d\d)$/,'$1-$2-$3')+(iptcTime?' '+iptcTime.replace(/^(\d\d)(\d\d)(\d\d)([+-]\d{4})?$/,'$1:$2:$3$4'):''):'');
  const capture=safeDate(raw);
  const region=[infoText(iptc['Sub-location'])||infoText(xmp.Sublocation)||infoText(xmp.Location),infoText(iptc.City)||infoText(xmp.City),infoText(iptc['Province/State'])||infoText(xmp.State),infoText(iptc['Country/Primary Location Name'])||infoText(xmp.Country)];
  const place=[...new Set(region.filter(Boolean))].join(', ');
  const lat=gps.Latitude,lon=gps.Longitude;
  const coords=typeof lat==='number'&&typeof lon==='number'&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180?
    Math.abs(lat).toFixed(4)+'° '+(lat<0?'S':'N')+', '+Math.abs(lon).toFixed(4)+'° '+(lon<0?'W':'E'):'';
  return {date:capture?.date||'',time:capture?.time||'',offset:offsetLabel(infoText(exif.OffsetTimeOriginal)||capture?.offset),location:place||coords};
}
export async function parseCaptureBytes(bytes){
  try{return formatCaptureTags(await reader.load(bytes,{expanded:true,includeTags:filters}));}
  catch{return {date:'',time:'',offset:'',location:''};}
}
const HEADER_BYTES=512*1024,MAX_FULL=8*1024*1024;
const supported=/\.(?:jpe?g|png|heic|heif|avif|webp|tiff?)$/i;
const cache=new Map();let active=0,generation=0;const pending=[],controllers=new Set(),observed=new Map();
let watcher=null,removalWatcher=null;
export function resetPhotoMetadata(){
  generation++;cache.clear();watcher?.disconnect();removalWatcher?.disconnect();watcher=null;removalWatcher=null;observed.clear();
  for(const task of pending.splice(0))task.resolve(null);
  for(const abort of controllers)abort.abort();
}
export async function fetchBounded(url,limit,signal,partial,fetcher=fetch){
  const r=await fetcher(url,{credentials:'same-origin',redirect:'error',cache:'no-store',signal,headers:partial?{Range:'bytes=0-'+(limit-1)}:{}});
  if(!r.ok||!r.body)return null;
  // A streamed MEGA response may omit Content-Length. Consume no more than
  // the explicit byte budget, and cancel if the response is larger.
  const stream=r.body.getReader(),chunks=[];let total=0;
  try{
    while(total<limit){
      const {done,value}=await stream.read();
      if(done)break;
      const chunk=value.subarray(0,limit-total);chunks.push(chunk);total+=chunk.length;
    }
    if(total>=limit)await stream.cancel().catch(()=>{});
  }finally{stream.releaseLock();}
  if(!total)return null;
  const result=new Uint8Array(total);let pos=0;
  for(const chunk of chunks){result.set(chunk,pos);pos+=chunk.length}
  return result.buffer;
}
async function detailsFor(file,href,signal){
  if(!supported.test(file.name))return null;
  const url=new URL(href,window.location.href);
  if(url.origin!==window.location.origin||url.pathname!=='/api/attachment-content')return null;
  const size=Number(file.size);
  let head=await fetchBounded(url.href,HEADER_BYTES,signal,true);
  if(!head&&size>0&&size<=MAX_FULL)head=await fetchBounded(url.href,MAX_FULL,signal,false);
  if(!head)return null;
  let data=await parseCaptureBytes(head);
  // JPEG metadata precedes the picture; other formats can store metadata later.
  if(!/\.jpe?g$/i.test(file.name)&&size>head.byteLength&&size<=MAX_FULL&&(!data.date||!data.location)){
    const full=await fetchBounded(url.href,MAX_FULL,signal,false);
    if(full){
      const more=await parseCaptureBytes(full);
      data={date:more.date||data.date,time:more.time||data.time,offset:more.offset||data.offset,location:more.location||data.location};
    }
  }
  return data;
}
function pump(){
  while(active<2&&pending.length){
    const task=pending.shift();
    if(task.generation!==generation){task.resolve(null);continue}
    active++;const abort=new AbortController();controllers.add(abort);
    detailsFor(task.file,task.href,abort.signal).then(task.resolve,()=>task.resolve(null)).finally(()=>{controllers.delete(abort);active--;pump()});
  }
}
function captureDetails(file,href){
  const key=JSON.stringify([file.id,file.version||file.modifiedTime,file.size]);
  if(!cache.has(key)){
    const promise=new Promise(resolve=>{pending.push({file,href,resolve,generation});pump()});
    cache.set(key,promise);promise.then(data=>{if(!data&&cache.get(key)===promise)cache.delete(key)});
    if(cache.size>96)cache.delete(cache.keys().next().value);
  }
  return cache.get(key);
}
export function makePhotoCaption(file,href,cls='photo-caption'){
  const caption=document.createElement('span');caption.className=cls+' photo-details';caption.textContent='Reading capture details…';
  const token=generation;
  const run=()=>captureDetails(file,href).then(data=>{
    if(!caption.isConnected||token!==generation)return;
    const date=document.createElement('span');date.className='photo-date';date.textContent=!data?'Capture date/time unavailable':data.date?(data.date+(data.time?' · '+data.time+(data.offset?' '+data.offset:''):' · Time not recorded')):'Date and time not recorded';
    const location=document.createElement('span');location.className='photo-location';location.textContent=!data?'Location unavailable':data.location||'Location not recorded';
    caption.replaceChildren(date,location);
  });
  // Read only visible photo captions, never eagerly scan the entire vault.
  if(typeof IntersectionObserver==='function'){
    if(!watcher){
      watcher=new IntersectionObserver(entries=>{
        for(const entry of entries)if(entry.isIntersecting){const callback=observed.get(entry.target);watcher?.unobserve(entry.target);observed.delete(entry.target);callback?.();}
      },{rootMargin:'100px'});
      if(typeof MutationObserver==='function'){
        removalWatcher=new MutationObserver(()=>{for(const node of observed.keys())if(!node.isConnected){watcher?.unobserve(node);observed.delete(node);}});
        removalWatcher.observe(document.querySelector('main')||document.body,{childList:true,subtree:true});
      }
    }
    observed.set(caption,run);watcher.observe(caption);
  }else queueMicrotask(run);
  return caption;
}
