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
export function normalizeReadingEntry(input){
  const title=string(input.title,240),creator=string(input.creator,200),isbnValue=isbn(input.isbn);
  requireValid(title,!!title&&!!creator,'Enter a title and author.');
  const status=string(input.status,20);requireValid(status,readStatuses.includes(status),'Choose a valid reading status.');
  const start=date(input.startDate),finish=date(input.finishDate);
  requireValid(finish,!start||!finish||finish>=start,'Finish date cannot precede start date.');
  const rating=number(input.rating,5,.25),goodreadsRating=number(input.goodreadsRating,5,1);
  requireValid(rating,rating===null||rating>=.25,'Rating must be between 0.25 and 5.');
  requireValid(goodreadsRating,goodreadsRating===null||goodreadsRating>=1,'Goodreads rating must be 1–5 stars.');
  const chosen=Array.isArray(input.formats)?input.formats:[];requireValid(chosen,chosen.length<=3&&chosen.every(f=>f&&formats.includes(f.format))&&new Set(chosen.map(x=>x.format)).size===chosen.length,'Choose each reading format once.');
  const positions=chosen.map(f=>{
    const units=f.format==='audiobook'?['percent','minutes']:['percent','pages'];const unit=string(f.unit,15)||'percent';requireValid(unit,units.includes(unit),'Choose a supported progress unit.');
    const position=number(f.position,unit==='percent'?100:100000,unit==='percent'?.01:1),total=number(f.total,100000,1);
    requireValid(position,position===null||total===null||unit==='percent'||position<=total,'Progress cannot exceed the total.');
    return {format:f.format,isbn:isbn(f.isbn),unit,position,total:unit==='percent'?null:total};
  });
  const review=typeof input.review==='string'?input.review.trim().slice(0,12000):'';
  const reviewFinished=input.reviewFinished===true&&status==='read'&&!!review;
  return {title,creator,isbn:isbnValue,status,startDate:start,finishDate:finish,rating,goodreadsRating,formats:positions,review,reviewFinished};
}
export function updateReadingEntry(records,input,now=new Date().toISOString()){
  requireValid(input.id,idOK(input.id),'Invalid reading entry.');
  const fields=normalizeReadingEntry(input),index=records.findIndex(r=>r.id===input.id),old=records[index];
  requireValid(input.revision,(old?.revision||'')===(input.revision||''),'This reading entry changed. Refresh before saving.');
  const duplicate=records.find(r=>r.id!==input.id&&sameBook(r,fields));
  requireValid(duplicate,!duplicate,'This book already has a reading entry. Edit that entry instead.');
  const queued=input.queue===true;requireValid(queued,!queued||!!(fields.status||fields.startDate||fields.finishDate||fields.rating||fields.goodreadsRating||fields.formats.length||fields.reviewFinished),'Choose at least one reading update before syncing.');
  const captureIds=mergeCaptureIds(old,input);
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
 return {title,creator,url,cover,rating,ratings,reviews,appeal:p==='storygraph'?appeal:'',checkedAt:now};
}
const mergeCaptureIds=(old,input)=>[...new Set([...(old?.captureIds||[]),...(Array.isArray(input.captureIds)?input.captureIds.filter(x=>typeof x==='string'&&x.length<300):[])])].slice(0,100);
export function updateBookMetadata(records,input,now=new Date().toISOString()){
 const data=normalizeBookMetadata(input,now);
 const identity={title:input.bookTitle,creator:input.bookCreator,isbn:input.isbn};
 const match=records.find(r=>r.id===input.id)||records.find(r=>sameBook(r,identity));
 if(match){
  requireValid(match,(match.revision||'')===(input.revision||''),'This reading entry changed. Refresh before saving.');
  requireValid(match,sameBook(match,identity),'Book identity changed. Refresh before saving.');
  return records.map(r=>r.id===match.id?{...r,captureIds:mergeCaptureIds(r,input),metadata:{...r.metadata,[input.provider]:data}}:r);
 }
 requireValid(input.id,idOK(input.id)&&!input.revision,'Invalid book identity.');
 const fields=normalizeReadingEntry({title:input.bookTitle,creator:input.bookCreator,isbn:input.isbn,status:''});
 return [...records,{...fields,captureIds:mergeCaptureIds(null,input),id:input.id,revision:crypto.randomUUID(),updatedAt:input.updatedAt&&Number.isFinite(Date.parse(input.updatedAt))?new Date(input.updatedAt).toISOString():now,queued:false,metadata:{[input.provider]:data},providers:Object.fromEntries(providers.map(p=>[p,{state:'draft',note:''}]))}];
}
