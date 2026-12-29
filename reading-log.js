import {sameBook} from './book-stream.js?v=41';
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
const labels={to_read:'Want to read',reading:'Currently reading',read:'Read',dnf:'Did not finish',paused:'Paused','':'No shelf change'};
const states={draft:'Draft',pending:'Queued for sync',synced:'Synced',partial:'Partially synced',needs_review:'Needs attention'};
const formatLabels={print:'Print',ebook:'Ebook',audiobook:'Audiobook'};
const providers={goodreads:'Goodreads',storygraph:'StoryGraph'};
const tagText=v=>(Array.isArray(v)?v:[]).join(', ');
const metaFields=p=>['title','creator','url','cover','rating','ratings','reviews','personalTags',...(p==='storygraph'?['appeal']:['genres'])];
function button(label,handler,cls='text-action'){const b=el('button',label,cls);b.type='button';b.onclick=handler;return b}
export function createReadingLog({call,active,notify,onChange,maintenance=false}){
  let records=[],editing=null,loading=false,saving=false,epoch=0,revision=0,signature='';
  const form=$('reading-log-form'),dialog=$('reading-log-dialog'),resultDialog=$('reading-result-dialog');
  const status=s=>$('reading-log-status').textContent=s;
  const getField=name=>$('reading-'+name);
  function fill(r,name){getField(name).value=r?.[name]??''}
  function render(){if(active())onChange?.()}
  function renderRecord(r,main,buttons,item,group,providerBlocks){
    item.dataset.readingId=r.id;item.dataset.revision=r.revision;item.dataset.queued=String(r.queued);item.dataset.reviewReady=String(r.status==='read'&&r.reviewFinished===true&&r.queued);
    const details=[r.status?labels[r.status]:'',r.startDate?'Started '+r.startDate:'',r.finishDate?'Finished '+r.finishDate:'',...(r.formats||[]).map(f=>formatLabels[f.format]+(f.position!=null?' '+f.position+(f.unit==='percent'?'%':f.format==='audiobook'?' min listened':' '+f.unit):'')+(f.format!=='audiobook'&&f.total!=null?' of '+f.total:'')),r.rating!=null?'My StoryGraph '+r.rating+' ★':'',r.goodreadsRating!=null?'My Goodreads '+r.goodreadsRating+' ★':'',r.review?(r.reviewFinished?'Review marked finished':'Private review notes saved'):''].filter(Boolean);
    if(details.length)main.append(el('p',details.join(' · '),'reading-summary-line'));
    const results=el('div','','reading-results');
    for(const [p,label] of Object.entries(providers)){
      const confirmed=new Set((r.metadata?.[p]?.personalTags||[]).map(t=>t.normalize('NFKC').toLowerCase()));
      const outstanding=(r.tags?.[p]||[]).filter(t=>!confirmed.has(t.normalize('NFKC').toLowerCase()));
      const block=providerBlocks?.[p];
      if(outstanding.length)(block||main).append(el('p',(block?'Tags to add: ':'My '+label+' tags to add: ')+tagText(outstanding),'reading-tag-line'));
      if(r.queued||Object.values(r.providers||{}).some(s=>s.state!=='draft')){
        const s=r.providers[p],text=states[s.state]+(s.note?' — '+s.note:'');
        const span=el('p',(block?'':label+': ')+text,'reading-provider-result');span.dataset.provider=p;span.dataset.state=s.state;if(block)span.setAttribute('aria-label',label+': '+text);(block||results).append(span);
      }
    }
    if(!providerBlocks&&results.children.length)main.append(results);
    buttons.append(button('Edit reading update',()=>open({...r,captureIds:group?.captures.map(c=>c.file.id)||r.captureIds||[],captureDefault:!!group?.primary})));
    if(r.queued)buttons.append(button('Record sync result',()=>openResult(r)));
  }
  async function refresh(){
    if(!active()||loading)return;const token=epoch,previous=revision;loading=true;
    try{const data=await call('-reading-log',{});if(token!==epoch||!active()||previous!==revision)return;records=data.records||[];render();}
    catch(e){if(token===epoch&&active())status('Reading log unavailable: '+e.message)}finally{if(token===epoch)loading=false}
  }
  function open(r={}){
    if(saving)return;const found=records.find(x=>r.id===x.id||sameBook(x,r));const data=found||r;
    editing={id:found?.id||crypto.randomUUID(),revision:found?.revision||'',captureIds:[...new Set([...(found?.captureIds||[]),...(r.captureIds||[])])]};
    for(const name of ['title','creator','isbn','status','startDate','finishDate','rating','goodreadsRating','review'])fill(data,name);
    if(!found||!found.status)getField('status').value=r.captureDefault?'to_read':(found?.status||'reading');
    $('reading-tags-both').value='';for(const p of Object.keys(providers))$('reading-tags-'+p).value=tagText(data.tags?.[p]);
    $('reading-review-finished').checked=data.status==='read'&&data.reviewFinished===true;syncReviewGate();
    for(const f of Object.keys(formatLabels)){
      const v=data.formats?.find(x=>x.format===f), box=$('reading-format-'+f);box.checked=!!v;
      $('reading-'+f+'-unit').value=v?.unit||(f==='audiobook'?'minutes':'percent');$('reading-'+f+'-position').value=v?.position??'';if(f!=='audiobook')$('reading-'+f+'-total').value=v?.total??'';$('reading-'+f+'-isbn').value=v?.isbn||'';toggleFormat(f);
    }
    $('reading-editor-status').textContent='';dialog.showModal();
  }
  function syncReviewGate(){const b=$('reading-review-finished');b.disabled=getField('status').value!=='read'||!getField('review').value.trim();if(b.disabled)b.checked=false;}
  getField('status').onchange=syncReviewGate;getField('review').oninput=()=>{$('reading-review-finished').checked=false;syncReviewGate()};
  function toggleFormat(f){
    const enabled=$('reading-format-'+f).checked;$('reading-fields-'+f).hidden=!enabled;
    for(const x of $('reading-fields-'+f).querySelectorAll('input,select'))x.disabled=!enabled;
    const percent=$('reading-'+f+'-unit').value==='percent';
    if(f==='audiobook'){$('reading-audiobook-position-label').textContent=percent?'Percent listened':'Minutes listened';$('reading-audiobook-position').inputMode=percent?'decimal':'numeric';}
    else{$('reading-'+f+'-total').disabled=!enabled||percent;$('reading-'+f+'-total-label').hidden=percent;}
    $('reading-'+f+'-position').max=percent?'100':'100000';$('reading-'+f+'-position').step=percent?'.01':'1';
  }
  for(const f of Object.keys(formatLabels)){ $('reading-format-'+f).onchange=()=>toggleFormat(f);$('reading-'+f+'-unit').onchange=()=>toggleFormat(f);}
  function openResult(r){
    $('reading-result-title').textContent=r.title;
    resultDialog.dataset.id=r.id;resultDialog.dataset.revision=r.revision;
    for(const p of Object.keys(providers)){ $('reading-result-'+p+'-state').value=r.providers[p].state;$('reading-result-'+p+'-note').value=r.providers[p].note; }
    $('reading-result-status').textContent='';resultDialog.showModal();
  }
  $('reading-log-new').onclick=()=>open();$('reading-log-close').onclick=()=>{if(!saving)dialog.close()};$('reading-result-close').onclick=()=>resultDialog.close();
  form.onsubmit=async e=>{
    e.preventDefault();if(!editing||saving||!active())return;
    const queue=e.submitter?.value==='sync',body={...editing,queue};
    for(const name of ['title','creator','isbn','status','startDate','finishDate','rating','goodreadsRating','review'])body[name]=getField(name).value;
    const common=$('reading-tags-both').value;body.tags=Object.fromEntries(Object.keys(providers).map(p=>[p,[common,$('reading-tags-'+p).value].filter(Boolean).join(', ')]));
    body.reviewFinished=body.status==='read'&&$('reading-review-finished').checked;
    if(body.rating&&!body.goodreadsRating&&Number.isInteger(Number(body.rating)))body.goodreadsRating=body.rating;
    body.formats=Object.keys(formatLabels).filter(f=>$('reading-format-'+f).checked).map(f=>({format:f,unit:$('reading-'+f+'-unit').value,position:$('reading-'+f+'-position').value,total:f==='audiobook'||$('reading-'+f+'-total').disabled?'':$('reading-'+f+'-total').value,isbn:$('reading-'+f+'-isbn').value}));
    saving=true;const token=epoch;const controls=[...form.querySelectorAll('button')];controls.forEach(b=>b.disabled=true);$('reading-editor-status').textContent='Saving…';
    try{const data=await call('-reading-save',body);if(token!==epoch||!active())return;revision++;records=data.records;render();dialog.close();notify(queue?'Saved. Queued for Goodreads and StoryGraph.':'Reading draft saved.')}
    catch(e){if(token===epoch)$('reading-editor-status').textContent=e.message+' Your entries remain here.'}
    finally{if(token===epoch){saving=false;controls.forEach(b=>b.disabled=false)}}
  };
  // Result recording is explicit, revision-bound and independent for each provider.
  $('reading-result-form').onsubmit=async e=>{
    e.preventDefault();const provider=e.submitter?.value;if(!providers[provider])return;
    const controls=[...$('reading-result-form').querySelectorAll('button')];controls.forEach(b=>b.disabled=true);
    const id=resultDialog.dataset.id,recordRevision=resultDialog.dataset.revision;
    try{const data=await call('-reading-result',{id,revision:recordRevision,provider,state:$('reading-result-'+provider+'-state').value,note:$('reading-result-'+provider+'-note').value});revision++;records=data.records;render();resultDialog.close();notify(providers[provider]+' result saved.');}
    catch(e){$('reading-result-status').textContent=e.message;}finally{controls.forEach(b=>b.disabled=false)}
  };
  let metadataEditing=null;
  const md=$('book-metadata-dialog');
  const closeMetadata=()=>{md.hidden=true;metadataEditing=null};
  function openMetadata(group){
    if(!maintenance||!active()||saving)return;const r=group.record,d=r||group.identity;
    metadataEditing={id:r?.id||crypto.randomUUID(),revision:r?.revision||'',bookTitle:d.title,bookCreator:d.creator,isbn:d.isbn||'',updatedAt:group.updatedAt,captureIds:group.captures.map(c=>c.file.id)};
    $('book-metadata-title').textContent=d.title;
    for(const p of Object.keys(providers))for(const f of metaFields(p)){const v=r?.metadata?.[p]?.[f];$('metadata-'+p+'-'+f).value=(Array.isArray(v)?tagText(v):v)??(f==='title'?d.title:f==='creator'?d.creator:'');}
    $('book-metadata-status').textContent='';md.hidden=false;md.scrollIntoView?.({block:'start'});
  }
  $('book-metadata-close').onclick=closeMetadata;
  $('book-metadata-form').onsubmit=async e=>{
    e.preventDefault();const p=e.submitter?.value;if(!maintenance||!active()||!metadataEditing||!providers[p]||saving)return;
    const body={...metadataEditing,provider:p};
    for(const f of metaFields(p))body[f]=$('metadata-'+p+'-'+f).value;
    if(!body.personalTags.trim())body.personalTags=null;
    saving=true;const token=epoch;const buttons=[...$('book-metadata-form').querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);$('book-metadata-status').textContent='Saving…';
    try{const data=await call('-reading-metadata',body);if(token!==epoch||!active())return;revision++;records=data.records;const r=records.find(x=>x.id===body.id||sameBook(x,{title:body.bookTitle,creator:body.bookCreator,isbn:body.isbn}));metadataEditing.id=r.id;metadataEditing.revision=r.revision;render();$('book-metadata-status').textContent=providers[p]+' information saved.';notify(providers[p]+' information saved.');}
    catch(e){if(token===epoch)$('book-metadata-status').textContent=e.message;}finally{if(token===epoch){saving=false;buttons.forEach(b=>b.disabled=false)}}
  };
  return {refresh,open,renderRecord,openMetadata,getRecords:()=>records,reset(){epoch++;loading=false;saving=false;editing=null;records=[];signature='';closeMetadata();if(dialog.open)dialog.close();if(resultDialog.open)resultDialog.close()}};
}
