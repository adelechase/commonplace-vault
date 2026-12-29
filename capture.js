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

// New notes within the three project folders open with a useful editable structure.
// The templates remain ordinary Markdown with Obsidian-compatible Properties.
export function projectKind(entries,id,root){
  const category=entries.get(id);
  const parent=entries.get(category?.parents?.[0]);
  if(!parent?.parents?.includes(root)||!(/^(05 )?Projects$/i.test(parent.name)))return '';
  return ['Pottery','Writing','Other'].includes(category.name)?category.name:'';
}
export function buildProjectTemplate(kind,title,now=new Date()){
  const clean=cleanLine(title)||'Untitled project',date=localDate(now);
  const props={type:'project',schema_version:1,title:clean,created:date,updated:date,status:'active',privacy:'personal',tags:[],project_type:kind.toLowerCase(),target_date:''};
  const content={
    Pottery:'## Photo\n\nAdd or take a photograph with the attachment button.\n\n## Clay type\n\n\n## Glaze information\n\n- Glaze name / combination:\n- Application notes:\n\n## Project notes\n\n\n## Next steps\n\n- [ ] ',
    Writing:'## Premise / idea\n\n\n## Draft\n\n\n## Notes and references\n\n\n## Revision questions\n\n\n## Next steps\n\n- [ ] ',
    Other:'## Overview\n\n\n## Goal / finished outcome\n\n\n## References and attachments\n\n\n## Notes and decisions\n\n\n## Next steps\n\n- [ ] '
  }[kind];
  if(!content)throw Error('Choose a project folder.');
  const yaml=Object.entries(props).map(([key,value])=>key+': '+(typeof value==='number'?value:scalar(value))).join('\n');
  return '---\n'+yaml+'\n---\n# '+clean+'\n\n'+content+'\n';
}

// A draft is local until Save; preserve content and template frontmatter.
export function buildNoteDraft(titleInput,rawBody,kind=''){
  const title=String(titleInput??'').trim().replace(/\.md$/i,'').trim();
  if(!title||title.length>175||title.startsWith('.')||/[\\/\u0000-\u001f\u007f]/.test(title))throw Error('Enter a valid note title before saving.');
  const name=title+'.md';
  // Preserve the user's body edits and any project frontmatter; add exactly one title.
  const raw=String(rawBody??'');
  const front=raw.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  let prefix='',content=raw;
  if(front){
    let props=front[1];
    if(kind){if(/^title:/m.test(props))props=props.replace(/^title:.*$/m,()=> 'title: '+JSON.stringify(title));else props+='\ntitle: '+JSON.stringify(title);}
    prefix='---\n'+props+'\n---\n';content=raw.slice(front[0].length);
  }
  const cleanTitle=title.replace(/([\\#*_\[\]`<>])/g,'\\$1');
  const heading='# '+cleanTitle;
  // A user may have already started the draft with exactly its title in Markdown.
  if(content.trimStart().split(/\r?\n/)[0]===heading)content=content.trimStart().slice(heading.length).replace(/^\s*\n/,'');
  const body=prefix+heading+'\n\n'+content.replace(/^(?:[ \t]*\r?\n)+/,'');
  return {name,body};
}
// A missing or ambiguous write response requires exact folder/name/body verification.
export async function recoverPendingNote(store,parent,pending,expected,listing=null){
  if(!store.folder)throw Error('Check the destination folder before retrying.');
  const entries=listing??await store.folder(parent);
  const found=entries.filter(f=>f.name===pending.name&&f.mimeType!=='application/vnd.google-apps.folder');
  if(found.length>1)throw Error('More than one matching note exists. Review the folder before retrying.');
  if(!found.length)return null;
  const saved=await store.read(found[0].id);
  if(saved.body!==pending.body||saved.body!==expected.body||saved.file.name!==expected.name)throw Error('A previous save already created a note. Review it before creating another copy.');
  return found[0];
}
