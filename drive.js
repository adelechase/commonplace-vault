import {ATTACHMENT_FOLDER,attachmentType,fileType} from './attachments.js';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
export const FOLDER = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,mimeType,parents,modifiedTime,version,trashed,capabilities(canEdit,canDownload),size';
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
export const isNote = f => f.mimeType !== FOLDER && !f.mimeType.startsWith('application/vnd.google-apps.') && /\.md$/i.test(f.name);
const url = (base, params) => base + '?' + new URLSearchParams(params);
export function parseFolder(value) {
  const v = value.trim();
  if (/^[A-Za-z0-9_-]{10,}$/.test(v)) return v;
  const u = new URL(v);
  if (u.protocol !== 'https:' || u.hostname !== 'drive.google.com') throw Error('Enter a Google Drive folder link or ID.');
  const id = u.pathname.match(/\/folders\/([\w-]+)/)?.[1];
  if (!id) throw Error('Could not identify the folder ID.');
  return id;
}
export class Drive {
  constructor(token, expires, root) {
    this.token = token; this.expires = Date.now()+expires*1000; this.root = root; this.files = new Map();
  }
  async req(uri, opts={}, format='json') {
    if (!this.token || Date.now() > this.expires-5000) { const e=Error('Google access has expired.'); e.status=401; throw e; }
    const res = await fetch(uri,{...opts,cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',headers:{...opts.headers,Authorization:'Bearer '+this.token}});
    if (!res.ok) {
      let message = '';
      try { message = (await res.json()).error?.message || ''; } catch {}
      if (res.status === 401) { const e=Error('Google access has expired.'); e.status=401; throw e; }
      if (res.status === 412) throw Error('This note changed during save. Keep your draft and resolve the conflict before retrying.');
      throw Error('Google Drive ('+res.status+'): '+(message || 'Request failed.'));
    }
    return {value:format==='response' ? res : format==='text' ? await res.text() : await res.json(),etag:res.headers.get('etag')};
  }
  async metadata(id) {
    return this.req(url(API+'/'+encodeURIComponent(id),{fields:FIELDS}));
  }
  async index(shallow=false) {
    const {value:root} = await this.metadata(this.root);
    if (root.mimeType!==FOLDER || root.trashed) throw Error('The selected ID is not an available folder.');
    const entries = new Map([[root.id,root]]);
    const queue = [root.id];
    for (let i=0;i<queue.length;) {
      const batch=queue.slice(i,i+15); i+=batch.length; let pageToken;
      do {
        const params={q:"("+batch.map(id=>"'"+id+"' in parents").join(" or ")+") and trashed = false",fields:'nextPageToken,files('+FIELDS+')',pageSize:'1000',orderBy:'name_natural'};
        if (pageToken) params.pageToken=pageToken;
        const {value:r}=await this.req(url(API,params));
        for (const f of r.files||[]) {
          if (f.name.startsWith('.') || entries.has(f.id)) continue;
          if (f.mimeType===FOLDER) queue.push(f.id);
          if (f.mimeType===FOLDER || isNote(f)) entries.set(f.id,f);
        }
        pageToken=r.nextPageToken;
      } while(pageToken);
      if(shallow)break;
    }
    this.files=entries;
    return entries;
  }
  async verifyInVault(id,stopAt=this.root,parentCache=null) {
    // Re-check parent chain, not just the previous index. Do not follow shortcuts.
    const seen=new Set(); let p=id, first;
    while (p!==stopAt) {
      if (seen.has(p) || seen.size>100) throw Error('Unable to verify note location.');
      seen.add(p);
      let result;
      if(parentCache&&p!==id){if(!parentCache.has(p))parentCache.set(p,this.metadata(p));result=await parentCache.get(p)}else result=await this.metadata(p);
      const f=result.value;
      first ||= result;
      if (f.trashed || f.name.startsWith('.') || f.parents?.length!==1) throw Error('The file is no longer available in the selected vault.');
      p=f.parents[0];
    }
    if (!first) first=await this.metadata(stopAt);
    if (first.value.trashed) throw Error('The selected folder is unavailable.');
    return first;
  }
  async listFolder(id){
    const {value:folder}=await this.verifyInVault(id);
    if(folder.mimeType!==FOLDER)throw Error('Select a vault folder.');
    const files=[folder];let pageToken;
    do{
      const params={q:"'"+id+"' in parents and trashed = false",fields:'nextPageToken,files('+FIELDS+')',pageSize:'1000',orderBy:'name_natural'};
      if(pageToken)params.pageToken=pageToken;
      const {value:r}=await this.req(url(API,params));
      for(const f of r.files||[])if(!f.name.startsWith('.')&&(f.mimeType===FOLDER||isNote(f)))files.push(f);
      pageToken=r.nextPageToken;
    }while(pageToken);
    return files;
  }
  // All reads still have an independent file metadata check and verified
  // ancestry before and after content. Share only parent lookups within each
  // stage and request; never share pre-read metadata with the post-read stage.
  async readBatch(ids){
    const beforeParents=new Map(),afterParents=new Map();
    const checked=await Promise.allSettled(ids.map(async id=>{
      const before=await this.verifyInVault(id,this.root,beforeParents);
      if(!isNote(before.value)||Number(before.value.size||0)>5_000_000)throw Error('Select a supported Markdown note.');
      return before;
    }));
    for(const r of checked)if(r.status==='rejected'&&r.reason?.status===401)throw r.reason;
    const bodies=await Promise.allSettled(checked.map(async (r,i)=>{
      if(r.status==='rejected')throw r.reason;
      return (await this.req(url(API+'/'+encodeURIComponent(ids[i]),{alt:'media'}),{},'text')).value;
    }));
    for(const r of bodies)if(r.status==='rejected'&&r.reason?.status===401)throw r.reason;
    const result=await Promise.allSettled(bodies.map(async (r,i)=>{
      if(r.status==='rejected')throw r.reason;
      const after=await this.verifyInVault(ids[i],this.root,afterParents);
      if(!isNote(after.value)||checked[i].value.value.version!==after.value.version)throw Error('The note changed while opening. Try again.');
      return {file:after.value,body:r.value,etag:after.etag};
    }));
    for(const r of result)if(r.status==='rejected'&&r.reason?.status===401)throw r.reason;
    return result;
  }
  async attachmentFolder(){
    const {value:r}=await this.req(url(API,{q:"'"+this.root+"' in parents and trashed = false and name = '"+ATTACHMENT_FOLDER+"' and mimeType = '"+FOLDER+"'",fields:'files('+FIELDS+')',pageSize:'100'}));
    if(r.files?.length!==1)throw Error('Cannot find a unique 10 Attachments folder in the vault.');
    const {value:f}=await this.verifyInVault(r.files[0].id);
    if(f.mimeType!==FOLDER||f.name!==ATTACHMENT_FOLDER||f.parents?.[0]!==this.root)throw Error('The selected attachment folder is unavailable.');
    return f;
  }
  async listAttachments(){
    const root=await this.attachmentFolder(),paths=new Map([[root.id,root.name]]),queue=[root.id],files=[];
    let partial=false;
    for(let i=0;i<queue.length;){
      const batch=queue.slice(i,i+15);i+=batch.length;let pageToken;
      do{
        const params={q:"("+batch.map(id=>"'"+id+"' in parents").join(" or ")+") and trashed = false",fields:'nextPageToken,files('+FIELDS+')',pageSize:'1000',orderBy:'name_natural'};
        if(pageToken)params.pageToken=pageToken;
        const {value:r}=await this.req(url(API,params));
        for(const f of r.files||[]){
          const parent=paths.get(f.parents?.[0]);if(!parent||f.parents?.length!==1||f.name.startsWith('.')||paths.has(f.id))continue;
          const path=parent+'/'+f.name;
          if(f.mimeType===FOLDER){paths.set(f.id,path);queue.push(f.id);}
          else if(attachmentType(f))files.push({...f,path});
          if(files.length>=2000||queue.length>=200){partial=true;break}
        }
        pageToken=r.nextPageToken;
      }while(pageToken&&!partial);
      if(partial)break;
    }
    files.sort((a,b)=>(b.modifiedTime||'').localeCompare(a.modifiedTime||'')||a.name.localeCompare(b.name));
    return {files,partial};
  }
  async uploadAttachment(name,bytes){
    const folder=await this.attachmentFolder();
    if(folder.capabilities?.canEdit===false)throw Error('Cannot upload to 10 Attachments.');
    const safe=name.replace(/\\/g,'\\\\').replace(/'/g,"\\'");
    const {value:dupes}=await this.req(url(API,{q:"'"+folder.id+"' in parents and trashed = false and name = '"+safe+"'",fields:'files(id,name)',pageSize:'100'}));
    if(dupes.files?.length)throw Error('A file with this name already exists. Choose a different name or check the library before retrying.');
    const type=fileType(name),boundary='commonplace_'+crypto.randomUUID();
    const meta={name,parents:[folder.id],mimeType:type};
    const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(meta)+'\r\n--'+boundary+'\r\nContent-Type: '+type+'\r\n\r\n',bytes,'\r\n--'+boundary+'--\r\n']);
    const {value:file}=await this.req(url(UPLOAD,{uploadType:'multipart',fields:FIELDS}),{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body});
    return {...file,path:folder.name+'/'+file.name};
  }
  async downloadAttachment(id,range){
    const folder=await this.attachmentFolder(),{value:file}=await this.verifyInVault(id,folder.id);
    if(!attachmentType(file)||file.capabilities?.canDownload===false)throw Error('Select a supported attachment in the vault.');
    const {value:response}=await this.req(url(API+'/'+encodeURIComponent(id),{alt:'media'}),{headers:range?{Range:range}:{}},'response');
    return {file,response};
  }
  async read(id,verifiedBefore=null) {
    if (!verifiedBefore&&!isNote(this.files.get(id)||{mimeType:FOLDER,name:''})) throw Error('Select a Markdown note in the vault.');
    const before=verifiedBefore||await this.verifyInVault(id);
    if (!isNote(before.value)) throw Error('This file is no longer a Markdown note.');
    if (Number(before.value.size||0)>5_000_000) throw Error('This note is too large for this version of the editor.');
    const {value:body}=await this.req(url(API+'/'+encodeURIComponent(id),{alt:'media'}),{},'text');
    const after=await this.verifyInVault(id);
    if (before.value.version!==after.value.version) throw Error('The note changed while opening. Try again.');
    return {file:after.value,body,etag:after.etag};
  }
  async save(note,body) {
    if (!this.files.has(note.file.id)) throw Error('Note is not indexed in the vault.');
    const {value:now,etag}=await this.verifyInVault(note.file.id);
    if (!isNote(now) || now.capabilities?.canEdit===false) throw Error('This note cannot be edited.');
    if (!note.file.version || now.version!==note.file.version) throw Error('The note changed in Google Drive. Your draft is intact; copy it before reloading the latest version.');
    if (new Blob([body]).size>5_000_000) throw Error('Note exceeds the 5 MB editor limit.');
    const headers={'Content-Type':now.mimeType || 'text/markdown'};
    // If Drive exposes an ETag, request a conditional write as an additional safeguard.
    if (etag) headers['If-Match']=etag;
    const {value:updated,etag:newEtag}=await this.req(url(UPLOAD+'/'+encodeURIComponent(now.id),{uploadType:'media',fields:FIELDS}),{method:'PATCH',body,headers});
    this.files.set(updated.id,updated);
    return {file:updated,body,etag:newEtag};
  }
  async create(parent,name,folder,initialBody) {
    if (!this.files.has(parent)) throw Error('Select a vault folder.');
    const {value:p}=await this.verifyInVault(parent);
    if (p.mimeType!==FOLDER || p.capabilities?.canEdit===false) throw Error('Cannot create in that folder.');
    // Check the server as well as the index to reduce duplicate names.
    const safe=name.replace(/\\/g,'\\\\').replace(/'/g,"\\'");
    const {value:dupes}=await this.req(url(API,{q:"'"+parent+"' in parents and trashed = false and name = '"+safe+"'",fields:'files(id,name)',pageSize:'100'}));
    if (dupes.files?.length) throw Error('A file with this name already exists in this folder.');
    if (initialBody!==undefined && (folder || typeof initialBody!=='string' || new Blob([initialBody]).size>5_000_000)) throw Error('Invalid initial note content.');
    const meta={name,parents:[parent],mimeType:folder?FOLDER:'text/markdown'};
    let result;
    if(folder) result=await this.req(url(API,{fields:FIELDS}),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(meta)});
    else {
      const boundary='commonplace_'+crypto.randomUUID();
      const body='--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(meta)+'\r\n--'+boundary+'\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\n'+(initialBody??('# '+name.replace(/\.md$/i,'')+'\n'))+'\r\n--'+boundary+'--\r\n';
      result=await this.req(url(UPLOAD,{uploadType:'multipart',fields:FIELDS}),{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body});
    }
    this.files.set(result.value.id,result.value);
    return result.value;
  }
  disconnect() { const t=this.token;this.token='';this.files.clear();return t; }
}

export class DemoDrive {
  constructor() {
    this.root='sample';this.files=new Map();
    this.data=new Map();
    const add=(id,name,parent,body)=>{ const f={id,name,parents:parent?[parent]:[],mimeType:body===undefined?FOLDER:'text/markdown',version:'1',capabilities:{canEdit:true}};this.files.set(id,f);if(body!==undefined)this.data.set(id,body);};
    add('sample','Sample vault');
    ['Inbox','Memories','Ideas','Tasks','Projects','Media'].forEach((n,i)=>add('folder'+i,n,'sample'));
    add('books','Books','folder5');add('music','Music','folder5');add('movies','Movies','folder5');
    add('welcome','Start Here.md','sample','---\ntype: guide\ntags: [welcome]\n---\n# Start here\n\nThis is an example vault. Nothing here belongs to your Google Drive account.\n\n## Explore\n- [[A reading list]]\n- [[Weekend ideas]]\n- [[Things to do]]\n\n## Try a change\n- [ ] Check off this sample task\n- [ ] Open Edit and write something\n\nChanges in this sample vault disappear when you leave or reload.');
    add('reading','A reading list.md','books','---\ntype: collection\nstatus: active\n---\n# A reading list\n\nMake a note for each book you want to remember.\n\n- Author\n- Reading status\n- Favorite passages and reflections\n');
    add('ideas','Weekend ideas.md','folder2','# Weekend ideas\n\n- Visit an exhibition\n- Try a new recipe\n- Make space for a new project\n\nSee also [[Things to do]].');
    add('todo','Things to do.md','folder3','# Things to do\n\n- [ ] Review your inbox\n- [ ] Add a new book\n- [x] Explore the sample vault');
  }
  async index(){return this.files}
  async read(id){const f=this.files.get(id);if(!isNote(f))throw Error('Not a note');return {file:{...f},body:this.data.get(id)}}
  async save(note,body){const f=this.files.get(note.file.id);if(note.file.version!==f.version)throw Error('This note changed.');const updated={...f,version:String(Number(f.version)+1)};this.files.set(f.id,updated);this.data.set(f.id,body);return {file:{...updated},body}}
  async create(parent,name,folder,initialBody){if([...this.files.values()].some(f=>f.parents.includes(parent)&&f.name===name))throw Error('Name already exists.');const id=crypto.randomUUID(),f={id,name,parents:[parent],version:'1',mimeType:folder?FOLDER:'text/markdown',capabilities:{canEdit:true}};this.files.set(id,f);if(!folder)this.data.set(id,initialBody??('# '+name.replace(/\.md$/i,'')+'\n'));return f;}
  disconnect(){this.files.clear();this.data.clear()}
}
