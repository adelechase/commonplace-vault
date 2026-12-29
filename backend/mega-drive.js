import {XMLParser} from 'fast-xml-parser';
import {FOLDER, isNote} from '../drive.js';
import {ATTACHMENT_FOLDER, attachmentType, fileType} from '../attachments.js';

export const MEGA_ROOT = 'mega_vault_root';
const ID_PREFIX = 'mega_vault_';
const MAX_NOTE = 5_000_000;
const utf8 = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal:true});
const parser = new XMLParser({removeNSPrefix:true, parseTagValue:false, trimValues:false});
const list = value => value === undefined ? [] : Array.isArray(value) ? value : [value];

function validSegment(name) {
  return name && !name.startsWith('.') && !/[\\/\u0000-\u001f\u007f]/u.test(name);
}

function fileId(path) {
  if (!path) return MEGA_ROOT;
  const bytes = utf8.encode(path);
  return ID_PREFIX + btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function filePath(id) {
  if (id === MEGA_ROOT) return '';
  try {
    if (!id.startsWith(ID_PREFIX)) throw Error();
    const base64 = id.slice(ID_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/');
    const path = decoder.decode(Uint8Array.from(atob(base64), char => char.charCodeAt(0)));
    if (path.split('/').every(validSegment) && fileId(path) === id) return path;
  } catch {}
  throw Error('The selected file is unavailable in this vault.');
}

const childPath = (parent, name) => parent ? parent + '/' + name : name;
const parentPath = path => path.slice(0, Math.max(0, path.lastIndexOf('/')));

export class MegaDrive {
  constructor(endpoint, authorization) {
    this.endpoint = new URL(endpoint);
    if (this.endpoint.protocol !== 'https:' || !this.endpoint.pathname.endsWith('/') ||
        this.endpoint.username || this.endpoint.password || this.endpoint.search || this.endpoint.hash) {
      throw Error('MEGA storage endpoint is invalid.');
    }
    this.authorization = authorization;
    this.root = MEGA_ROOT;
    this.files = new Map();
  }

  url(path) {
    return new URL(this.endpoint.href + path.split('/').map(encodeURIComponent).join('/'));
  }

  async request(path, method, {headers, body} = {}) {
    let response;
    try {
      response = await fetch(this.url(path), {
        method, headers:{...headers, Authorization:this.authorization},
        body, redirect:'error', cache:'no-store'
      });
    } catch {
      throw Error('MEGA storage is temporarily unavailable.');
    }
    if (response.status === 412) throw Error('The note changed in MEGA. Your draft is intact; reload the latest version.');
    if (!response.ok) throw Error(response.status === 404 ? 'The selected file is unavailable in this vault.' : 'MEGA storage is temporarily unavailable.');
    return response;
  }

  async properties(path, depth) {
    const response = await this.request(path, 'PROPFIND', {headers:{Depth:String(depth)}});
    const xml = await response.text();
    if (xml.length > 8_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('MEGA returned an invalid folder listing.');
    const basePath = this.endpoint.pathname.split('/').slice(0,-1).map(decodeURIComponent);
    const result = new Map();
    for (const item of list(parser.parse(xml).multistatus?.response)) {
      const href = new URL(item.href, this.endpoint);
      if (href.origin !== this.endpoint.origin) continue;
      const segments = href.pathname.replace(/\/$/, '').split('/').map(decodeURIComponent);
      if (!basePath.every((part, index) => segments[index] === part)) continue;
      const relative = segments.slice(basePath.length);
      if (!relative.every(validSegment)) continue;
      const actual = relative.join('/');
      if (actual !== path && (depth === 0 || parentPath(actual) !== path)) continue;
      const props = list(item.propstat).find(entry => /\s200\s/.test(entry.status))?.prop;
      if (!props) continue;
      const folder = typeof props.resourcetype === 'object' && 'collection' in props.resourcetype;
      const name = relative.at(-1) || 'Obsidian Vault';
      const date = new Date(props.getlastmodified);
      const etag = typeof props.getetag === 'string' ? props.getetag.trim() : '';
      const value = {id:fileId(actual), name, parents:actual ? [fileId(parentPath(actual))] : [],
        mimeType:folder ? FOLDER : (/\.md$/i.test(name) ? 'text/markdown' : fileType(name) || 'application/octet-stream'),
        modifiedTime:Number.isNaN(+date) ? '' : date.toISOString(),
        version:etag, size:Number(props.getcontentlength || 0), capabilities:{canEdit:true, canDownload:true}};
      result.set(actual, {value, etag});
    }
    if (!result.has(path)) throw Error('The selected file is unavailable in this vault.');
    return result;
  }

  async verifyInVault(id) {
    const path = filePath(id);
    return (await this.properties(path, 0)).get(path);
  }

  async listFolder(id) {
    const path = filePath(id);
    const entries = await this.properties(path, 1);
    if (entries.get(path).value.mimeType !== FOLDER) throw Error('Select a vault folder.');
    return [...entries.values()].map(entry => entry.value).filter(file => file.mimeType === FOLDER || isNote(file));
  }

  async index(shallow = false) {
    const folders = [this.root];
    const files = new Map();
    for (const id of folders) {
      for (const file of await this.listFolder(id)) {
        if (files.has(file.id)) continue;
        files.set(file.id, file);
        if (!shallow && file.id !== id && file.mimeType === FOLDER) folders.push(file.id);
      }
      if (folders.length > 2000) throw Error('MEGA folder listing exceeds the supported limit.');
    }
    this.files = files;
    return files;
  }

  async read(id, verified = null) {
    const before = verified || await this.verifyInVault(id);
    if (!isNote(before.value) || before.value.size > MAX_NOTE) throw Error('Select a supported Markdown note.');
    const body = await (await this.request(filePath(id), 'GET')).text();
    const after = await this.verifyInVault(id);
    if (before.value.version !== after.value.version) throw Error('The note changed while opening. Try again.');
    return {file:after.value, body, etag:after.etag};
  }

  readBatch(ids) {
    return Promise.allSettled(ids.map(id => this.read(id)));
  }

  async save(note, body) {
    const id = note.file.id;
    const {value,etag} = await this.verifyInVault(id);
    if (!isNote(value) || new Blob([body]).size > MAX_NOTE) throw Error('Select a supported Markdown note.');
    if (!etag || etag !== note.file.version) throw Error('The note changed in MEGA. Your draft is intact; reload the latest version.');
    await this.request(filePath(id), 'PUT', {headers:{'If-Match':etag,'Content-Type':'text/markdown'}, body});
    const after = await this.verifyInVault(id);
    return {file:after.value, body, etag:after.etag};
  }

  async create(parent, name, folder, initialBody) {
    if (!validSegment(name)) throw Error('Invalid filename.');
    const path = filePath(parent);
    const children = await this.properties(path, 1);
    const target = childPath(path, name);
    if (children.has(target)) throw Error('A file with this name already exists.');
    if (folder) await this.request(target, 'MKCOL');
    else await this.request(target, 'PUT', {headers:{'If-None-Match':'*','Content-Type':'text/markdown'},
      body:initialBody ?? ('# '+name.replace(/\.md$/i,'')+'\n')});
    return (await this.verifyInVault(fileId(target))).value;
  }

  async attachmentDirectory() {
    const entry = await this.verifyInVault(fileId(ATTACHMENT_FOLDER));
    if (entry.value.mimeType !== FOLDER) throw Error('The selected attachment folder is unavailable.');
    return ATTACHMENT_FOLDER;
  }

  async listAttachments() {
    const root = await this.attachmentDirectory();
    const queue = [root], files = [];
    let partial = false;
    for (const path of queue) {
      for (const [child,{value}] of await this.properties(path, 1)) {
        if (child === path) continue;
        if (value.mimeType === FOLDER) queue.push(child);
        else if (attachmentType(value)) files.push({...value, path:child});
        if (files.length >= 2000 || queue.length >= 200) { partial = true; break; }
      }
      if (partial) break;
    }
    files.sort((a,b) => b.modifiedTime.localeCompare(a.modifiedTime) || a.name.localeCompare(b.name));
    return {files, partial};
  }

  async uploadAttachment(name, bytes) {
    if (!validSegment(name)) throw Error('Invalid filename.');
    const root = await this.attachmentDirectory();
    const target = childPath(root, name);
    if ((await this.properties(root, 1)).has(target)) throw Error('A file with this name already exists.');
    await this.request(target, 'PUT', {headers:{'If-None-Match':'*','Content-Type':fileType(name)}, body:bytes});
    return {...(await this.verifyInVault(fileId(target))).value, path:target};
  }

  async downloadAttachment(id, range) {
    const path = filePath(id);
    if (!path.startsWith(ATTACHMENT_FOLDER+'/')) throw Error('Select a supported attachment in the vault.');
    const {value:file} = await this.verifyInVault(id);
    if (!attachmentType(file)) throw Error('Select a supported attachment in the vault.');
    return {file, response:await this.request(path, 'GET', {headers:range ? {Range:range} : {}})};
  }
}
