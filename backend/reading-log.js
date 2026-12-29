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
  return {title,creator,isbn:isbnValue,status,startDate:start,finishDate:finish,rating,goodreadsRating,formats:positions,review};
}
export function updateReadingEntry(records,input,now=new Date().toISOString()){
  requireValid(input.id,idOK(input.id),'Invalid reading entry.');
  const fields=normalizeReadingEntry(input),index=records.findIndex(r=>r.id===input.id),old=records[index];
  requireValid(input.revision,(old?.revision||'')===(input.revision||''),'This reading entry changed. Refresh before saving.');
  const duplicate=records.find(r=>r.id!==input.id&&(workKey(r)===workKey(fields)||(fields.isbn&&r.isbn===fields.isbn)));
  requireValid(duplicate,!duplicate,'This book already has a reading entry. Edit that entry instead.');
  const queued=input.queue===true;requireValid(queued,!queued||!!(fields.status||fields.startDate||fields.finishDate||fields.rating||fields.goodreadsRating||fields.formats.length||fields.review),'Choose at least one reading update before syncing.');
  const next={...fields,id:input.id,revision:crypto.randomUUID(),updatedAt:now,queued,providers:Object.fromEntries(providers.map(p=>[p,{state:queued?'pending':'draft',note:''}]))};
  return [...records.filter(r=>r.id!==input.id),next];
}
export function updateProviderResult(records,input){
  const i=records.findIndex(r=>r.id===input.id),r=records[i];requireValid(r,!!r&&r.revision===input.revision&&r.queued,'Reading update changed. Refresh before recording results.');
  requireValid(input.provider,providers.includes(input.provider),'Invalid provider.');requireValid(input.state,outcomes.includes(input.state),'Invalid sync result.');
  const next={...r,providers:{...r.providers,[input.provider]:{state:input.state,note:string(input.note,1200)}}};
  return records.map((x,j)=>j===i?next:x);
}
