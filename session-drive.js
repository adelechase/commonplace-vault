// The browser receives a first-party, HttpOnly session cookie. Google tokens never enter the browser.
const readOperations=new Set(['session','index','folder','today','note-find','note-search','note-search-status','bee-todo-status','read','attachments']);
const retryableStatus=new Set([500,502,503,504]);
async function request(path,body,onUnauthorized){
  const options={cache:'no-store',credentials:'same-origin',redirect:'error'};
  if(body!==undefined)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const attempts=readOperations.has(path)?2:1;
  for(let attempt=0;attempt<attempts;attempt++){
    let res,data;
    try{res=await fetch('/api/'+path,options);data=await res.json()}catch{
      const retryable=!res||retryableStatus.has(res.status);
      if(retryable&&attempt+1<attempts){await new Promise(resolve=>setTimeout(resolve,250));continue}
      const error=Error(res?'Commonplace returned an unexpected response ('+res.status+').':'Could not reach Commonplace. Check your connection and try again.');
      error.uncertain=!res||res.ok||retryable;
      throw error;
    }
    if(res.ok)return data;
    if(res.status===401)onUnauthorized?.();
    if(retryableStatus.has(res.status)&&attempt+1<attempts){await new Promise(resolve=>setTimeout(resolve,250));continue}
    const error=Error(data.error||'Request failed. Please retry.');
    error.uncertain=!readOperations.has(path)&&(retryableStatus.has(res.status)||data.error==='The request could not be completed. Please retry.');
    throw error;
  }
}
export const sessionStatus=()=>request('session');
export async function startSignIn(){
  let res,data;
  try{res=await fetch('/auth/start',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:'{}',redirect:'error'});data=await res.json()}catch{throw Error('Could not start Google sign-in. Please retry.')}
  if(!res.ok)throw Error(data.error||'Could not start Google sign-in.');
  const url=new URL(data.url);if(url.origin!=='https://accounts.google.com'||url.pathname!=='/o/oauth2/v2/auth')throw Error('Invalid Google sign-in address.');
  return url.href;
}
export const signOut=()=>request('logout',{});
export class SessionDrive {
  constructor(root,onUnauthorized){this.root=root;this.onUnauthorized=onUnauthorized;}
  async call(path,body){return request(path,body,this.onUnauthorized)}
  async index(shallow=false){const {files}=await this.call('index',shallow?{shallow:true}:{});return new Map(files.map(f=>[f.id,f]));}
  async folder(id){const {files}=await this.call('folder',{id});return files}
  async today(ids){const {results}=await this.call('today',{ids});return results}
  read(id){return this.call('read',{id})}
  save(note,body){return this.call('save',{id:note.file.id,version:note.file.version,body})}
  create(parent,name,folder,initialBody){return this.call('create',{parent,name,folder,initialBody})}
  async attachments(){return this.call('attachments',{})}
  async uploadAttachment(name,file){
    let res,data;
    try{res=await fetch('/api/attachment-upload',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',headers:{'Content-Type':'application/octet-stream','X-Commonplace-Filename':encodeURIComponent(name)},body:file});data=await res.json()}catch{throw Error('Upload could not be confirmed. Check the attachment library before retrying.')}
    if(!res.ok){if(res.status===401)this.onUnauthorized?.();const error=Error(data.error||'Upload failed.');error.uncertain=retryableStatus.has(res.status)||data.error==='The request could not be completed. Please retry.';throw error;}return data;
  }
  attachmentURL(id,download=false){return '/api/attachment-content?id='+encodeURIComponent(id)+(download?'&download=1':'')}
  disconnect(){/* Session remains until explicit server-side sign out. */}
}
