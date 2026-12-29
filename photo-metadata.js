// Read only capture metadata from the user's own photographs, in the browser.
// The authenticated server may resolve GPS into addresses, never EXIF markup insertion.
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
  return {date:capture?.date||'',time:capture?.time||'',offset:offsetLabel(infoText(exif.OffsetTimeOriginal)||capture?.offset),location:place||coords,...(coords?{coordinates:{lat,lon}}:{})};
}
export async function parseCaptureBytes(bytes){
  try{const {readCaptureTags}=await import('./photo-parser.js');return formatCaptureTags(await readCaptureTags(bytes));}
  catch{return {date:'',time:'',offset:'',location:''};}
}
const HEADER_BYTES=512*1024,MAX_FULL=8*1024*1024;
const supported=/\.(?:jpe?g|png|heic|heif|avif|webp|tiff?)$/i;
const cache=new Map();let active=0,generation=0;const pending=[],controllers=new Set(),observed=new Map();
let watcher=null,removalWatcher=null,pumpTimer=null,idleHandle=null;
let addressEnabled=false,addressActive=false,addressTimer=null;
const addresses=new Map(),addressQueue=[],captionData=new WeakMap();
const photoRef=file=>file?.id&&file.version?{id:file.id,version:String(file.version)}:null;
const photoKey=file=>JSON.stringify(photoRef(file));
const lookupKey=(file,coords)=>photoRef(file)?photoKey(file):JSON.stringify(coords);
export function setPhotoAddressEnabled(enabled){addressEnabled=enabled===true;}
async function getAddress(file,coords,signal){
  const r=await fetch('/api/photo-location',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',priority:'low',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({...coords,...(photoRef(file)?{photo:photoRef(file)}:{})})});
  if(!r.ok)return null;
  const data=await r.json();
  return data.enabled===true&&typeof data.address==='string'&&data.address?data:null;
}
function pumpAddress(){
  if(addressActive||addressTimer!==null||!addressQueue.length)return;
  addressTimer=setTimeout(()=>{
    addressTimer=null;
    if(visiblePhotosPending()){pumpAddress();return;}
    const task=addressQueue.shift();
    if(task.generation!==generation||!addressEnabled){task.resolve(null);pumpAddress();return;}
    const abort=new AbortController();controllers.add(abort);addressActive=true;
    getAddress(task.file,task.coords,abort.signal).then(task.resolve,()=>task.resolve(null)).finally(()=>{controllers.delete(abort);addressActive=false;pumpAddress()});
  },200);
}
function lookupAddress(file,coords){
  if(!addressEnabled||(!coords&&!photoRef(file)))return Promise.resolve(null);
  const k=lookupKey(file,coords);
  if(!addresses.has(k)){
    const promise=new Promise(resolve=>{addressQueue.push({file,coords,generation,resolve});pumpAddress()});
    addresses.set(k,promise);
    if(addresses.size>256)addresses.delete(addresses.keys().next().value);
  }
  return addresses.get(k);
}
export function resetPhotoMetadata(){
  generation++;addressEnabled=false;addresses.clear();clearTimeout(addressTimer);addressTimer=null;for(const task of addressQueue.splice(0))task.resolve(null);const credit=document.getElementById('address-credit');if(credit)credit.hidden=true;clearTimeout(pumpTimer);pumpTimer=null;if(idleHandle!==null&&typeof cancelIdleCallback==='function')cancelIdleCallback(idleHandle);idleHandle=null;cache.clear();watcher?.disconnect();removalWatcher?.disconnect();watcher=null;removalWatcher=null;observed.clear();
  for(const task of pending.splice(0))task.resolve(null);
  for(const abort of controllers)abort.abort();
}
export async function fetchBounded(url,limit,signal,partial,fetcher=fetch){
  const r=await fetcher(url,{credentials:'same-origin',redirect:'error',cache:'no-store',priority:'low',signal,headers:partial?{Range:'bytes=0-'+(limit-1)}:{}});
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
      data={date:more.date||data.date,time:more.time||data.time,offset:more.offset||data.offset,location:more.location||data.location,coordinates:more.coordinates||data.coordinates};
    }
  }
  return data;
}
// EXIF reads compete with the original MEGA photo requests. Defer them until
// the visible images have loaded, wait briefly for paint, and use one low-
// priority request at a time. Offscreen lazy images never block the queue.
export function visiblePhotosPending(root=document,width=window.innerWidth,height=window.innerHeight){
  const scope=root.querySelector?.('dialog[open]')||root;
  return [...scope.querySelectorAll('img.creative-cover, .note-attachment img, #attachment-preview img')].some(img=>{
    if(img.complete)return false;
    const r=img.getBoundingClientRect();
    return r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<height&&r.left<width;
  });
}
function isVisible(node){
  if(!node.isConnected)return false;
  const r=node.getBoundingClientRect();
  return r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<window.innerHeight&&r.left<window.innerWidth;
}
function pump(){
  if(active||!pending.length||pumpTimer!==null||idleHandle!==null)return;
  pumpTimer=setTimeout(()=>{
    pumpTimer=null;
    if(visiblePhotosPending()){pump();return;}
    const work=()=>{
      idleHandle=null;
      if(visiblePhotosPending()){pump();return;}
      // Discard obsolete requests instead of loading metadata for views the
      // user has already left. A duplicate visible subscriber keeps it alive.
      while(pending.length){
        const task=pending.shift();
        if(task.generation!==generation||![...task.captions].some(isVisible)){task.resolve(null);continue;}
        active++;const abort=new AbortController();controllers.add(abort);
        detailsFor(task.file,task.href,abort.signal).then(task.resolve,()=>task.resolve(null)).finally(()=>{controllers.delete(abort);active--;pump()});
        return;
      }
    };
    if(typeof requestIdleCallback==='function')idleHandle=requestIdleCallback(work,{timeout:700});
    else work();
  },200);
}
function captureDetails(file,href,caption){
  const key=JSON.stringify([file.id,file.version||file.modifiedTime,file.size]);
  if(!cache.has(key)){
    const promise=new Promise(resolve=>{pending.push({file,href,resolve,generation,key,captions:new Set([caption])});pump()});
    cache.set(key,promise);promise.then(data=>{if(!data&&cache.get(key)===promise)cache.delete(key)});
    if(cache.size>96)cache.delete(cache.keys().next().value);
  }
  else pending.find(task=>task.key===key)?.captions.add(caption);
  return cache.get(key);
}
function applyLocation(caption,result){
  const saved=captionData.get(caption);
  if(!saved||saved.token!==generation||!caption.isConnected)return;
  const location=caption.querySelector('.photo-location');if(!location)return;
  caption.querySelector('.address-source')?.remove();
  if(result?.address){
    location.textContent=(result.manual?'':'Near ')+result.address;
    location.dataset.address=result.address;
    location.dataset.manual=result.manual?'true':'false';
    if(!result.manual){
      const source=document.createElement('small');source.className='address-source';source.textContent=result.attribution||'© OpenStreetMap contributors';caption.append(source);
      const credit=document.getElementById('address-credit');if(credit)credit.hidden=false;
    }
  }else{
    location.textContent=saved.data?.location||(!saved.data?'Location unavailable':'Location not recorded');
    delete location.dataset.address;delete location.dataset.manual;
  }
}
function resolveLocation(caption){
  const saved=captionData.get(caption);if(!saved||!addressEnabled)return;
  const {file,data}=saved;
  if(!data?.coordinates&&!photoRef(file))return;
  const k=lookupKey(file,data?.coordinates),p=lookupAddress(file,data?.coordinates);
  p.then(result=>{if(addresses.get(k)===p)applyLocation(caption,result)});
}
export function makeLocationEditor(file,href){
  const panel=document.createElement('section');panel.className='photo-location-editor';
  const caption=makePhotoCaption(file,href,'preview-photo-caption');panel.append(caption);
  if(!addressEnabled||!photoRef(file))return panel;
  const edit=document.createElement('button');edit.type='button';edit.className='text-action';edit.textContent='Edit location';panel.append(edit);
  const form=document.createElement('form');form.className='location-edit-form';form.hidden=true;
  const label=document.createElement('label');label.textContent='Location';const input=document.createElement('input');input.type='text';input.maxLength=300;input.required=true;input.placeholder='Street address or place name';input.setAttribute('aria-label','Corrected photo location');label.append(input);
  const status=document.createElement('p');status.className='muted';status.setAttribute('role','status');
  const buttons=document.createElement('div');buttons.className='location-edit-actions';
  const mk=(text,type,cls)=>{const b=document.createElement('button');b.textContent=text;b.type=type;b.className=cls;return b};
  const save=mk('Save location','submit','primary'),reset=mk('Use automatic','button','secondary'),cancel=mk('Cancel','button','text-action');
  buttons.append(save,reset,cancel);form.append(label,buttons,status);panel.append(form);
  const close=()=>{form.hidden=true;edit.hidden=false;status.textContent='';};
  edit.onclick=()=>{const loc=caption.querySelector('.photo-location');input.value=loc?.dataset.address||'';form.hidden=false;edit.hidden=true;input.focus();};
  cancel.onclick=close;
  const persist=async(resetAddress)=>{
    if(!resetAddress&&!input.value.trim()){input.reportValidity();return;}
    const token=generation,ref=photoRef(file),k=photoKey(file);
    for(const button of [save,reset,cancel])button.disabled=true;
    status.textContent='Saving location…';
    try{
      const r=await fetch('/api/photo-location-edit',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({photo:ref,...(resetAddress?{reset:true}:{address:input.value.trim()})})});
      const data=await r.json();if(!r.ok)throw Error(data.error||'Could not save location.');
      if(token!==generation)return;
      if(resetAddress)addresses.delete(k);else addresses.set(k,Promise.resolve(data));
      for(const c of document.querySelectorAll('.photo-details')){
        if(c.dataset.photoKey!==k)continue;
        if(resetAddress){applyLocation(c,null);resolveLocation(c)}else applyLocation(c,data);
      }
      close();
    }catch(e){status.textContent=e.message||'Could not save location.';}
    finally{for(const button of [save,reset,cancel])button.disabled=false;}
  };
  form.onsubmit=e=>{e.preventDefault();persist(false)};
  reset.onclick=()=>persist(true);
  return panel;
}
export function makePhotoCaption(file,href,cls='photo-caption'){
  const caption=document.createElement('span');caption.className=cls+' photo-details';caption.dataset.photoKey=photoKey(file);caption.textContent='Reading capture details…';
  const token=generation;
  const run=()=>captureDetails(file,href,caption).then(data=>{
    if(!caption.isConnected||token!==generation)return;
    if(!data&&!isVisible(caption)&&watcher){observed.set(caption,run);watcher.observe(caption);return;}
    const date=document.createElement('span');date.className='photo-date';date.textContent=!data?'Capture date/time unavailable':data.date?(data.date+(data.time?' · '+data.time+(data.offset?' '+data.offset:''):' · Time not recorded')):'Date and time not recorded';
    const location=document.createElement('span');location.className='photo-location';location.textContent=!data?'Location unavailable':data.location||'Location not recorded';
    caption.replaceChildren(date,location);captionData.set(caption,{file,data,token});
    // Render the EXIF caption first; address resolution has its own background
    // queue, so a slow provider never blocks the photo or other date captions.
    resolveLocation(caption);
  });
  // Read only visible photo captions, never eagerly scan the entire vault.
  if(typeof IntersectionObserver==='function'){
    if(!watcher){
      watcher=new IntersectionObserver(entries=>{
        for(const entry of entries)if(entry.isIntersecting){const callback=observed.get(entry.target);watcher?.unobserve(entry.target);observed.delete(entry.target);callback?.();}
      },{rootMargin:'0px'});
      if(typeof MutationObserver==='function'){
        removalWatcher=new MutationObserver(()=>{for(const node of observed.keys())if(!node.isConnected){watcher?.unobserve(node);observed.delete(node);}});
        removalWatcher.observe(document.body,{childList:true,subtree:true});
      }
    }
    observed.set(caption,run);watcher.observe(caption);
  }else queueMicrotask(run);
  return caption;
}
