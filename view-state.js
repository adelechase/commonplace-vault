// Only a section slug reaches the address bar. Private note IDs and search
// terms live in this tab's session storage, never in a URL or server log.
export const routes={'studio-view':'studio','today-view':'today','cabinet-view':'library','journal-view':'journal','media-archive-view':'media-archive','editor':'note'};
const key='commonplace-view-v1';
const validID=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,4096}$/.test(s);
export function sanitizeView(value={}){
  const v=value&&typeof value==='object'?value:{};
  const view=Object.keys(routes).includes(v.view)?v.view:'studio-view';
  return {view,note:validID(v.note)?v.note:null,folder:validID(v.folder)?v.folder:null,
    mode:['read','edit','markdown'].includes(v.mode)?v.mode:'read',
    filter:['all','photo','note','pdf','video','audio','ebook'].includes(v.filter)?v.filter:'all',
    layout:v.layout==='list'?'list':'gallery',size:['1','2','3'].includes(v.size)?v.size:'2',
    sort:v.sort==='name'?'name':'recent',query:typeof v.query==='string'?v.query.slice(0,300):''};
}
export function restoreView(hash,storage){
  let v;try{v=sanitizeView(JSON.parse(storage?.getItem(key)||'{}'))}catch{v=sanitizeView();}
  const explicit=Object.entries(routes).find(([,slug])=>hash==='#'+slug)?.[0];
  if(explicit&&v.view!==explicit)v=sanitizeView({view:explicit});
  if(v.view==='editor'&&!v.note)v=sanitizeView();
  return v;
}
export function rememberView(value,location,history,storage){
  const v=sanitizeView(value);if(v.view==='editor'&&!v.note)return;
  try{storage?.setItem(key,JSON.stringify(v));}catch{}
  const hash='#'+routes[v.view];
  if(location.hash!==hash)try{history.replaceState(history.state,'',location.pathname+location.search+hash)}catch{}
}
export function clearView(location,history,storage){
  try{storage?.removeItem(key)}catch{}
  try{history.replaceState(history.state,'',location.pathname+location.search)}catch{}
}
