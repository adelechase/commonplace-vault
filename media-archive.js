// Dedicated archive, deliberately independent of attachments, notes and search.
const $=id=>document.getElementById(id);
const el=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text)node.textContent=text;return node};
const MAX=12*1024*1024;
const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
export function createMediaArchive({getStore,notify}){
  let epoch=0,kind='book',files=[],loaded=new Map(),limit=12,poll=null,loading=false,uploading=false,editing=null;
  const active=()=>!!getStore()&&!$('media-archive-view').hidden;
  const call=(path,body)=>getStore().call('media-archive'+path,body);
  const status=s=>$('archive-status').textContent=s;
  function btn(label,fn){let b=el('button','text-action',label);b.type='button';b.onclick=fn;return b}
  function render(){
    if(!active())return;
    const grid=$('archive-entries'),wanted=files.slice(0,limit);
    const previous=new Map([...grid.children].map(n=>[n.dataset.id,n]));
    const nodes=wanted.map(f=>{
      const result=loaded.get(f.id),signature=JSON.stringify([f.version,result||null,f.hasDetails]);
      const old=previous.get(f.id);if(old?.dataset.signature===signature)return old;
      const item=el('article','archive-entry');item.dataset.id=f.id;item.dataset.signature=signature;
      const photo=el('img');photo.src='/api/media-archive-image?id='+encodeURIComponent(f.id);photo.alt=f.kind==='book'?'Book cover':'Film poster';photo.loading='lazy';photo.decoding='async';item.append(photo);
      const info=el('div'),d=result?.details;
      info.append(el('h2','',d?.title||d?.isbn||(f.kind==='book'?'Book cover':'Film poster')));
      if(d?.creator)info.append(el('p','muted',d.creator));if(d?.isbn||d?.year)info.append(el('p','muted',d.isbn||d.year));
      if(!d)info.append(el('p','muted',f.hasDetails?'Loading details…':'Saved · identifying automatically'));
      else if(d.state==='review')info.append(el('p','muted','Could not identify confidently. Edit details or retry.'));
      else if(f.kind==='book')info.append(el('p','muted',d.storygraph==='added'?'Added to StoryGraph':d.storygraph==='no_match'?'No StoryGraph match reported':'StoryGraph match not yet verified'));
      else info.append(el('p','muted','Identified and saved'));
      const actions=el('div','archive-entry-actions');
      if(result?.storygraphURL&&d?.storygraph!=='added'){
        const a=el('a','text-action','Open in StoryGraph');a.href=result.storygraphURL;a.target='_blank';a.rel='noopener noreferrer';actions.append(a,btn('Mark added',()=>saveStatus(f,d,'added')),btn('No match',()=>saveStatus(f,d,'no_match')));
      }
      actions.append(btn('Edit details',()=>edit(f,d)),...(d?.state==='review'?[btn('Retry identification',()=>retry(f))]:[]));
      const original=el('a','text-action','View photo');original.href=photo.src;original.target='_blank';original.rel='noopener noreferrer';actions.append(original);
      info.append(actions);item.append(info);return item;
    });
    grid.replaceChildren(...nodes);
    const unmatched=files.filter(f=>loaded.get(f.id)?.details?.storygraph==='no_match').length;
    $('archive-exceptions').hidden=!unmatched;$('archive-exceptions').textContent=unmatched?unmatched+' book '+(unmatched===1?'needs':'need')+' a StoryGraph match.':'';
    $('archive-more').hidden=files.length<=limit;
  }
  async function refresh(){
    if(!active()||loading)return;loading=true;const token=epoch;
    if(!files.length&&!uploading)status('Opening Media Archive…');
    try{
      const r=await call('',{});if(token!==epoch||!active())return;
      files=r.files||[];
      for(const f of files){const old=loaded.get(f.id);if(old&&(old.version!==f.version||old.hasDetails!==f.hasDetails))loaded.delete(f.id)}
      if(!uploading)status(files.length?files.length+' '+(files.length===1?'capture':'captures'):'Nothing saved yet. Photograph a book or film to start.');
      render();
      const queue=files.slice(0,limit).filter(f=>f.hasDetails&&!loaded.has(f.id));
      for(let i=0;i<queue.length;i+=2){
        await Promise.all(queue.slice(i,i+2).map(async f=>{
          try{const d=await call('-details',{id:f.id});if(token===epoch&&active()&&d.details)loaded.set(f.id,{...d,version:f.version,hasDetails:true})}catch{}
        }));
        if(token!==epoch||!active())return;render();
      }
    }catch(e){if(token===epoch&&active())status(e.message)}finally{if(token===epoch)loading=false}
  }
  async function upload(input){
    const f=input.files?.[0];input.value='';if(!active()||!f||uploading)return;
    if(!ext[f.type]||f.size>MAX||f.size===0){status('Choose a JPEG, PNG or WebP image smaller than 12 MB.');return}
    const token=epoch,name=kind+'-'+crypto.randomUUID()+'.'+ext[f.type];
    uploading=true;status('Saving photograph…');
    try{
      const res=await fetch('/api/media-archive-upload',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/octet-stream','X-Commonplace-Filename':encodeURIComponent(name)},body:f});
      const data=await res.json();if(!res.ok)throw Error(data.error||'Could not save the photograph.');
      if(token===epoch&&active())status('Photograph saved. Identification will run automatically.');
    }catch(e){if(token===epoch&&active())status('Upload not confirmed. Refresh the archive before retrying. '+e.message)}
    finally{if(token===epoch){uploading=false;refresh()}}
  }
  function select(k,id){kind=k;$(id).click()}
  for(const k of ['book','movie']){
    $('archive-'+k+'-camera').onclick=()=>select(k,'archive-camera-input');
    $('archive-'+k+'-file').onclick=()=>select(k,'archive-file-input');
  }
  $('archive-camera-input').onchange=e=>upload(e.target);$('archive-file-input').onchange=e=>upload(e.target);
  $('archive-more').onclick=()=>{limit+=12;refresh()};
  function edit(f,d){
    editing=f;$('archive-edit-title').value=d?.title||'';$('archive-edit-title').required=f.kind==='movie';$('archive-edit-creator').value=d?.creator||'';
    $('archive-edit-isbn').value=d?.isbn||'';$('archive-edit-year').value=d?.year||'';
    $('archive-isbn-label').hidden=f.kind!=='book';$('archive-year-label').hidden=f.kind!=='movie';
    $('archive-edit-status').textContent='';$('archive-edit-dialog').showModal();
  }
  async function saveStatus(f,d,storygraph){
    try{const token=epoch,result=await call('-edit',{id:f.id,version:f.version,...d,storygraph});if(token===epoch&&active()){loaded.set(f.id,{...result,version:f.version,hasDetails:true});render()}}catch(e){notify(e.message,true)}
  }
  $('archive-edit-close').onclick=()=>$('archive-edit-dialog').close();
  $('archive-edit-form').onsubmit=async e=>{
    e.preventDefault();if(!editing||!active())return;
    const f=editing,token=epoch;
    $('archive-edit-status').textContent='Saving…';
    try{
      const result=await call('-edit',{id:f.id,version:f.version,title:$('archive-edit-title').value,creator:$('archive-edit-creator').value,isbn:$('archive-edit-isbn').value,year:$('archive-edit-year').value,storygraph:'unverified'});
      if(token!==epoch||!active())return;
      loaded.set(f.id,{...result,version:f.version,hasDetails:true});f.hasDetails=true;$('archive-edit-dialog').close();render();
    }catch(e){$('archive-edit-status').textContent=e.message}
  };
  async function retry(f){try{status('Identifying photograph…');await call('-retry',{id:f.id});loaded.delete(f.id);refresh()}catch(e){status(e.message)}}
  function stop(){clearInterval(poll);poll=null}
  function reset(){stop();epoch++;files=[];loaded.clear();limit=12;loading=false;uploading=false;editing=null;$('archive-entries').replaceChildren();if($('archive-edit-dialog').open)$('archive-edit-dialog').close()}
  return {start(){stop();refresh();poll=setInterval(refresh,20000)},stop,reset};
}
