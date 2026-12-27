// Quick Capture creates ordinary, template-compatible Markdown notes.
// No vault IDs or note contents are persisted in the app shell.
export const TYPES = Object.freeze({
  idea: {label:'Idea', folder:'03 Ideas', sample:'Ideas', status:'captured', section:'Idea', extra:['area','related_project']},
  task: {label:'Task', folder:'04 Tasks', sample:'Tasks', status:'inbox', section:'Task', extra:['due','scheduled','priority','project','completed_on','calendar_event_id','calendar_sync']},
  memory: {label:'Memory', folder:'01 Memories', sample:'Memories', status:'captured', section:'What happened', extra:['occurred_on','people','places']}
});
export function captureFolder(entries,root,type,demo=false){
  const config=TYPES[type];
  if(!config||!Object.hasOwn(TYPES,type))return null;
  const expected=demo?config.sample:config.folder;
  const matches=[...entries.values()].filter(f=>f.mimeType==='application/vnd.google-apps.folder'&&f.parents?.includes(root)&&f.name===expected);
  return matches.length===1&&matches[0].capabilities?.canEdit!==false?matches[0]:null;
}
export function localDate(now=new Date()){
  return [String(now.getFullYear()).padStart(4,'0'),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
}
const cleanLine=value=>String(value??'').replace(/[\r\n\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim();
const scalar=value=>value===''?'':JSON.stringify(value);
function validDate(value){
  if(!value)return '';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error('Enter a valid date.');
  const date=new Date(value+'T00:00:00Z');
  if(!Number.isFinite(date.valueOf())||date.toISOString().slice(0,10)!==value)throw Error('Enter a valid date.');
  return value;
}
export function buildCapture(input,now=new Date()){
  if(!Object.hasOwn(TYPES,input.type))throw Error('Choose a capture type.');
  const config=TYPES[input.type],details=String(input.details??'').trim();
  if(details.length>20000)throw Error('Keep your capture under 20,000 characters.');
  let title=cleanLine(input.title);
  if(!title&&input.type!=='task')title=cleanLine(details.split(/\r?\n/).find(s=>s.trim())||'').slice(0,100);
  if(!title)throw Error('Enter a title or some text.');
  if(title.length>140)throw Error('Keep the title under 140 characters.');
  if(input.type!=='task'&&!details)throw Error('Enter a few words to capture.');
  // Use a portable filename, but preserve the actual title inside the note.
  let base=title.replace(/[\\/:*?"<>|]/g,'-').replace(/^\.+/,'').replace(/[. ]+$/,'').trim();
  if(!base)base=config.label+' '+localDate(now);
  if(/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(base))base='_'+base;
  // Unique suffix minimizes same-title collisions without ever overwriting a note.
  const date=localDate(now), time=[now.getHours(),now.getMinutes(),now.getSeconds()].map(x=>String(x).padStart(2,'0')).join('');
  const tags=[...new Set(String(input.tags??'').split(',').map(s=>cleanLine(s).replace(/^#+/,'')).filter(Boolean))].slice(0,20);
  const privacy=input.privacy==='restricted'?'restricted':'personal';
  const props={type:input.type,schema_version:1,title,created:date,updated:date,status:config.status,source:'manual',source_id:'',source_url:'',privacy,tags};
  for(const key of config.extra)props[key]=key==='people'||key==='places'?[]:key==='calendar_sync'?'not-requested':'';
  if(input.type==='task')props.due=validDate(input.date);
  if(input.type==='memory')props.occurred_on=validDate(input.date);
  const yaml=Object.entries(props).map(([key,value])=>key+': '+(typeof value==='number'?value:scalar(value))).join('\n');
  const heading='# '+title+'\n\n## '+config.section+'\n\n';
  let body=heading;
  if(input.type==='task')body+='- [ ] '+title+'\n\n## Context\n\n'+details+'\n\n## Next action\n';
  if(input.type==='idea')body+=details+'\n\n## Why it interests me\n\n\n## Possible next step\n\n\n## Related notes\n';
  if(input.type==='memory')body+=details+'\n\n## Why I want to remember it\n\n\n## Related notes / source\n';
  return {name:base+' — '+date+' '+time+'.md',body:'---\n'+yaml+'\n---\n'+body};
}
