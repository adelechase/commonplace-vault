import {sameBook} from '../book-stream.js';
import {validISBN} from './media-archive.js';
export const providers=['goodreads','storygraph'];
export const outcomes=['pending','synced','partial','needs_review'];
export const formats=['print','ebook','audiobook'];
export const readStatuses=['','to_read','reading','read','dnf','paused'];
const idOK=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const string=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
const requireValid=(value,condition,name)=>{if(!condition)throw Error(name);return value};
function date(x){if(!x)return '';const s=string(x,10);requireValid(s,/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s,'Enter a valid date.');return s;}
function number(x,max,step=1){if(x===''||x===null||x===undefined)return null;const v=Number(x);requireValid(v,typeof x!=='boolean'&&Number.isFinite(v)&&v>=0&&v<=max&&Math.abs(v/step-Math.round(v/step))<1e-6,'Enter a valid number.');return v;}
function isbn(x){const v=validISBN(x);requireValid(v,!x||!!v,'Enter a valid ISBN.');return v;}
export const workKey=(r)=>[r.title,r.creator].map(x=>String(x||'').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')).join('|');
// User tags are additive requests, never shelf replacements or deletions.
export function normalizeTags(value,{goodreads=false,max=40}={}){
 const parts=Array.isArray(value)?value:typeof value==='string'?value.split(/[,\n]/):[];
 const result=[],seen=new Set();
 for(const part of parts){
  if(typeof part!=='string')throw Error('Enter tags separated by commas or newlines.');
  const tag=part.trim().replace(/\s+/g,' ');if(!tag)continue;
  if(tag.length>80||/[\u0000-\u001f\u007f]/.test(tag))throw Error('Each tag must be 80 characters or fewer.');
  const key=tag.normalize('NFKC').toLowerCase();
  if(goodreads&&['read','want-to-read','to-read','currently-reading','all'].includes(key.replace(/[ _-]+/g,'-')))throw Error('Use the reading status field for standard Goodreads shelves.');
  if(!seen.has(key)){seen.add(key);result.push(tag);}
 }
 if(result.length>max)throw Error('Use at most '+max+' tags per service.');
 return result;
}
// Import only labels for suggestions, not book assignments or sync requests.
export function mergeTagVocabulary(previous,incoming){
 const tags=normalizeTags(incoming,{max:2000}).filter(t=>!['read','want-to-read','to-read','currently-reading','all'].includes(t.normalize('NFKC').toLowerCase().replace(/[ _-]+/g,'-')));
 return normalizeTags([...(Array.isArray(previous)?previous:[]),...tags],{max:2000});
}
export function normalizeReadingEntry(input){
  const title=string(input.title,240),creator=string(input.creator,200),isbnValue=isbn(input.isbn);
  requireValid(title,!!title&&!!creator,'Enter a title and author.');
  const status=string(input.status,20);requireValid(status,readStatuses.includes(status),'Choose a valid reading status.');
  const start=date(input.startDate),finish=date(input.finishDate);
  requireValid(finish,!start||!finish||finish>=start,'Finish date cannot precede start date.');
  const rating=number(input.rating,5,.25),goodreadsRating=number(input.goodreadsRating,5,.25);
  requireValid(rating,rating===null||rating>=.25,'Rating must be between 0.25 and 5.');
  requireValid(goodreadsRating,goodreadsRating===null||goodreadsRating>=.25,'Goodreads rating must be between 0.25 and 5.');
  const chosen=Array.isArray(input.formats)?input.formats:[];requireValid(chosen,chosen.length<=3&&chosen.every(f=>f&&formats.includes(f.format))&&new Set(chosen.map(x=>x.format)).size===chosen.length,'Choose each reading format once.');
  const positions=chosen.map(f=>{
    const units=f.format==='audiobook'?['percent','minutes']:['percent','pages'];const unit=string(f.unit,15)||'percent';requireValid(unit,units.includes(unit),'Choose a supported progress unit.');
    const position=number(f.position,unit==='percent'?100:100000,unit==='percent'?.01:1),total=number(f.total,100000,1);
    requireValid(position,position===null||total===null||unit==='percent'||position<=total,'Progress cannot exceed the total.');
    return {format:f.format,isbn:isbn(f.isbn),unit,position,total:unit==='percent'?null:total};
  });
  const review=typeof input.review==='string'?input.review.trim().slice(0,12000):'';
  const reviewFinished=input.reviewFinished===true&&status==='read'&&!!review;
  const tags={goodreads:normalizeTags(input.tags?.goodreads,{goodreads:true}),storygraph:normalizeTags(input.tags?.storygraph)};
  if(input.tags?.commonplace!==undefined)tags.commonplace=normalizeTags(input.tags.commonplace);
  const progressPercent=number(input.progressPercent,100,.01);
  return {title,creator,isbn:isbnValue,status,startDate:start,finishDate:finish,rating,goodreadsRating,progressPercent,formats:positions,review,reviewFinished,tags};
}
export function updateReadingEntry(records,input,now=new Date().toISOString()){
  requireValid(input.id,idOK(input.id),'Invalid reading entry.');
  const index=records.findIndex(r=>r.id===input.id),old=records[index],fields=normalizeReadingEntry({...input,tags:input.tags??old?.tags});
  requireValid(input.revision,(old?.revision||'')===(input.revision||''),'This reading entry changed. Refresh before saving.');
  const duplicate=records.find(r=>r.id!==input.id&&sameBook(r,fields));
  requireValid(duplicate,!duplicate,'This book already has a reading entry. Edit that entry instead.');
  const queued=input.queue===true;requireValid(queued,!queued||!!(fields.status||fields.startDate||fields.finishDate||fields.rating||fields.goodreadsRating||fields.formats.length||fields.progressPercent!==null||fields.reviewFinished||fields.tags.goodreads.length||fields.tags.storygraph.length),'Choose at least one reading update before syncing.');
  const captureIds=mergeCaptureIds(old,input);
  // Identical already-synced submissions should not create a new request.
  // A deliberate Sync both on a pending/partial entry can still retry it.
  if(queued&&old?.queued&&providers.every(p=>old.providers?.[p]?.state==='synced')){
    let unchanged=false;
    try{unchanged=JSON.stringify(fields)===JSON.stringify(normalizeReadingEntry(old))&&JSON.stringify(captureIds)===JSON.stringify(old.captureIds||[]);}catch{}
    if(unchanged)return records;
  }
  const next={...fields,captureIds,metadata:old&&sameBook(old,fields)?old.metadata||{}:{},id:input.id,revision:crypto.randomUUID(),updatedAt:now,queued,providers:Object.fromEntries(providers.map(p=>[p,{state:queued?'pending':'draft',note:''}]))};
  return [...records.filter(r=>r.id!==input.id),next];
}
export function updateProviderResult(records,input){
  const i=records.findIndex(r=>r.id===input.id),r=records[i];requireValid(r,!!r&&r.revision===input.revision&&r.queued,'Reading update changed. Refresh before recording results.');
  requireValid(input.provider,providers.includes(input.provider),'Invalid provider.');requireValid(input.state,outcomes.includes(input.state),'Invalid sync result.');
  const next={...r,providers:{...r.providers,[input.provider]:{state:input.state,note:string(input.note,1200)}}};
  return records.map((x,j)=>j===i?next:x);
}

const providerURL=(value,p,cover=false)=>{
 if(!value)return '';
 let url;try{url=new URL(value)}catch{throw Error('Enter a valid source URL.');}
 const host=url.hostname.toLowerCase();
 const allowed=cover?(p==='goodreads'?['i.gr-assets.com','images.gr-assets.com','images-na.ssl-images-amazon.com','m.media-amazon.com'].includes(host):host==='cdn.thestorygraph.com'||host==='app.thestorygraph.com'||host==='images.thestorygraph.com'||host.endsWith('.thestorygraph.com')||host==='thestorygraph.s3.amazonaws.com'||host==='thestorygraph-production.s3.amazonaws.com'):
 (p==='goodreads'?host==='www.goodreads.com'&&/^\/book\/show\//.test(url.pathname):host==='app.thestorygraph.com'&&/^\/books\//.test(url.pathname));
 requireValid(url,allowed&&url.protocol==='https:'&&!url.username&&!url.password&&!url.port,'Use the verified official book or cover URL.');
 return url.href.slice(0,2000);
};
export function normalizeBookMetadata(input,now=new Date().toISOString()){
 const p=input.provider;requireValid(p,providers.includes(p),'Invalid provider.');
 const title=string(input.title,240),creator=string(input.creator,200);
 const url=providerURL(input.url,p),cover=providerURL(input.cover,p,true);
 requireValid(url,!!url&&!!title&&!!creator,'Enter the verified book page, title and author.');
 const rating=number(input.rating,5,.01),ratings=number(input.ratings,1e10),reviews=number(input.reviews,1e10);
 const appeal=string(input.appeal,2500);
 const genres=p==='goodreads'?normalizeTags(input.genres,{max:100}):[];
 const personalTags=input.personalTags==null?null:normalizeTags(input.personalTags,{max:100});
 return {title,creator,url,cover,rating,ratings,reviews,appeal:p==='storygraph'?appeal:'',genres,personalTags,checkedAt:now};
}
const mergeCaptureIds=(old,input)=>[...new Set([...(old?.captureIds||[]),...(Array.isArray(input.captureIds)?input.captureIds.filter(x=>typeof x==='string'&&x.length<300):[])])].slice(0,100);
export function updateBookMetadata(records,input,now=new Date().toISOString()){
 const data=normalizeBookMetadata(input,now);
 const identity={title:input.bookTitle,creator:input.bookCreator,isbn:input.isbn};
 const match=records.find(r=>r.id===input.id)||records.find(r=>sameBook(r,identity));
 if(match){
  requireValid(match,(match.revision||'')===(input.revision||''),'This reading entry changed. Refresh before saving.');
  requireValid(match,sameBook(match,identity),'Book identity changed. Refresh before saving.');
  return records.map(r=>r.id===match.id?{...r,captureIds:mergeCaptureIds(r,input),metadata:{...r.metadata,[input.provider]:{...data,personalTags:data.personalTags??r.metadata?.[input.provider]?.personalTags??null}}}:r);
 }
 requireValid(input.id,idOK(input.id)&&!input.revision,'Invalid book identity.');
 const fields=normalizeReadingEntry({title:input.bookTitle,creator:input.bookCreator,isbn:input.isbn,status:''});
 return [...records,{...fields,captureIds:mergeCaptureIds(null,input),id:input.id,revision:crypto.randomUUID(),updatedAt:input.updatedAt&&Number.isFinite(Date.parse(input.updatedAt))?new Date(input.updatedAt).toISOString():now,queued:false,metadata:{[input.provider]:data},providers:Object.fromEntries(providers.map(p=>[p,{state:'draft',note:''}]))}];
}
