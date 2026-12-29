// Owner-approved, private keyed-word index. Neither note bodies nor original
// words are persisted. MEGA stays authoritative. The index contains HMAC word
// fingerprints, opaque MEGA IDs, versions and aggregate progress only.
import {createHmac} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {isNote} from '../drive.js';
const STATUS='note-search:v1:status', RETRIES='note-search:v1:retry', KEY='note-search:v1:key', TABLE='note_search_v1';
const MAX_BATCH=24, MAX_QUERY_TERMS=24, MAX_UNIQUE=250000;
const tokens=value=>String(value??'').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
function hash(secret,word){
  if(!/^[a-f0-9]{64}$/i.test(secret||''))throw Error('note_index_key');
  return createHmac('sha256',Buffer.from(secret,'hex')).update('commonplace-note-term:v1\0'+word).digest('hex').slice(0,24);
}
export function fingerprintTerms(body,secret){
  const unique=new Set(tokens(body));
  // 250k x 25 bytes stays within the SQLite-backed DO 8 MB row limit.
  if(unique.size>MAX_UNIQUE)throw Error('note_index_large');
  return '|'+[...unique].map(w=>hash(secret,w)).sort().join('|')+'|';
}
export function searchTerms(query,secret){
  const list=[...new Set(tokens(query))];
  if(list.length>MAX_QUERY_TERMS)throw Error('note_query_long');
  return list.map(w=>'|'+hash(secret,w)+'|');
}
function schema(storage){
  storage.sql.exec('CREATE TABLE IF NOT EXISTS '+TABLE+' (id TEXT PRIMARY KEY,version TEXT NOT NULL,terms TEXT NOT NULL)');
}
async function ensureKey(storage,secret){
  schema(storage);const marker=hash(secret,'\0index-key-check'),previous=await storage.get(KEY);
  if(previous!==marker){
    // Only discard a regenerable derived index, never MEGA notes.
    storage.sql.exec('DELETE FROM '+TABLE);
    await storage.delete(STATUS);await storage.delete(RETRIES);await storage.put(KEY,marker);
  }
}
function filePath(file,files,root){
  const names=[],seen=new Set();let id=file.id;
  while(id&&id!==root&&!seen.has(id)){seen.add(id);const f=files.get(id);if(!f)break;names.unshift(f.name);id=f.parents?.[0];}
  return names.join(' / ');
}
function eligible(file,path){
  return isNote(file)&&!/^99 System(?: \/ |$)/i.test(path)&&!/^template\s*-/i.test(file.name);
}
export async function noteIndexStatus(storage){
  return await storage.get(STATUS)||{total:0,indexed:0,pending:0,failed:0,lastCheck:0};
}
export async function syncNoteIndex({storage,secret,openDrive,force=false,batch=MAX_BATCH}){
  await ensureKey(storage,secret);const now=Date.now(),old=await noteIndexStatus(storage);
  if(!force&&old.nextScan>now)return old;
  let drive,files;
  try{drive=await openDrive();files=await drive.index(false)}catch{
    const status={...old,lastError:'Vault listing temporarily unavailable',nextScan:now+300000};await storage.put(STATUS,status);return status;
  }
  const notes=[...files.values()].map(file=>({file,path:filePath(file,files,drive.root)})).filter(x=>eligible(x.file,x.path));
  const live=new Map(notes.map(x=>[x.file.id,x]));
  const previous=storage.sql.exec('SELECT id,version FROM '+TABLE).toArray();
  const indexed=new Set();
  for(const row of previous){
    const fresh=live.get(row.id)?.file;
    if(!fresh||String(fresh.version)!==row.version)storage.sql.exec('DELETE FROM '+TABLE+' WHERE id=?',row.id);
    else indexed.add(row.id);
  }
  let count=indexed.size,failed=0;
  // Current Bee imports are the first priority, then other recent notes.
  const pending=notes.filter(x=>!indexed.has(x.file.id)).sort((a,b)=>Number(b.path.startsWith('11 Imports / Bee /'))-Number(a.path.startsWith('11 Imports / Bee /'))||String(b.file.modifiedTime||'').localeCompare(String(a.file.modifiedTime||'')));
  const retry=await storage.get(RETRIES)||{};
  const work=pending.filter(x=>!(retry[x.file.id]?.version===String(x.file.version)&&retry[x.file.id]?.until>now)).slice(0,batch);
  for(let at=0;at<work.length;at+=4){
    const group=work.slice(at,at+4),settled=await Promise.allSettled(group.map(x=>drive.read(x.file.id)));
    for(let i=0;i<group.length;i++){
      const f=group[i].file,r=settled[i];
      try{
        if(r.status!=='fulfilled'||String(r.value.file.version)!==String(f.version)||typeof r.value.body!=='string')throw Error('note_changed');
        const terms=fingerprintTerms(r.value.body,secret);
        storage.sql.exec('INSERT INTO '+TABLE+' (id,version,terms) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version,terms=excluded.terms',f.id,String(f.version),terms);
        count++;delete retry[f.id];
      }catch{failed++;retry[f.id]={version:String(f.version),until:now+300000};}
    }
  }
  for(const id of Object.keys(retry))if(!live.has(id)||indexed.has(id))delete retry[id];
  // Limit retry metadata; any evicted failures remain eligible next scan.
  const boundedRetry=Object.fromEntries(Object.entries(retry).slice(-300));
  await storage.put(RETRIES,boundedRetry);
  const status={total:notes.length,indexed:count,pending:notes.length-count,failed,lastCheck:now,nextScan:now+240000,lastError:failed?'Some notes will be retried':''};
  await storage.put(STATUS,status);return status;
}
export async function queryNoteIndex(storage,secret,query){
  await ensureKey(storage,secret);const terms=searchTerms(query,secret);
  if(!terms.length)return {results:[],coverage:[],literalFallback:true,...await noteIndexStatus(storage)};
  // Prepared bindings: only fingerprints, never untrusted query syntax.
  const condition=terms.map(()=> 'instr(terms,?)>0').join(' AND ');
  const results=storage.sql.exec('SELECT id,version FROM '+TABLE+' WHERE '+condition,...terms).toArray();
  const coverage=storage.sql.exec('SELECT id,version FROM '+TABLE).toArray();
  return {results:results.map(r=>({id:r.id,version:r.version})),coverage:coverage.map(r=>({id:r.id,version:r.version})),...await noteIndexStatus(storage)};
}
