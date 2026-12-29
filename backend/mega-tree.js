// Scope the encrypted MEGA account listing BEFORE megajs imports/decrypts
// attributes. The immutable root handle, not a user-supplied path, determines
// the only subtree that can reach the storage adapter.
export function scopeMegaTree(response, rootHandle) {
  if (!Array.isArray(response?.f) || typeof rootHandle !== 'string') throw Error('The selected folder is unavailable.');
  const byHandle=new Map(), children=new Map();
  for (const node of response.f) {
    if (!node || typeof node.h!=='string' || byHandle.has(node.h)) throw Error('Invalid MEGA file listing.');
    byHandle.set(node.h,node);
    if(node.p){let list=children.get(node.p);if(!list)children.set(node.p,list=[]);list.push(node);}
  }
  const root=byHandle.get(rootHandle);
  if(root?.t!==1)throw Error('The selected folder is unavailable.');
  const ancestors=[], seen=new Set([rootHandle]);
  let current=root;
  while(current.t!==2){
    current=byHandle.get(current.p);
    if(!current||seen.has(current.h)||![1,2].includes(current.t))throw Error('The selected folder is unavailable.');
    seen.add(current.h); ancestors.push(current);
  }
  const selected=[...ancestors.reverse(),root];
  // Parent before child; do not descend into historical file versions.
  const folders=[root];
  for(const folder of folders){
    for(const child of children.get(folder.h)||[]){
      if(![0,1].includes(child.t)||seen.has(child.h))throw Error('Invalid MEGA vault tree.');
      seen.add(child.h);selected.push(child);if(child.t===1)folders.push(child);
    }
  }
  const shareHandles=new Set(seen);
  for(const node of selected)for(const pair of (node.k||'').split('/')){const i=pair.indexOf(':');if(i>0)shareHandles.add(pair.slice(0,i));}
  return {...response,f:selected,ok:(response.ok||[]).filter(share=>shareHandles.has(share.h)),...(Array.isArray(response.ph)?{ph:response.ph.filter(link=>seen.has(link.h))}:{})};
}
