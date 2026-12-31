import {createReadingLog} from './reading-log.js?v=44';
import {bookStream,monthOf,searchStream} from './book-stream.js?v=44';
// Dedicated archive, deliberately independent of attachments, notes and search.
const $=id=>document.getElementById(id);
const el=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text)node.textContent=text;return node};
const MAX=12*1024*1024;
const providerLabels={storygraph:'StoryGraph',goodreads:'Goodreads'};
const readingStates={unverified:'Waiting to sync',added:'Added to Want to Read',existing:'Already on shelf',read:'Already read',held_read:'Held because already read',no_match:'No match',ambiguous:'Ambiguous match'};
const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
export function createMediaArchive({getStore,notify}){
  let epoch=0,kind='book',files=[],loaded=new Map(),limit=12,poll=null,loading=false,uploading=false,editing=null;
  const active=()=>!!getStore()&&!$('media-archive-view').hidden;
  const call=(path,body)=>getStore().call('media-archive'+path,body);
  const status=s=>$('archive-status').textContent=s;
  const maintenance=typeof location!=='undefined'&&new URLSearchParams(location.search).get('provider-sync')==='1';
  const readingLog=createReadingLog({call,active,notify,onChange:()=>render(),maintenance});
  let selectedMonth=monthOf(new Date().toISOString());
  const monthLabel=m=>new Intl.DateTimeFormat('en-US',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(m+'-01T12:00:00Z'));
  function btn(label,fn){let b=el('button','text-action',label);b.type='button';b.onclick=fn;return b}
  function render(){
    if(!active()||readingLog.isEditing())return;
    const grid=$('archive-entries'),filmGrid=$('film-entries'),records=readingLog.getRecords();
    const groups=bookStream(records,files.filter(f=>f.kind==='book'&&(!f.hasDetails||loaded.has(f.id))).map(file=>({file,result:loaded.get(file.id)})));
    const films=bookStream([],files.filter(f=>f.kind==='movie').map(file=>({file,result:loaded.get(file.id)})));
    const currentMonth=monthOf(new Date().toISOString()),month=$('reading-month'),query=$('reading-search').value.trim();
    const months=[...new Set([currentMonth,...groups.map(g=>g.month).filter(Boolean)])].sort().reverse();
    const pending=g=>{
      const r=g.record,d=g.primary?.result?.details;
      return !!(r?.queued&&Object.values(r.providers||{}).some(s=>s.state==='pending')||d?.state==='identified'&&(!r?.status||r.status==='to_read')&&!r?.queued&&['storygraph','goodreads'].some(p=>!d[p]||d[p]==='unverified'));
    };
    const needsMetadata=g=>!!(g.identity.title&&g.identity.creator&&(g.primary?.result?.details?.state==='identified'||g.record)&&['storygraph','goodreads'].some(p=>!['no_match','ambiguous'].includes(g.primary?.result?.details?.[p])&&(!g.record?.metadata?.[p]?.checkedAt||g.record.metadata[p].checkedAt<g.updatedAt||(p==='goodreads'&&!Array.isArray(g.record.metadata[p].genres)))));
    const options=[...months.map(m=>[m,monthLabel(m)+(m===currentMonth?' · current':'')]),['pending','Pending sync'],['metadata','Book information pending']];
    if(!options.some(([m])=>m===selectedMonth))selectedMonth=currentMonth;
    const optionSig=JSON.stringify(options);if(month.dataset.signature!==optionSig){month.replaceChildren(...options.map(([value,label])=>{const o=el('option','',label);o.value=value;return o}));month.dataset.signature=optionSig;}
    month.value=selectedMonth;
    const visible=query?searchStream(groups,query):selectedMonth==='pending'?groups.filter(pending):selectedMonth==='metadata'?groups.filter(needsMetadata):groups.filter(g=>g.month===selectedMonth);
    $('reading-clear-search').hidden=!query;
    $('reading-log-status').textContent=visible.length+' '+(visible.length===1?'book':'books')+(query?' found across months':selectedMonth==='pending'?' waiting to sync':selectedMonth==='metadata'?' awaiting book information':' in '+monthLabel(selectedMonth))+(visible.length?'':'.');
    const makeNode=(g,previous)=>{
      const primary=g.primary,f=primary?.file,result=primary?.result,d=result?.details,r=g.record,identity=g.identity;
      const signature=JSON.stringify([g.captures.map(c=>[c.file.id,c.file.version,c.result]),r||null,g.updatedAt]);
      const old=previous.get(g.key);if(old?.dataset.signature===signature)return old;
      const item=el('article','archive-entry');item.dataset.id=f?.id||g.key;item.dataset.bookKey=g.key;item.dataset.signature=signature;item.dataset.kind=f?.kind||'book';item.dataset.month=g.month;item.dataset.metadataPending=String(needsMetadata(g));
      const cover=r?.metadata?.storygraph?.cover||r?.metadata?.goodreads?.cover||'';
      const original=f?'/api/media-archive-image?id='+encodeURIComponent(f.id):'';
      if(cover||original){const photo=el('img');photo.src=cover||original;photo.alt=(identity.title||'Book cover');photo.loading='lazy';photo.decoding='async';photo.referrerPolicy='no-referrer';
        if(cover&&original&&cover!==original)photo.onerror=()=>{photo.onerror=null;photo.src=original;};
        item.append(photo);
      }else item.append(el('div','book-cover-placeholder','BOOK'));
      const info=el('div','archive-entry-info'),display=el('div','reading-display');const official=r?.metadata?.storygraph||r?.metadata?.goodreads;
      display.append(el('h2','',official?.title||identity.title||identity.isbn||(f?.kind==='movie'?'Film cover':'Book cover')));
      if(official?.creator||identity.creator)display.append(el('p','muted archive-creator',official?.creator||identity.creator));if(identity.isbn||identity.year)display.append(el('p','muted archive-isbn-year',identity.isbn||identity.year));
      if(g.updatedAt)display.append(el('p','muted book-updated','Updated '+new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeZone:'America/New_York'}).format(new Date(g.updatedAt))));
      const actions=el('div','archive-entry-actions');info.append(display);
      if(f&&!d)info.append(el('p','muted',f.hasDetails?'Loading details…':'Saved · identifying automatically'));
      else if(d?.state==='review')info.append(el('p','muted','Could not identify confidently. Edit details or retry.'));
      else if(f?.kind==='movie')info.append(el('p','muted','Identified and saved'));
      const captureSync=d?.state==='identified'&&f?.kind==='book'&&!r?.queued&&(!r?.status||r.status==='to_read');
      const providerBlocks={},disclosures=[];
      if(captureSync&&!r?.status)display.append(el('p','reading-book-status',['storygraph','goodreads'].some(p=>d[p]==='read')?'Already read': ['storygraph','goodreads'].some(p=>d[p]==='added')?'Want to read':'Captured book'));
      if(f?.kind!=='movie'&&(r||d?.state==='identified')){
        for(const [provider,label] of Object.entries(providerLabels)){
          const m=r?.metadata?.[provider],disclosure=el('details','book-provider-disclosure'),block=el('div','book-public-metadata archive-provider');disclosure.open=maintenance||!!old?.querySelector?.('details:has([data-provider="'+provider+'"])')?.open;disclosure.append(el('summary','book-provider-summary',label),block);block.dataset.provider=provider;providerBlocks[provider]=block;disclosures.push(disclosure);
          const header=el('div','book-provider-heading');
          const url=m?.url||(captureSync?result?.[provider+'URL']:null);
          if(url){const a=el('a','book-provider-link','Open '+label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';header.append(a)}
          const counts=[m?.rating!=null?m.rating+' ★':'',m?.ratings!=null?m.ratings.toLocaleString()+' ratings':'',m?.reviews!=null?m.reviews.toLocaleString()+' reviews':''].filter(Boolean);
          if(counts.length)header.append(el('span','book-provider-counts',counts.join(' · ')));
          if(header.children.length)block.append(header);
          if(m?.genres?.length){const line=el('p','book-genre-tags');line.append(el('span','book-tag-label','Genres: '));for(const t of m.genres)line.append(el('span','book-genre-tag',t));block.append(line);}
          if(m?.personalTags?.length)block.append(el('p','reading-tag-line','My tags: '+m.personalTags.join(', ')));
          if(m?.appeal)block.append(el('p','book-appeal',m.appeal));
          if(captureSync){
            const state=readingStates[d[provider]]?d[provider]:'unverified';block.dataset.captureState=state;
            if(maintenance){
              const control=el('label','archive-provider-status');
              const select=el('select');select.setAttribute('aria-label',label+' sync status');select.dataset.provider=provider;
              for(const [value,name] of Object.entries(readingStates)){const option=el('option','',name);option.value=value;select.append(option)}
              select.value=state;control.append(select);block.append(control);
              select.onchange=()=>saveStatus(f,provider,select.value,select);
            }else block.append(el('p','reading-provider-result',readingStates[state]));
          }
        }
      }
      if(r)readingLog.renderRecord(r,display,actions,item,g,providerBlocks);
      else if(d?.state==='identified'&&f?.kind==='book')actions.append(btn('Log reading',()=>readingLog.open({...d,captureDefault:true,captureIds:g.captures.map(c=>c.file.id)},{item,display,actions})));
      if(Object.keys(providerBlocks).length){const providers=el('div','archive-providers');providers.append(...disclosures);info.append(providers);}
      if(maintenance&&(r||d?.state==='identified'&&f?.kind==='book')&&identity.title&&identity.creator)actions.append(btn('Record provider metadata',()=>readingLog.openMetadata(g)));
      if(f){actions.append(btn('Edit details',()=>edit(f,d)),...(d?.state==='review'?[btn('Retry identification',()=>retry(f))]:[]));
        g.captures.forEach((c,i)=>{const originalLink=el('a','text-action',g.captures.length>1?'View photo '+(i+1):'View captured photo');originalLink.href='/api/media-archive-image?id='+encodeURIComponent(c.file.id);originalLink.target='_blank';originalLink.rel='noopener noreferrer';actions.append(originalLink);});
      }
      info.append(actions);item.append(info);return item;
    };
    const old=new Map([...grid.children].map(n=>[n.dataset.bookKey,n]));
    grid.replaceChildren(...visible.map(g=>makeNode(g,old)));
    const oldFilms=new Map([...filmGrid.children].map(n=>[n.dataset.bookKey,n]));
    filmGrid.replaceChildren(...films.map(g=>makeNode(g,oldFilms)));$('film-heading').hidden=!films.length;
    const held=groups.filter(g=>['storygraph','goodreads'].some(p=>['read','held_read','no_match','ambiguous'].includes(g.primary?.result?.details?.[p]))).length;
    $('archive-exceptions').hidden=!held;$('archive-exceptions').textContent=held?held+' book'+(held===1?' needs':'s need')+' your attention.':'';
  }
  async function refresh(){
    if(active())readingLog.refresh();
    if(!active()||loading)return;loading=true;const token=epoch;
    if(!files.length&&!uploading)status('Opening Media Archive…');
    try{
      const r=await call('',{});if(token!==epoch||!active())return;
      files=r.files||[];
      for(const f of files){const old=loaded.get(f.id);if(old&&(old.version!==f.version||old.hasDetails!==f.hasDetails||old.detailVersion!==(f.detailVersion||'')))loaded.delete(f.id)}
      if(!uploading)status(files.length?files.length+' '+(files.length===1?'capture':'captures'):'Nothing saved yet. Photograph a book or film to start.');
      render();
      const queue=files.filter(f=>f.hasDetails&&!loaded.has(f.id));
      for(let i=0;i<queue.length;i+=2){
        await Promise.all(queue.slice(i,i+2).map(async f=>{
          try{const d=await call('-details',{id:f.id});if(token===epoch&&active()&&d.details)loaded.set(f.id,{...d,version:f.version,hasDetails:true,detailVersion:d.detailVersion||f.detailVersion||''})}catch{}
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
  $('reading-month').onchange=e=>{selectedMonth=e.target.value;$('reading-search').value='';render()};
  $('reading-search').oninput=render;$('reading-clear-search').onclick=()=>{$('reading-search').value='';render()};$('archive-refresh').onclick=()=>{loaded.clear();refresh()};
  function edit(f,d){
    editing={file:f,detailVersion:loaded.get(f.id)?.detailVersion||f.detailVersion||''};$('archive-edit-title').value=d?.title||'';$('archive-edit-title').required=f.kind==='movie';$('archive-edit-creator').value=d?.creator||'';
    $('archive-edit-isbn').value=d?.isbn||'';$('archive-edit-year').value=d?.year||'';
    $('archive-isbn-label').hidden=f.kind!=='book';$('archive-year-label').hidden=f.kind!=='movie';
    $('archive-edit-status').textContent='';$('archive-edit-dialog').showModal();
  }
  async function saveStatus(f,provider,value,select){
    const token=epoch,previous=loaded.get(f.id);if(!previous?.details)return;
    const controls=select.closest('.archive-providers').querySelectorAll('select');controls.forEach(x=>x.disabled=true);
    try{
      const result=await call('-reading-status',{id:f.id,version:f.version,detailVersion:previous.detailVersion||f.detailVersion||'',provider,state:value});
      if(token===epoch&&active()){f.detailVersion=result.detailVersion||'';loaded.set(f.id,{...result,version:f.version,hasDetails:true});render();notify('Reading-list status saved.');}
    }catch(e){if(active()&&token===epoch){select.value=previous.details[provider]||'unverified';notify(e.message,true);loaded.delete(f.id);refresh()}}finally{controls.forEach(x=>x.disabled=false)}
  }
  $('archive-edit-close').onclick=()=>$('archive-edit-dialog').close();
  $('archive-edit-form').onsubmit=async e=>{
    e.preventDefault();if(!editing||!active())return;
    const {file:f,detailVersion}=editing,token=epoch;
    $('archive-edit-status').textContent='Saving…';
    try{
      const result=await call('-edit',{id:f.id,version:f.version,detailVersion,title:$('archive-edit-title').value,creator:$('archive-edit-creator').value,isbn:$('archive-edit-isbn').value,year:$('archive-edit-year').value});
      if(token!==epoch||!active())return;
      loaded.set(f.id,{...result,version:f.version,hasDetails:true});f.hasDetails=true;f.detailVersion=result.detailVersion||"";$('archive-edit-dialog').close();render();
    }catch(e){$('archive-edit-status').textContent=e.message}
  };
  async function retry(f){try{status('Identifying photograph…');await call('-retry',{id:f.id});loaded.delete(f.id);refresh()}catch(e){status(e.message)}}
  function stop(){clearInterval(poll);poll=null}
  function reset(){readingLog.reset();stop();epoch++;files=[];loaded.clear();limit=12;loading=false;uploading=false;editing=null;$('archive-entries').replaceChildren();$('film-entries').replaceChildren();$('reading-search').value='';selectedMonth=monthOf(new Date().toISOString());if($('archive-edit-dialog').open)$('archive-edit-dialog').close()}
  return {start(){stop();refresh();poll=setInterval(refresh,20000)},async reload(){loaded.clear();await refresh()},stop,reset};
}
