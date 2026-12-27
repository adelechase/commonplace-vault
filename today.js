// Read-only dashboard logic. No external services, writes or persistent note cache.
const FOLDER='application/vnd.google-apps.folder';
const ROOT_FOLDERS=new Set(['00 Inbox','01 Memories','03 Ideas','04 Tasks','05 Projects']);
const DEMO_FOLDERS=new Set(['Inbox','Memories','Ideas','Tasks','Projects']);
const TYPES=new Set(['task','idea','memory','project']);
const PROPS=new Set(['type','title','status','created','updated','due','scheduled','target_date','occurred_on','privacy','completed_on','priority']);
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
export function summarize(note){
  const props=noteProperties(note.body);
  if(!props)return {kind:'ignored'};
  const type=String(props.type??'').toLowerCase(),status=String(props.status??'').toLowerCase();
  if(!TYPES.has(type))return {kind:'ignored'};
  if(String(props.privacy??'').toLowerCase()==='restricted')return {kind:'restricted'};
  // The project cover is an existing local image embed only, never an external URL.
  const cover=type==='project'?(String(note.body).match(/!\[\[((?:10 Attachments\/)[^\]#|]+\.(?:jpe?g|png|gif|webp|avif))(?:\|[^\]]*)?\]\]/i)?.[1]||''):'';
  return {kind:'record',record:{
    id:note.file.id,type,status,cover,title:plainTitle(props.title)||plainTitle(note.file.name.replace(/\.md$/i,'')),
    created:dateOnly(props.created),updated:dateOnly(props.updated),due:dateOnly(props.due),
    scheduled:dateOnly(props.scheduled),targetDate:dateOnly(props.target_date),occurredOn:dateOnly(props.occurred_on),
    completedOn:dateOnly(props.completed_on),priority:plainTitle(props.priority),modifiedTime:String(note.file.modifiedTime??'')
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
  const recent=records.filter(r=>r.type==='idea'||r.type==='memory').sort((a,b)=>(b.created||b.updated||b.modifiedTime).localeCompare(a.created||a.updated||a.modifiedTime)||b.modifiedTime.localeCompare(a.modifiedTime)||a.title.localeCompare(b.title)).slice(0,8);
  return {tasks,activeProjects,dueEntries,recent,overdue:dueEntries.filter(r=>r.deadline<today).length,dueToday:dueEntries.filter(r=>r.deadline===today).length};
}
export function relativeDate(date,today){
  if(!date)return '';
  if(date===today)return 'Today';
  if(date===addDays(today,1))return 'Tomorrow';
  return new Date(date+'T12:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric',year:date.slice(0,4)===today.slice(0,4)?undefined:'numeric',timeZone:'UTC'});
}

function element(tag,cls,text){const obj=document.createElement(tag);if(cls)obj.className=cls;if(text!==undefined)obj.textContent=text;return obj}
export function renderToday(container,data,today,onOpen){
  container.replaceChildren();
  const stats=element('div','today-stats');
  for(const [label,n,cls] of [['Open tasks',data.tasks.length,''],['Overdue',data.overdue,data.overdue?'urgent':''],['Due today',data.dueToday,'']]){
    const stat=element('div','today-stat '+cls);stat.append(element('strong','',String(n)),element('span','',label));stats.append(stat);
  }
  container.append(stats);
  const grid=element('div','today-grid');
  function card(title,rows,empty,info,detail){
    const section=element('section','today-card');
    const head=element('div','today-card-heading');head.append(element('h2','',title),element('span','today-count',String(rows.length)));section.append(head);
    if(info)section.append(element('p','today-card-intro',info));
    if(!rows.length)section.append(element('p','today-empty',empty));
    else {
      const list=element('ul','today-list');
      for(const r of rows){
        const li=element('li','');const b=element('button','today-row');b.type='button';b.onclick=()=>onOpen(r.id);
        const main=element('span','today-row-main');main.append(element('span','today-row-title',r.title));
        const d=detail(r);if(d)main.append(element('span','today-row-detail',d));
        b.append(main,element('span','today-chevron','›'));li.append(b);list.append(li)
      }
      section.append(list);
    }
    grid.append(section)
  }
  card('Upcoming deadlines',data.dueEntries,'No overdue or upcoming deadlines in scanned notes.','Overdue and the next 14 days.',r=>[
    r.deadline<today?'Overdue · '+relativeDate(r.deadline,today):'Due '+relativeDate(r.deadline,today),r.type==='project'?'Project':'Task'
  ].join(' · '));
  card('Open tasks',data.tasks,'No open task records in scanned notes.','Open a task to edit its status or notes.',r=>[
    r.status||'Status not set',r.due?(r.due<today?'Overdue '+relativeDate(r.due,today):'Due '+relativeDate(r.due,today)):'No due date',
    r.scheduled?'Scheduled '+relativeDate(r.scheduled,today):'',r.priority?'Priority: '+r.priority:''
  ].filter(Boolean).join(' · '));
  card('Recent captures',data.recent,'No idea or memory records in scanned notes.','Up to eight recent ideas and memories.',r=>[
    r.type==='idea'?'Idea':'Memory',r.created?'Captured '+relativeDate(r.created,today):r.updated?'Updated '+relativeDate(r.updated,today):'Date not set'
  ].join(' · '));
  card('Active projects',data.activeProjects,'No projects marked active in scanned notes.','Projects with status set to active.',r=>r.targetDate?'Target '+relativeDate(r.targetDate,today):'No target date');
  container.append(grid);
}
