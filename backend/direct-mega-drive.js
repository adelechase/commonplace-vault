import {Buffer} from 'node:buffer';
import {Readable} from 'node:stream';
import {Storage} from 'megajs';
import {FOLDER, isNote} from '../drive.js';
import {ATTACHMENT_FOLDER, attachmentType, fileType} from '../attachments.js';
import {MEGA_ROOT} from './mega-drive.js';
import {scopeMegaTree} from './mega-tree.js';

const PREFIX = 'mega_path_';
export const MEDIA_ARCHIVE='Media Archive';
const archiveName=/^(book|movie)-[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/i;
const archivePath=parts=>parts[0]===MEDIA_ARCHIVE;
const MAX_NOTE = 5_000_000;
const segment = name => typeof name === 'string' && Boolean(name) && !name.startsWith('.') && !/[\\/\u0000-\u001f\u007f]/u.test(name);
const idFor = parts => parts.length ? PREFIX + Buffer.from(parts.join('/')).toString('base64url') : MEGA_ROOT;
function partsFor(id) {
  if (id === MEGA_ROOT) return [];
  if (typeof id !== 'string' || !id.startsWith(PREFIX)) throw Error('The selected file is unavailable in this vault.');
  const parts = Buffer.from(id.slice(PREFIX.length),'base64url').toString('utf8').split('/');
  if (!parts.every(segment) || idFor(parts) !== id) throw Error('The selected file is unavailable in this vault.');
  return parts;
}
function child(folder, name) {
  const matches = (folder.children || []).filter(node => node.name === name);
  if (matches.length !== 1) throw Error('The selected file is unavailable in this vault.');
  return matches[0];
}
function entry(parts, node) {
  const name = node.name;
  return {id:idFor(parts), name, parents:parts.length ? [idFor(parts.slice(0,-1))] : [],
    mimeType:node.directory ? FOLDER : (/\.md$/i.test(name) ? 'text/markdown' : fileType(name) || 'application/octet-stream'),
    modifiedTime:node.timestamp ? new Date(node.timestamp * 1000).toISOString() : '',
    version:node.nodeId, size:node.size || 0, capabilities:{canEdit:true,canDownload:true}};
}

async function upload(folder, name, data, previous) {
  const api = folder.api;
  const request = api.request;
  if (previous) api.request = function (command,...args) {
    if (command.a === 'p' && command.t === folder.nodeId && command.n?.length === 1 && command.n[0].t === 0) {
      command = {...command,n:[{...command.n[0],ov:previous.nodeId}]};
    }
    return request.call(this,command,...args);
  };
  try {
    return await folder.upload({name,forceHttps:true}, data).complete;
  } finally {
    api.request = request;
  }
}

export class DirectMegaDrive {
  static async open(env) {
    const storage = Storage.fromJSON({key:env.MEGA_KEY,sid:env.MEGA_SESSION,options:{
      keepalive:false,
      fetch(url, options) {
        if (new URL(url).protocol !== 'https:') throw Error('MEGA storage requires HTTPS.');
        return globalThis.fetch(url,{...options,redirect:'error'});
      }
    }});
    // MEGA's account listing contains encrypted attributes for every account
    // file. Decrypt only the pinned vault's subtree and its ancestors.
    const request = storage.api.request;
    const scope = env.MEGA_ROOT_HANDLE;
    storage.api.request = function(command, callback, ...args) {
      if (command.a !== 'f') return request.call(this,command,callback,...args);
      return request.call(this,command,(error,response)=>{
        if(error) return callback(error);
        let scoped;
        try { scoped=scopeMegaTree(response,scope); } catch(error) { return callback(error); }
        return callback(null,scoped);
      },...args);
    };
    try { await storage.reload(true); } finally { storage.api.request=request; }
    const parts = env.MEGA_FOLDER.split('/');
    if (!parts.every(segment)) throw Error('The selected folder is unavailable.');
    const rootNode = storage.files[scope];
    if (!rootNode?.directory || scope!==rootNode.nodeId) throw Error('The selected folder is unavailable.');
    let current=rootNode;
    for(let i=parts.length-1;i>=0;i--){
      if(!current?.directory||current.name!==parts[i])throw Error('The selected folder is unavailable.');
      current=current.parent;
    }
    if(current!==storage.root)throw Error('The selected folder is unavailable.');
    return new DirectMegaDrive(rootNode);
  }

  constructor(rootNode) {
    this.root = MEGA_ROOT;
    this.rootNode = rootNode;
    this.files = new Map();
  }

  find(id) {
    const parts = partsFor(id);
    const node = parts.reduce((folder,name) => child(folder,name),this.rootNode);
    return {parts,node,value:entry(parts,node)};
  }

  async verifyInVault(id) { const found=this.find(id);if(archivePath(found.parts))throw Error("Select an ordinary vault file.");return found; }

  async listFolder(id) {
    const {parts,node,value} = this.find(id);
    if (!node.directory || archivePath(parts)) throw Error('Select a vault folder.');
    const entries = [value];
    for (const item of node.children || []) {
      if ((!parts.length && item.name===MEDIA_ARCHIVE) || !segment(item.name) || (node.children || []).filter(n=>n.name===item.name).length!==1) continue;
      const file = entry([...parts,item.name],item);
      if (file.mimeType===FOLDER || isNote(file)) entries.push(file);
    }
    return entries;
  }

  async index(shallow = false) {
    const folders = [this.root];
    const files = new Map();
    for (const id of folders) {
      for (const file of await this.listFolder(id)) {
        if (files.has(file.id)) continue;
        files.set(file.id,file);
        if (!shallow && file.id!==id && file.mimeType===FOLDER) folders.push(file.id);
      }
      if (folders.length>2000) throw Error('MEGA folder listing exceeds the supported limit.');
    }
    this.files = files;
    return files;
  }

  async read(id, verified = null) {
    const {node,value,parts} = verified || this.find(id);
    if(archivePath(parts))throw Error("Select an ordinary vault note.");
    if (!isNote(value) || value.size>MAX_NOTE) throw Error('Select a supported Markdown note.');
    const body = (await node.downloadBuffer({forceHttps:true})).toString('utf8');
    return {file:value,body};
  }

  readBatch(ids) { return Promise.allSettled(ids.map(id=>this.read(id))); }

  async save(note, body) {
    const {parts,node,value} = this.find(note.file.id);
    const bytes = Buffer.from(body);
    if (archivePath(parts)||!isNote(value) || bytes.length>MAX_NOTE) throw Error('Select a supported Markdown note.');
    if (value.version!==note.file.version) throw Error('The note changed in MEGA. Your draft is intact.');
    const replacement = await upload(node.parent,node.name,bytes,node);
    return {file:entry(parts,replacement),body};
  }

  async create(parent,name,folder,initialBody) {
    const {parts,node} = this.find(parent);
    if (archivePath(parts)||(!parts.length&&name===MEDIA_ARCHIVE)||!node.directory || !segment(name)) throw Error('Cannot create in that folder.');
    if ((node.children || []).some(item=>item.name===name)) throw Error('A file with this name already exists.');
    const created = folder ? await node.mkdir(name) : await upload(node,name,Buffer.from(initialBody ?? '# '+name.replace(/\.md$/i,'')+'\n'));
    return entry([...parts,name],created);
  }

  attachmentsDir() {
    const id = idFor([ATTACHMENT_FOLDER]);
    const found = this.find(id);
    if (!found.node.directory) throw Error('The selected attachment folder is unavailable.');
    return found.node;
  }

  async listAttachments() {
    const root = this.attachmentsDir();
    const folders = [{node:root,parts:[ATTACHMENT_FOLDER]}], files=[];
    let partial = false;
    for (const {node,parts} of folders) {
      for (const item of node.children || []) {
        if (!segment(item.name) || node.children.filter(n=>n.name===item.name).length!==1) continue;
        const next = [...parts,item.name], file = entry(next,item);
        if (item.directory) folders.push({node:item,parts:next});
        else if (attachmentType(file)) files.push({...file,path:next.join('/')});
        if (files.length>=2000 || folders.length>=200) { partial = true; break; }
      }
      if (partial) break;
    }
    files.sort((a,b)=>b.modifiedTime.localeCompare(a.modifiedTime)||a.name.localeCompare(b.name));
    return {files,partial};
  }

  async uploadAttachment(name,blob) {
    const folder = this.attachmentsDir();
    if (!segment(name)) throw Error('Invalid filename.');
    if ((folder.children || []).some(item=>item.name===name)) throw Error('A file with this name already exists.');
    const node = await upload(folder,name,Buffer.from(await blob.arrayBuffer()));
    const parts = [ATTACHMENT_FOLDER,name];
    return {...entry(parts,node),path:parts.join('/')};
  }

  async archiveDir(create=false) {
    const matches=(this.rootNode.children||[]).filter(n=>n.name===MEDIA_ARCHIVE);
    if(matches.length===1&&matches[0].directory)return matches[0];
    if(matches.length)throw Error('The selected Media Archive folder is unavailable.');
    return create ? this.rootNode.mkdir(MEDIA_ARCHIVE) : null;
  }

  async readReadingLog() {
    const folder=await this.archiveDir();if(!folder)return {records:[],vocabulary:[],version:''};
    const matches=(folder.children||[]).filter(n=>n.name==='reading-log.json');
    if(!matches.length)return {records:[],vocabulary:[],version:''};
    if(matches.length!==1||matches[0].directory||matches[0].size>5_000_000)throw Error('The reading log is unavailable.');
    const value=JSON.parse((await matches[0].downloadBuffer({forceHttps:true})).toString('utf8'));
    if(!Array.isArray(value.records))throw Error('The reading log is unavailable.');
    return {records:value.records,vocabulary:Array.isArray(value.vocabulary)?value.vocabulary:[],version:matches[0].nodeId};
  }
  async saveReadingLog(records,version,vocabulary=[]) {
    const data=Buffer.from(JSON.stringify({records,vocabulary}));if(data.length>5_000_000||records.length>1000)throw Error('The reading log is too large.');
    const folder=await this.archiveDir(true),name='reading-log.json';
    const matches=(folder.children||[]).filter(n=>n.name===name);
    if(matches.length>1||matches[0]?.directory||(matches[0]?.nodeId||'')!==version)throw Error('The reading log changed. Refresh and retry.');
    const saved=await upload(folder,name,data,matches[0]);return {records,vocabulary,version:saved.nodeId};
  }

  async listMediaArchive() {
    const folder=await this.archiveDir();
    if(!folder)return [];
    const children=folder.children||[];
    const byName=new Map(children.map(n=>[n.name,n]));
    return children.filter(n=>!n.directory&&archiveName.test(n.name)&&children.filter(x=>x.name===n.name).length===1)
      .map(n=>({...entry([MEDIA_ARCHIVE,n.name],n),kind:n.name.split('-')[0],hasDetails:byName.has(n.name+'.json'),detailVersion:byName.get(n.name+'.json')?.nodeId||''}))
      .sort((a,b)=>b.modifiedTime.localeCompare(a.modifiedTime)||b.name.localeCompare(a.name));
  }

  async uploadMediaArchive(name,blob) {
    if(!archiveName.test(name))throw Error('Invalid archive filename.');
    const folder=await this.archiveDir(true);
    const existing=(folder.children||[]).filter(n=>n.name===name);
    if(existing.length===1&&!existing[0].directory)return entry([MEDIA_ARCHIVE,name],existing[0]);
    if(existing.length)throw Error('The selected file is unavailable.');
    const node=await upload(folder,name,Buffer.from(await blob.arrayBuffer()));
    return entry([MEDIA_ARCHIVE,name],node);
  }

  async archiveDetails(id) {
    const {parts,node,value}=this.find(id);
    if(parts.length!==2||!archivePath(parts)||!archiveName.test(node.name)||node.directory)throw Error('Select a media archive image.');
    const matches=(node.parent.children||[]).filter(n=>n.name===node.name+'.json');
    if(!matches.length)return {file:value,details:null,detailVersion:""};
    if(matches.length!==1||matches[0].directory||matches[0].size>32000)throw Error('The selected archive details are unavailable.');
    const details=JSON.parse((await matches[0].downloadBuffer({forceHttps:true})).toString('utf8'));
    return {file:value,details:details.version===value.version?details:null,detailVersion:matches[0].nodeId};
  }

  async saveArchiveDetails(id,version,details) {
    const {parts,node,value}=this.find(id);
    if(parts.length!==2||!archivePath(parts)||!archiveName.test(node.name)||version!==value.version)throw Error('The selected archive image changed.');
    const name=node.name+'.json',matches=(node.parent.children||[]).filter(n=>n.name===name);
    if(matches.length>1||matches[0]?.directory)throw Error('The selected archive details are unavailable.');
    const replacement=await upload(node.parent,name,Buffer.from(JSON.stringify({...details,version})),matches[0]);
    return {...details,version,detailVersion:replacement.nodeId};
  }

  async downloadAttachment(id,range,archive=false) {
    const {node,value:file,parts} = this.find(id);
    if ((archive ? !(archivePath(parts)&&parts.length===2&&archiveName.test(file.name)) : parts[0]!==ATTACHMENT_FOLDER) || !attachmentType(file)) throw Error('Select a supported attachment in the vault.');
    const headers = new Headers({'Accept-Ranges':'bytes','Content-Length':String(file.size)});
    const options = {forceHttps:true};
    let status = 200;
    if (range) {
      const [first,last] = range.slice(6).split('-');
      const start = first ? Number(first) : Math.max(0,file.size-Number(last));
      const end = first && last ? Math.min(Number(last),file.size-1) : file.size-1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<0 || end<start) {
        return {file,response:new Response(null,{status:416,headers:{'Content-Range':'bytes */'+file.size}})};
      }
      // MEGAJS treats end=0 as an omitted end. Fetch an extra byte in
      // that special case and trim it before delivering the requested range.
      if (end===0 && file.size>1) {
        const startByte = await node.downloadBuffer({...options,start:0,end:1});
        headers.set('Content-Length','1');
        headers.set('Content-Range','bytes 0-0/'+file.size);
        return {file,response:new Response(startByte.subarray(0,1),{status:206,headers})};
      }
      Object.assign(options,{start,end});
      headers.set('Content-Length',String(end-start+1));
      headers.set('Content-Range','bytes '+start+'-'+end+'/'+file.size);
      status = 206;
    }
    const response = new Response(Readable.toWeb(node.download(options)),{status,headers});
    return {file,response};
  }
}
