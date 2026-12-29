// Read-only dashboard logic. No external services, writes or persistent note cache.
const FOLDER='application/vnd.google-apps.folder';
const ROOT_FOLDERS=new Set(['00 Inbox','01 Memories','03 Ideas','04 Tasks','05 Projects']);
const DEMO_FOLDERS=new Set(['Inbox','Memories','Ideas','Tasks','Projects']);
const TYPES=new Set(['task','idea','memory','project']);
const PROPS=new Set(['type','title','status','created','updated','due','scheduled','target_date','occurred_on','privacy','completed_on','priority','source','source_id']);
const CLOSED=new Set(['done','cancelled','canceled','completed','archived']);
export const DAY_WINDOW=14;
export function dateOnly(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return '';
  const d=new Date(value+'T00:00:00Z');
  return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===value?value:'';
}
export function dateString(now=new Date()){
  return [String(now.getFullYear()).padStart(4,'0'),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
}
export function addDays(date,days){
  const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);
}
// Parse only the scalar subset used by the vault's templates and Obsidian Properties.
// Ignore nested collections, tags, aliases, block scalars, malformed or duplicate keys.
function scalar(raw){
  const s=raw.trim();
  if(!s||/^(?:null|~)$/i.test(s))return '';
  if(s[0]==='"'){
    const m=s.match(/^"(?:[^"\\]|\\.)*"(?:\s+#.*)?$/);
    if(!m)return '';
    try{return JSON.parse(s.match(/^"(?:[^"\\]|\\.)*"/)[0])}catch{return ''}
  }
  if(s[0]==="'"){
    const m=s.match(/^'((?:[^']|'')*)'(?:\s+#.*)?$/);
    return m?m[1].replaceAll("''","'"):'';
  }
  if(/^[\[\]{|>&*!]/.test(s))return '';
  return s.replace(/\s+#.*$/,'').trim();
}
export function noteProperties(body){
  const normalized=String(body??'').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  const match=normalized.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if(!match)return null;
  const props=Object.create(null),duplicates=new Set();
  for(const line of match[1].split('\n')){
    const m=line.match(/^([a-z_]+):[ \t]*(.*)$/);
    if(!m||!PROPS.has(m[1]))continue;
    const key=m[1];if(Object.hasOwn(props,key)){duplicates.add(key);continue}
    props[key]=scalar(m[2]);
  }
  // A duplicate type/status/privacy is ambiguous; never silently choose one.
  if(['type','status','privacy'].some(key=>duplicates.has(key)))return null;
  for(const key of duplicates)delete props[key];
  return props;
}
function directChildRoot(entries,root,file){
  let parent=file.parents?.[0];const visited=new Set();
  while(parent&&parent!==root&&!visited.has(parent)){
    visited.add(parent);const f=entries.get(parent);
    if(!f||f.mimeType!==FOLDER||f.name.startsWith('.'))return null;
    if(f.parents?.includes(root))return f;
    parent=f.parents?.[0];
  }
  return null;
}
export function candidates(entries,root,demo=false){
  const allowed=demo?DEMO_FOLDERS:ROOT_FOLDERS;
  const groups=new Map([...allowed].map(name=>[name,[]]));
  for(const f of entries.values()){
    if(f.mimeType===FOLDER||f.mimeType?.startsWith('application/vnd.google-apps.')||!f.name?.match(/\.md$/i)||f.name.startsWith('.')||/^template\s*-/i.test(f.name))continue;
    const top=directChildRoot(entries,root,f);if(top&&allowed.has(top.name))groups.get(top.name).push(f);
  }
  for(const list of groups.values())list.sort((a,b)=>String(b.modifiedTime??'').localeCompare(String(a.modifiedTime??''))||a.name.localeCompare(b.name));
  // Interleave folders so one large collection cannot starve the other sections.
  const out=[];let i=0;
  while([...groups.values()].some(list=>list.length>i)){for(const list of groups.values())if(list[i])out.push(list[i]);i++}
  return out;
}
function plainTitle(s){return String(s??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,250)}
export function localNoteLinks(body){
  const raw=String(body??'').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  const front=raw.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if(/^---[ \t]*\n/.test(raw)){
    const p=noteProperties(raw);if(!front||!p||(/(?:^|\n)privacy\s*:/i.test(front[1])&&!p.privacy)||String(p.privacy||'').toLowerCase()==='restricted')return [];
  }
  const clean=(front?raw.slice(front[0].length):raw).replace(/%%[\s\S]*?%%|%%[\s\S]*$/g,'').replace(/<!--[\s\S]*?-->|<!--[\s\S]*$/g,'');
  const visible=[];let fence=null;
  for(const line of clean.split('\n')){
    const mark=line.match(/^ {0,3}(`{3,}|~{3,})/);
    if(fence){if(mark&&mark[1][0]===fence[0]&&mark[1].length>=fence.length)fence=null;continue;}
    if(mark){fence=mark[1];continue;}
    if(/^ {4}|^\t/.test(line))continue;
    visible.push(line);
  }
  const text=visible.join('\n').replace(/`[^`\n]+`/g,'');
  const links=[],seen=new Set();
  for(const m of text.matchAll(/(?<!!)\[\[([^\]#|]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g)){
    const dest=m[1].trim();if(!dest||dest.length>180||/^(?:https?:|mailto:|10 Attachments\/)/i.test(dest)||/\.(?:png|jpe?g|gif|webp|pdf|mp4|epub)$/i.test(dest)||seen.has(dest.toLowerCase()))continue;
    seen.add(dest.toLowerCase());links.push({dest,label:plainTitle(m[2]||dest.split('/').at(-1).replace(/\.md$/i,''))});if(links.length===5)break;
  }
  return links;
}
export function folderNoteCounts(entries){
  const counts=new Map();
  for(const file of entries.values()){
    if(file.mimeType===FOLDER||!file.name?.match(/\.md$/i)||file.name.startsWith('.')||file.mimeType?.startsWith('application/vnd.google-apps.'))continue;
    let id=file.parents?.[0];const seen=new Set();while(id&&!seen.has(id)){
      seen.add(id);counts.set(id,(counts.get(id)||0)+1);id=entries.get(id)?.parents?.[0];
    }
  }
  return counts;
}
export function dailyCandidates(entries,root,demo,today){
  const base=candidates(entries,root,demo),seen=new Set(base.map(f=>f.id));
  const extra=[];
  for(const f of entries.values()){
    if(seen.has(f.id)||f.mimeType===FOLDER||f.mimeType?.startsWith('application/vnd.google-apps.')||!f.name?.match(/\.md$/i)||f.name.startsWith('.')||/^template\s*-/i.test(f.name))continue;
    const top=directChildRoot(entries,root,f);if(!top&&!f.parents?.includes(root))continue;
    if(top&&/^(?:\d{2} )?(?:System|Archive|Imports|Attachments)$/i.test(top.name))continue;
    const d=new Date(f.modifiedTime);if(Number.isFinite(+d)&&dateString(d)===today)extra.push(f);
  }
  // Mix today's ordinary notes into the bounded scan, without starving tasks.
  const result=[];for(let i=0;i<Math.max(base.length,extra.length);i++){if(base[i])result.push(base[i]);if(extra[i])result.push(extra[i]);}
  return result;
}
export function summarize(note){
  const raw=String(note.body??'').replace(/^\uFEFF/,'');
  const props=noteProperties(raw);
  if(!props&&/^---[ \t]*\r?\n/.test(raw))return {kind:'ignored'};
  const p=props||{};
  if(String(p.privacy??'').toLowerCase()==='restricted')return {kind:'restricted'};
  if(props&&/^privacy\s*:/m.test(raw)&&!p.privacy)return {kind:'ignored'};
  const type=String(p.type??'note').toLowerCase()||'note',status=String(p.status??'').toLowerCase();
  if(!TYPES.has(type)&&type!=='note')return {kind:'ignored'};
  // The project cover is an existing local image embed only, never an external URL.
  const cover=type==='project'?(String(note.body).match(/!\[\[((?:10 Attachments\/)[^\]#|]+\.(?:jpe?g|png|gif|webp|avif))(?:\|[^\]]*)?\]\]/i)?.[1]||''):'';
  return {kind:'record',record:{
    id:note.file.id,version:String(note.file.version||''),beeId:type==='task'&&p.source==='bee'?plainTitle(p.source_id):'',type,status,cover,title:plainTitle(p.title)||plainTitle(note.file.name.replace(/\.md$/i,'')),
    created:dateOnly(p.created),updated:dateOnly(p.updated),due:dateOnly(p.due),
    scheduled:dateOnly(p.scheduled),targetDate:dateOnly(p.target_date),occurredOn:dateOnly(p.occurred_on),
    completedOn:dateOnly(p.completed_on),priority:plainTitle(p.priority),modifiedTime:String(note.file.modifiedTime??''),links:localNoteLinks(note.body)
  }};
}
export function dashboard(records,today){
  const horizon=addDays(today,DAY_WINDOW);
  const active=records.filter(r=>!CLOSED.has(r.status)&&!r.completedOn);
  const tasks=active.filter(r=>r.type==='task');
  const activeProjects=active.filter(r=>r.type==='project'&&r.status==='active');
  const dueEntries=[];
  for(const r of active){
    const date=r.type==='task'?r.due:r.type==='project'&&['active','planned'].includes(r.status)?r.targetDate:'';
    if(date&&date<=horizon)dueEntries.push({...r,deadline:date});
  }
  const priority={doing:0,next:1,inbox:2,waiting:3};
  tasks.sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')||(a.scheduled||'9999').localeCompare(b.scheduled||'9999')||(priority[a.status]??4)-(priority[b.status]??4)||a.title.localeCompare(b.title));
  dueEntries.sort((a,b)=>a.deadline.localeCompare(b.deadline)||a.title.localeCompare(b.title));
  activeProjects.sort((a,b)=>(a.targetDate||'9999').localeCompare(b.targetDate||'9999')||a.title.localeCompare(b.title));
  const recent=records.filter(r=>r.type==='idea'||r.type==='memory'||r.type==='note').sort((a,b)=>(b.created||b.updated||b.modifiedTime).localeCompare(a.created||a.updated||a.modifiedTime)||b.modifiedTime.localeCompare(a.modifiedTime)||a.title.localeCompare(b.title)).slice(0,8);
  return {records,tasks,activeProjects,dueEntries,recent,overdue:dueEntries.filter(r=>r.deadline<today).length,dueToday:dueEntries.filter(r=>r.deadline===today).length};
}
export function relativeDate(date,today){
  if(!date)return '';
  if(date===today)return 'Today';
  if(date===addDays(today,1))return 'Tomorrow';
  return new Date(date+'T12:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric',year:date.slice(0,4)===today.slice(0,4)?undefined:'numeric',timeZone:'UTC'});
}

function element(tag,cls,text){const obj=document.createElement(tag);if(cls)obj.className=cls;if(text!==undefined)obj.textContent=text;return obj}
export const JOURNAL_KEY=[['•','task'],['○','memory'],['!','idea'],['×','done'],['>','moved / scheduled'],['–','note']];
function dayOf(value){const direct=dateOnly(value);if(direct)return direct;const d=new Date(value||'');return Number.isFinite(+d)?dateString(d):'';}
export function dailyLogRows(data,today,{media=[],includePhotos=true,limit=Infinity}={}){
  const rows=[],seen=new Set();
  const add=(r,symbol,label,detail,date)=>{if(seen.has(r.id))return;seen.add(r.id);rows.push({...r,symbol,label,detail,date});};
  for(const r of data.tasks){
    const later=r.scheduled>today;const detail=[r.beeId?'Bee':'',r.due?(r.due<today?'Overdue '+relativeDate(r.due,today):'Due '+relativeDate(r.due,today)):'',r.scheduled?'Scheduled '+relativeDate(r.scheduled,today):'',r.priority?'Priority '+r.priority:''].filter(Boolean).join(' · ');
    add(r,later?'>':'•',later?'Scheduled task':'Open task',detail,r.scheduled||r.due||r.created||dayOf(r.modifiedTime));
  }
  for(const r of data.records||[]){
    const completed=r.completedOn||(['done','completed'].includes(r.status)?r.updated||dayOf(r.modifiedTime):'');
    if(r.type==='task'&&completed===today)add(r,'×','Completed task',r.beeId?'Done · Bee':'Done',completed);
  }
  for(const r of data.dueEntries)if(r.type==='project')add(r,'–','Project','Target '+relativeDate(r.deadline,today),r.deadline);
  const recentToday=(data.records||[]).filter(r=>['idea','memory','note'].includes(r.type)&&(r.created===today||r.occurredOn===today||r.updated===today||dayOf(r.modifiedTime)===today));
  for(const r of [...recentToday,...data.recent]){
    const date=r.type==='memory'?r.occurredOn||r.created||dayOf(r.modifiedTime):r.created||dayOf(r.modifiedTime);
    add(r,r.type==='memory'?'○':r.type==='idea'?'!':'–',r.type==='memory'?'Memory':r.type==='idea'?'Idea':'Note',date&&date!==today?relativeDate(date,today):'',date);
  }
  const photos=media.filter(f=>/\.(?:jpe?g|png|webp|avif|heic|heif|gif)$/i.test(f.name)).sort((a,b)=>String(b.modifiedTime||'').localeCompare(String(a.modifiedTime||'')));
  const todayPhotos=photos.filter(f=>dayOf(f.modifiedTime)===today);
  if(includePhotos)for(const f of (todayPhotos.length?todayPhotos.slice(0,18):photos.slice(0,4))){
    const date=dayOf(f.modifiedTime);add({id:'photo:'+f.id,type:'photo',file:f,title:'Photograph'},'–','Photograph',date?'Saved '+relativeDate(date,today):'',date);
  }
  // Entries are interleaved by their real date; unscheduled tasks are carried
  // into the current log. Older captures retain their own date label.
  rows.sort((a,b)=>(b.date||today).localeCompare(a.date||today)||a.title.localeCompare(b.title));
  return rows.slice(0,limit);
}
export function renderMarginThreads(container,links,onLink){
  if(!links?.length||!onLink)return;
  const margin=element('div','margin-threads');margin.setAttribute('aria-label','Linked notes');
  for(const l of links){const b=element('button','margin-thread','see '+l.label+' →');b.type='button';b.onclick=()=>onLink(l.dest);margin.append(b);}
  container.append(margin);
}
export function renderToday(container,data,today,onOpen,opts={}){
  let list=container.querySelector('.daily-log-list');
  if(!list){
    container.replaceChildren();
    const key=element('div','journal-key');key.setAttribute('aria-label','Bullet journal key');
    for(const [symbol,label] of JOURNAL_KEY){const item=element('span','journal-key-item');item.append(element('b','key-symbol',symbol),element('span','',label));key.append(item)}
    const empty=element('button','journal-empty-task','Nothing to do yet. Add a task.');empty.type='button';empty.onclick=opts.onTask||(()=>{});
    const stats=element('p','journal-log-status');
    list=element('ul','daily-log-list');container.append(key,list,empty,stats);
  }
  const empty=container.querySelector('.journal-empty-task'),stats=container.querySelector('.journal-log-status');
  empty.hidden=data.tasks.length>0||opts.loading===true;
  const rows=dailyLogRows(data,today,opts);
  stats.textContent=opts.loading?'Adding entries as notes load…':rows.length?'': 'No entries yet.';
  const wanted=new Set();
  for(const row of rows){
    const signature=JSON.stringify([row.id,row.symbol,row.title,row.detail,row.file?.version,row.file?.modifiedTime,row.links,row.beeId,row.version]);
    wanted.add(row.id);
    let li=[...list.children].find(n=>n.dataset.logId===row.id);
    if(!li||li.dataset.signature!==signature){
      const next=element('li','daily-log-entry '+(row.type==='photo'?'daily-log-photo':''));
      next.dataset.logId=row.id;next.dataset.signature=signature;
      const linked=row.type==='task'&&row.beeId&&opts.onToggleBee;
      const mark=element(linked?'button':'span','log-mark'+(linked?' bee-task-mark':''),row.symbol);mark.setAttribute('aria-label',row.label);
      if(linked){mark.type='button';mark.dataset.completed=String(row.symbol==='×');mark.title=row.symbol==='×'?'Reopen in Bee':'Mark complete in Bee';mark.setAttribute('aria-label',row.symbol==='×'?'Reopen completed Bee task':'Mark Bee task complete');mark.onclick=()=>opts.onToggleBee(row,row.symbol!=='×',mark);}
      const b=element('button','daily-log-row');b.type='button';b.onclick=()=>row.type==='photo'?opts.onMedia?.(row.file):onOpen(row.id);
      if(row.type==='photo'&&opts.makePhoto)b.append(opts.makePhoto(row.file));
      else b.append(element('span','log-title',row.title));
      if(row.detail)b.append(element('small','log-detail',row.detail));
      next.append(mark,b);renderMarginThreads(next,row.links,opts.onLink);
      if(li)li.replaceWith(next);li=next;
    }
    list.append(li);
  }
  for(const node of [...list.children])if(!wanted.has(node.dataset.logId))node.remove();
}
