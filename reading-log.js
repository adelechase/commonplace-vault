const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
const labels={to_read:'Want to read',reading:'Currently reading',read:'Read',dnf:'Did not finish',paused:'Paused','':'No shelf change'};
const states={draft:'Draft',pending:'Queued for sync',synced:'Synced',partial:'Partially synced',needs_review:'Needs attention'};
const formatLabels={print:'Print',ebook:'Ebook',audiobook:'Audiobook'};
const providers={goodreads:'Goodreads',storygraph:'StoryGraph'};
const normalized=s=>String(s||'').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const sameWork=(a,b)=>!!(a.isbn&&a.isbn===b.isbn)||normalized(a.title)===normalized(b.title)&&normalized(a.creator)===normalized(b.creator)&&!!a.title&&!!a.creator;
function button(label,handler,cls='text-action'){const b=el('button',label,cls);b.type='button';b.onclick=handler;return b}
export function createReadingLog({call,active,notify}){
  let records=[],editing=null,loading=false,saving=false,epoch=0,revision=0,signature='';
  const form=$('reading-log-form'),dialog=$('reading-log-dialog'),resultDialog=$('reading-result-dialog');
  const status=s=>$('reading-log-status').textContent=s;
  const getField=name=>$('reading-'+name);
  function fill(r,name){getField(name).value=r?.[name]??''}
  function render(){
    if(!active())return;
    const current=JSON.stringify(records);if(current===signature)return;signature=current;
    const sorted=[...records].sort((a,b)=>Number(b.status==='reading')-Number(a.status==='reading')||String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const list=$('reading-log-entries');list.replaceChildren();
    for(const r of sorted){
      const item=el('article','','reading-log-entry');item.dataset.readingId=r.id;item.dataset.revision=r.revision;item.dataset.queued=String(r.queued);
      const main=el('div','','reading-log-summary');main.append(el('h3',r.title),el('p',r.creator+(r.isbn?' · '+r.isbn:''),'muted reading-book-identity'));
      const details=[labels[r.status],r.startDate?'Started '+r.startDate:'',r.finishDate?'Finished '+r.finishDate:'',...r.formats.map(f=>formatLabels[f.format]+(f.position!==null?' '+f.position+(f.unit==='percent'?'%':' '+f.unit):'')+(f.total!==null?' of '+f.total:'')),r.rating!==null?r.rating+' ★':'',r.goodreadsRating!==null?'Goodreads '+r.goodreadsRating+' ★':'',r.review?'Review saved':''].filter(Boolean);
      main.append(el('p',details.join(' · '),'reading-summary-line'));
      const results=el('div','','reading-results');for(const [p,label] of Object.entries(providers)){const s=r.providers[p];const span=el('p',label+': '+states[s.state]+(s.note?' — '+s.note:''),'reading-provider-result');span.dataset.provider=p;span.dataset.state=s.state;results.append(span);}
      main.append(results);item.append(main);
      const buttons=el('div','','reading-log-actions');buttons.append(button('Edit reading update',()=>open(r)));
      if(r.queued)buttons.append(button('Record sync result',()=>openResult(r)));
      item.append(buttons);list.append(item);
    }
  }
  async function refresh(){
    if(!active()||loading)return;const token=epoch,previous=revision;loading=true;
    try{const data=await call('-reading-log',{});if(token!==epoch||!active()||previous!==revision)return;records=data.records||[];status(records.length?records.length+' '+(records.length===1?'book':'books')+' in reading log':'No reading entries yet. Add a book or use a captured cover.');render();}
    catch(e){if(token===epoch&&active())status('Reading log unavailable: '+e.message)}finally{if(token===epoch)loading=false}
  }
  function open(r={}){
    if(saving)return;const found=records.find(x=>r.id===x.id||sameWork(x,r));const data=found||r;
    editing={id:found?.id||crypto.randomUUID(),revision:found?.revision||''};
    for(const name of ['title','creator','isbn','status','startDate','finishDate','rating','goodreadsRating','review'])fill(data,name);
    if(!found)getField('status').value='reading';
    for(const f of Object.keys(formatLabels)){
      const v=data.formats?.find(x=>x.format===f), box=$('reading-format-'+f);box.checked=!!v;
      $('reading-'+f+'-unit').value=v?.unit||'percent';$('reading-'+f+'-position').value=v?.position??'';$('reading-'+f+'-total').value=v?.total??'';$('reading-'+f+'-isbn').value=v?.isbn||'';toggleFormat(f);
    }
    $('reading-editor-status').textContent='';dialog.showModal();
  }
  function toggleFormat(f){
    const enabled=$('reading-format-'+f).checked;$('reading-fields-'+f).hidden=!enabled;
    for(const x of $('reading-fields-'+f).querySelectorAll('input,select'))x.disabled=!enabled;
    const percent=$('reading-'+f+'-unit').value==='percent';$('reading-'+f+'-total').disabled=!enabled||percent;$('reading-'+f+'-total-label').hidden=percent;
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
    if(body.rating&&!body.goodreadsRating&&Number.isInteger(Number(body.rating)))body.goodreadsRating=body.rating;
    body.formats=Object.keys(formatLabels).filter(f=>$('reading-format-'+f).checked).map(f=>({format:f,unit:$('reading-'+f+'-unit').value,position:$('reading-'+f+'-position').value,total:$('reading-'+f+'-total').disabled?'':$('reading-'+f+'-total').value,isbn:$('reading-'+f+'-isbn').value}));
    saving=true;const token=epoch;const controls=[...form.querySelectorAll('button')];controls.forEach(b=>b.disabled=true);$('reading-editor-status').textContent='Saving…';
    try{const data=await call('-reading-save',body);if(token!==epoch||!active())return;revision++;records=data.records;render();dialog.close();status(records.length+' '+(records.length===1?'book':'books')+' in reading log');notify(queue?'Saved. Queued for Goodreads and StoryGraph.':'Reading draft saved.')}
    catch(e){if(token===epoch)$('reading-editor-status').textContent=e.message+' Your entries remain here.'}
    finally{if(token===epoch){saving=false;controls.forEach(b=>b.disabled=false)}}
  };
  // Result recording is explicit, revision-bound and independent for each provider.
  $('reading-result-form').onsubmit=async e=>{
    e.preventDefault();const provider=e.submitter?.value;if(!providers[provider])return;
    const controls=[...$('reading-result-form').querySelectorAll('button')];controls.forEach(b=>b.disabled=true);
    const id=resultDialog.dataset.id,revision=resultDialog.dataset.revision;
    try{const data=await call('-reading-result',{id,revision,provider,state:$('reading-result-'+provider+'-state').value,note:$('reading-result-'+provider+'-note').value});revision++;records=data.records;render();resultDialog.close();notify(providers[provider]+' result saved.');}
    catch(e){$('reading-result-status').textContent=e.message;}finally{controls.forEach(b=>b.disabled=false)}
  };
  return {refresh,open,reset(){epoch++;loading=false;saving=false;editing=null;records=[];signature='';$('reading-log-entries').replaceChildren();if(dialog.open)dialog.close();if(resultDialog.open)resultDialog.close()}};
}
