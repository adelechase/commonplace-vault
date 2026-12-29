// Explicit owner-approved completion/reopening integration. Accepted Bee todos
// become ordinary linked Markdown tasks in MEGA. Archive remains independent.
// Only a user-initiated completion control calls PUT; polling is read-only
// against Bee. Never create, delete, edit text, or alter a Bee reminder.
import {beeGet,localDay} from './bee-import.js';
import {noteProperties} from '../today.js';
const BASE='https://api.developer.bee.amazon.dev', FOLDER='application/vnd.google-apps.folder';
const PREFIX='bee-tasks:v1:item:', STATUS='bee-tasks:v1:status', ACCOUNT='bee-tasks:v1:account';
const validId=v=>(typeof v==='string'||typeof v==='number')&&/^[A-Za-z0-9_-]{1,120}$/.test(String(v));
const clean=v=>String(v??'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim();
const noteName=id=>'Bee todo '+id+'.md';
const day=value=>{const d=new Date(value);return value!==undefined&&value!==null&&Number.isFinite(+d)?localDay(d).day:''};
const encodeLine=v=>JSON.stringify(String(v??''));
const safeError=code=>{const e=Error(code);e.code=code;return e};
function validateTodo(todo){if(!todo||!validId(todo.id)||typeof todo.text!=='string'||typeof todo.completed!=='boolean')throw safeError('bee_todo_invalid');return todo;}
function unwrap(value){return validateTodo(value?.todo??value)}
async function account(storage,token,fetcher){
  const profile=await beeGet(token,'/v1/me',fetcher);if(!validId(profile?.id))throw safeError('bee_invalid_profile');
  const id=String(profile.id),prior=await storage.get(ACCOUNT),archive=await storage.get('bee-import-v1');
  if(prior&&prior!==id||archive?.ownerId&&String(archive.ownerId)!==id)throw safeError('bee_account_changed');
  if(!prior)await storage.put(ACCOUNT,id);
  return id;
}
async function folder(drive,parent,name,create=false){
  const matches=(await drive.listFolder(parent)).filter(f=>f.id!==parent&&f.name===name);
  if(matches.length===1&&matches[0].mimeType===FOLDER)return matches[0].id;
  if(matches.length||!create)throw safeError('bee_task_folder_conflict');
  return (await drive.create(parent,name,true)).id;
}
async function taskFolder(drive){return folder(drive,await folder(drive,drive.root,'04 Tasks',false),'Bee',true)}
export function taskNote(todo,now=new Date()){
  const id=String(todo.id),title=clean(todo.text).slice(0,250)||'Bee task '+id,created=day(todo.created_at)||localDay(now).day;
  const heading=title.replace(/([\\#*_\[\]\x60<>])/g,'\\$1');
  const body='---\ntype: task\nschema_version: 1\ntitle: '+encodeLine(title)+'\ncreated: '+created+'\nupdated: '+created+'\nstatus: '+(todo.completed?'done':'next')+'\nsource: bee\nsource_id: '+encodeLine(id)+'\nprivacy: personal\ncompleted_on: \n---\n# '+heading+'\n\nLinked to Bee. Use the task completion control to synchronize its status.\n';
  const full=title!==clean(todo.text)?'\n## Original Bee task\n\n'+String(todo.text).split('\n').map(line=>'    '+line).join('\n')+'\n':'';
  return {name:noteName(id),body:body+full};
}
export function linkedTodo(body){
  const p=noteProperties(body);
  return p?.type==='task'&&p.source==='bee'&&validId(p.source_id)?{id:String(p.source_id),completed:['done','completed'].includes(p.status)||!!p.completed_on}:null;
}
export function applyTodoStatus(body,completed,now=new Date()){
  const p=linkedTodo(body);if(!p)throw safeError('bee_task_not_linked');
  if(p.completed===completed)return body;
  const m=String(body).match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if(!m)throw safeError('bee_task_not_linked');
  const today=localDay(now).day;let front=m[1];
  for(const [k,v] of [['status',completed?'done':'next'],['completed_on',completed?today:''],['updated',today]]){
    const pattern=new RegExp('^'+k+':.*$','m');
    front=pattern.test(front)?front.replace(pattern,k+': '+v):front+'\n'+k+': '+v;
  }
  // Rewrite only the three status properties, preserving every body edit.
  return '---\n'+front+'\n---\n'+body.slice(m[0].length);
}
export async function beeTodoStatus(storage,configured=true){return {configured,...(await storage.get(STATUS)||{accepted:0,open:0,mirrored:0,pending:0,completed:0,lastError:'',lastCheck:null})}}
async function listTodos(token,fetcher){
  let cursor=null;const all=new Map(),seen=new Set();
  for(let p=0;p<50;p++){
    const q=new URLSearchParams({limit:'50'});if(cursor)q.set('cursor',cursor);
    const result=await beeGet(token,'/v1/todos?'+q.toString(),fetcher);
    if(!Array.isArray(result?.todos))throw safeError('bee_todo_invalid_list');
    for(const item of result.todos){validateTodo(item);all.set(String(item.id),item)}
    cursor=result.next_cursor||null;
    if(!cursor)return {items:[...all.values()],partial:false};
    if(typeof cursor!=='string'||cursor.length>4096||seen.has(cursor))throw safeError('bee_invalid_pagination');seen.add(cursor);
  }
  return {items:[...all.values()],partial:true};
}
export async function syncBeeTodos({storage,token,openDrive,fetcher=fetch,now=new Date(),batch=24}){
  if(!token)return beeTodoStatus(storage,false);
  const old=await beeTodoStatus(storage,true);let status={...old,lastCheck:now.toISOString(),lastError:''};
  try{
    await account(storage,token,fetcher);
    const {items,partial}=await listTodos(token,fetcher),drive=await openDrive(),parent=await taskFolder(drive);
    const files=await drive.listFolder(parent),byName=new Map();
    for(const f of files){if(!byName.has(f.name))byName.set(f.name,[]);byName.get(f.name).push(f)}
    const tracked=await storage.list({prefix:PREFIX});
    let worked=0,mirrored=0,pending=0,completed=0,errors=0;
    // Completed items are already preserved in the full Bee archive. Pull
    // open accepted items and any already-linked completed/reopened tasks.
    const sorted=items.filter(item=>!item.completed||tracked.has(PREFIX+item.id)||byName.has(noteName(item.id))).sort((a,b)=>Number(a.completed)-Number(b.completed));
    for(const item of sorted){
      const id=String(item.id),key=PREFIX+id,r=tracked.get(key),matches=byName.get(noteName(id))||[];
      if(matches.length===1&&matches[0].id===r?.fileId&&String(matches[0].version)===r?.version&&r.completed===item.completed){mirrored++;if(item.completed)completed++;continue}
      if(worked>=batch){pending++;continue}worked++;
      try{
        let saved;
        if(!matches.length){
          // Do not resurrect a locally deleted tracked task. No automatic
          // deletions in either direction; it remains in the Bee archive.
          if(r){pending++;continue}
          const n=taskNote(item,now);saved={file:await drive.create(parent,n.name,false,n.body),body:n.body};
        }else{
          if(matches.length!==1||matches[0].mimeType===FOLDER)throw safeError('bee_task_conflict');
          const note=await drive.read(matches[0].id),link=linkedTodo(note.body);
          if(link?.id!==id)throw safeError('bee_task_conflict');
          const body=applyTodoStatus(note.body,item.completed,now);
          saved=body===note.body?note:await drive.save(note,body);
        }
        await storage.put(key,{fileId:saved.file.id,version:String(saved.file.version),completed:item.completed});
        mirrored++;if(item.completed)completed++;
      }catch{errors++;pending++;}
    }
    status={configured:true,accepted:items.length,open:items.filter(x=>!x.completed).length,mirrored,pending,completed,partial,errors,lastCheck:now.toISOString(),lastError:errors?'Some task notes will be retried':''};
  }catch(e){status={...status,lastError:e.code||'bee_tasks_sync_failed'};}
  await storage.put(STATUS,status);return status;
}
async function setRemoteStatus(token,id,completed,fetcher){
  let r;try{r=await fetcher(BASE+'/v1/todos/'+encodeURIComponent(id),{method:'PUT',headers:{Authorization:'Bearer '+token.trim(),'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({completed}),redirect:'error',signal:AbortSignal.timeout(15000)});}
  catch{/* A response can be lost after an accepted write. Verify by GET. */}
  if(r&&[401,403].includes(r.status))throw safeError('bee_authorization_failed');
  const fresh=unwrap(await beeGet(token,'/v1/todos/'+encodeURIComponent(id),fetcher));
  if(String(fresh.id)!==id||fresh.completed!==completed)throw safeError('bee_completion_not_confirmed');
  return fresh;
}
export async function toggleBeeTodo({storage,token,openDrive,fileId,version,completed,fetcher=fetch,now=new Date()}){
  if(typeof completed!=='boolean'||typeof version!=='string')throw safeError('bee_task_invalid_request');
  await account(storage,token,fetcher);
  const drive=await openDrive(),parent=await taskFolder(drive),files=await drive.listFolder(parent);
  const file=files.find(f=>f.id===fileId&&f.id!==parent);
  if(!file||String(file.version)!==version)throw safeError('bee_task_changed');
  const note=await drive.read(fileId),link=linkedTodo(note.body);
  if(!link||file.name!==noteName(link.id)||String(note.file.version)!==version)throw safeError('bee_task_not_linked');
  const key=PREFIX+link.id,tracked=await storage.get(key);
  if(!tracked||tracked.fileId!==fileId)throw safeError('bee_task_not_linked');
  const remote=unwrap(await beeGet(token,'/v1/todos/'+encodeURIComponent(link.id),fetcher));
  if(String(remote.id)!==link.id)throw safeError('bee_todo_invalid');
  if(remote.completed!==completed)await setRemoteStatus(token,link.id,completed,fetcher);
  // The remote status is now verified. If a local version races, polling
  // catches up without another Bee PUT, and the UI reports the distinction.
  try{
    const body=applyTodoStatus(note.body,completed,now),saved=body===note.body?note:await drive.save(note,body);
    await storage.put(key,{fileId:saved.file.id,version:String(saved.file.version),completed});
    return {confirmed:true,completed,saved:true,note:saved};
  }catch{return {confirmed:true,completed,saved:false};}
}
