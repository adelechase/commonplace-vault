import {sameBook} from './book-stream.js?v=46';
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
const labels={to_read:'Want to read',reading:'Currently reading',read:'Read',dnf:'Did not finish',paused:'Paused','':'No shelf change'};
const states={draft:'Draft',pending:'Queued for sync',synced:'Synced',partial:'Partially synced',needs_review:'Needs attention'};
const formatLabels={print:'Print',ebook:'Ebook',audiobook:'Audiobook'};
const providers={goodreads:'Goodreads',storygraph:'StoryGraph'};
const tagText=v=>(Array.isArray(v)?v:[]).join(', ');
const tagKey=v=>v.normalize('NFKC').toLowerCase();
const uniqueTags=values=>[...new Map(values.filter(v=>typeof v==='string'&&v.trim()).map(v=>[tagKey(v),v])).values()];
const matchKey=v=>tagKey(v).replace(/[-_ ]+/g,' ');
export const tagSuggestions=(records,query,used=[],vocabulary=[])=>uniqueTags([...vocabulary,...records.flatMap(r=>[...(r.tags?.commonplace||[]),...(r.tags?.goodreads||[]),...(r.tags?.storygraph||[]),...(r.metadata?.goodreads?.personalTags||[]),...(r.metadata?.storygraph?.personalTags||[])])])
  .filter(t=>matchKey(t).startsWith(matchKey(query))&&!used.some(u=>tagKey(u)===tagKey(t))).sort((a,b)=>a.localeCompare(b,undefined,{sensitivity:'base'})).slice(0,12);
export function sharedProgress(record){
  if(record.progressPercent!=null)return record.progressPercent;
  const values=[...new Set((record.formats||[]).filter(f=>f.unit==='percent'&&f.position!=null).map(f=>f.position))];
  return values.length===1?values[0]:null;
}
export function selectedFormats(previous,print,audio){
  const picked=[];
  if(print){const old=(previous||[]).filter(f=>f.format==='print'||f.format==='ebook');picked.push(...(old.length?old:[{format:'print',unit:'percent',position:null,total:null,isbn:''}]));}
  if(audio){const old=(previous||[]).find(f=>f.format==='audiobook');picked.push(old||{format:'audiobook',unit:'percent',position:null,total:null,isbn:''});}
  return picked;
}
const metaFields=p=>['title','creator','url','cover','rating','ratings','reviews','personalTags',...(p==='storygraph'?['appeal']:['genres'])];
function button(label,handler,cls='text-action'){const b=el('button',label,cls);b.type='button';b.onclick=handler;return b}
export function createReadingLog({call,active,notify,onChange,maintenance=false}){
  let records=[],vocabulary=[],editing=null,original=null,loading=false,saving=false,epoch=0,revision=0,signature='',editTarget=null;
  const form=$('reading-log-form'),dialog=$('reading-log-dialog'),resultDialog=$('reading-result-dialog');
  const status=s=>$('reading-log-status').textContent=s;
  const getField=name=>$('reading-'+name);
  function fill(r,name){getField(name).value=r?.[name]??''}
  function render(){if(active())onChange?.()}
  function renderRecord(r,main,buttons,item,group,providerBlocks){
    item.dataset.readingId=r.id;item.dataset.revision=r.revision;item.dataset.queued=String(r.queued);item.dataset.reviewReady=String(r.status==='read'&&r.reviewFinished===true&&r.queued);
    const formats=[...new Set((r.formats||[]).map(f=>f.format==='audiobook'?'Audio':f.format==='ebook'?'Ebook':'Print'))];
    const progress=r.progressPercent;
    const formatDetail=progress!=null?[formats.join(' + '),progress+'% complete']: (r.formats||[]).map(f=>formatLabels[f.format]+(f.position!=null?' '+f.position+(f.unit==='percent'?'%':f.format==='audiobook'?' min listened':' '+f.unit):'')+(f.format!=='audiobook'&&f.total!=null?' of '+f.total:''));
    const ratingDetail=r.rating===r.goodreadsRating&&r.rating!=null?['My rating '+r.rating+' ★']:[r.rating!=null?'My StoryGraph '+r.rating+' ★':'',r.goodreadsRating!=null?'My Goodreads '+r.goodreadsRating+' ★':''];
    if(r.status)main.append(el('p',labels[r.status],'reading-book-status'));
    const details=[r.startDate?'Started '+r.startDate:'',r.finishDate?'Finished '+r.finishDate:'',...formatDetail,...ratingDetail,r.review?(r.reviewFinished?'Review marked finished':'Private review notes saved'):''].filter(Boolean);
    if(details.length)main.append(el('p',details.join(' · '),'reading-summary-line'));
    if(r.tags?.commonplace?.length)main.append(el('p','My tags: '+tagText(r.tags.commonplace),'reading-tag-line'));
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
    buttons.append(button('Edit reading update',()=>open({...r,captureIds:group?.captures.map(c=>c.file.id)||r.captureIds||[],captureDefault:!!group?.primary},{item,display:main,actions:buttons})));
    if(r.queued)buttons.append(button('Record sync result',()=>openResult(r)));
  }
  async function refresh(){
    if(!active()||loading)return;const token=epoch,previous=revision;loading=true;
    try{const data=await call('-reading-log',{});if(token!==epoch||!active()||previous!==revision)return;records=data.records||[];vocabulary=data.vocabulary||[];if(editing&&document.activeElement===tagInput)updateSuggestions();render();}
    catch(e){if(token===epoch&&active())status('Reading log unavailable: '+e.message)}finally{if(token===epoch)loading=false}
  }
  function open(r={},target=null){
    if(saving||editing)return;const found=records.find(x=>r.id===x.id||sameBook(x,r));const data=found||r;
    editing={id:found?.id||crypto.randomUUID(),revision:found?.revision||'',captureIds:[...new Set([...(found?.captureIds||[]),...(r.captureIds||[])])]};
    original=data;
    for(const name of ['title','creator','isbn','status','startDate','finishDate','review'])fill(data,name);
    if(!found||!found.status)getField('status').value=r.captureDefault?'to_read':(found?.status||'reading');
    const previous=$('reading-legacy-provider-request');
    const prior=data.tags?.commonplace??uniqueTags([...(data.tags?.goodreads||[]),...(data.tags?.storygraph||[])]);
    $('reading-tags-both').value=tagText(prior);hideSuggestions();
    setRating(String(data.rating??data.goodreadsRating??''));
    // An already queued legacy record may have separate provider values. Only expose
    // those exact stored requests to the authenticated maintenance sync, not the editor.
    if(previous){
      previous.hidden=!maintenance||!found?.queued;
      if(!previous.hidden){
        $('reading-request-goodreads-rating').textContent=data.goodreadsRating??'';
        $('reading-request-storygraph-rating').textContent=data.rating??'';
        $('reading-request-goodreads-tags').textContent=tagText(data.tags?.goodreads);
        $('reading-request-storygraph-tags').textContent=tagText(data.tags?.storygraph);
        $('reading-request-progress').textContent=data.progressPercent??'';
      }
    }
    $('reading-review-finished').checked=data.status==='read'&&data.reviewFinished===true;syncReviewGate();
    $('reading-format-print').checked=(data.formats||[]).some(f=>f.format==='print'||f.format==='ebook');
    $('reading-format-audiobook').checked=(data.formats||[]).some(f=>f.format==='audiobook');
    $('reading-progress').value=sharedProgress(data)??'';
    const legacy=(data.formats||[]).filter(f=>f.position!=null&&(f.unit!=='percent'||sharedProgress(data)==null));
    const legacyNotice=$('reading-legacy-progress');
    legacyNotice.hidden=!legacy.length||data.progressPercent!=null;
    legacyNotice.textContent=legacy.length?'Previous progress: '+legacy.map(f=>formatLabels[f.format]+' '+f.position+(f.unit==='minutes'?' min':f.unit==='pages'?' pages':'%')).join(' · ')+'. Enter a percentage when ready.':'';
    $('reading-editor-status').textContent='';
    editTarget=target;
    $('reading-editor-heading').hidden=!!target;
    if(target){
      target.item.classList.add('is-editing');
      target.display.hidden=true;target.actions.hidden=true;
      target.display.after(dialog);
    }else $('reading-editor-home').append(dialog);
    dialog.hidden=false;
    for(const id of ['reading-month','reading-search','reading-clear-search','reading-log-new','archive-refresh'])$(id).disabled=true;
    dialog.scrollIntoView?.({block:'nearest'});
    getField('status').focus?.({preventScroll:true});
  }
  function closeEditor(shouldRender=true){
    if(editTarget){
      editTarget.item.classList.remove('is-editing');
      editTarget.display.hidden=false;editTarget.actions.hidden=false;
    }
    dialog.hidden=true;$('reading-editor-home').append(dialog);
    for(const id of ['reading-month','reading-search','reading-clear-search','reading-log-new','archive-refresh'])$(id).disabled=false;
    editing=null;original=null;editTarget=null;hideSuggestions();
    if(shouldRender)render();
  }
  function syncReviewGate(){const b=$('reading-review-finished');b.disabled=getField('status').value!=='read'||!getField('review').value.trim();if(b.disabled)b.checked=false;}
  getField('status').onchange=syncReviewGate;getField('review').oninput=()=>{$('reading-review-finished').checked=false;syncReviewGate()};
  const stars=$('reading-stars');
  function setRating(value){
    const n=Number(value)||0;getField('rating').value=n?String(n):'';
    stars.setAttribute?.('aria-valuenow',String(n));stars.setAttribute?.('aria-valuetext',n?n+' stars':'Not rated');
    [...stars.querySelectorAll('.rating-star')].forEach((star,i)=>star.style.setProperty('--fill',Math.max(0,Math.min(1,n-i))*100+'%'));
    $('reading-rating-value').textContent=n?n+' / 5':'Not rated';
  }
  stars.onclick=e=>{const b=e.target?.closest?.('[data-rating]');if(b)setRating(b.dataset.rating)};
  stars.onkeydown=e=>{const n=Number(getField('rating').value)||0;const v={ArrowRight:n+.25,ArrowUp:n+.25,ArrowLeft:n-.25,ArrowDown:n-.25,Home:.25,End:5}[e.key];if(v!==undefined){e.preventDefault();setRating(Math.max(.25,Math.min(5,v)))}};
  $('reading-rating-clear').onclick=()=>setRating('');
  const tagInput=$('reading-tags-both'),suggestionList=$('reading-tag-suggestions');let suggestions=[],selectedSuggestion=-1,blurTimer=null;
  function hideSuggestions(){clearTimeout(blurTimer);suggestions=[];selectedSuggestion=-1;suggestionList.hidden=true;suggestionList.replaceChildren?.();tagInput.setAttribute?.('aria-expanded','false');tagInput.removeAttribute?.('aria-activedescendant');}
  function currentToken(){
    const value=tagInput.value,caret=tagInput.selectionStart??value.length;
    const start=value.lastIndexOf(',',Math.max(-1,caret-1))+1;const end=value.indexOf(',',caret);
    return {start,end:end<0?value.length:end,query:value.slice(start,caret).trim(),used:[...value.slice(0,start).split(','),...(end<0?[]:value.slice(end+1).split(','))].map(t=>t.trim()).filter(Boolean)};
  }
  function commitTag(){
    if(selectedSuggestion<0||!suggestions[selectedSuggestion])return;
    const {start,end}=currentToken(),value=tagInput.value;
    const prefix=value.slice(0,start),tail=value.slice(end);
    const insertion=(start?' ':'')+suggestions[selectedSuggestion];
    const suffix=tail||', ';
    tagInput.value=prefix+insertion+suffix;
    const caret=prefix.length+insertion.length+(tail?1:2);tagInput.setSelectionRange?.(caret,caret);hideSuggestions();
  }
  function setSelected(index){
    selectedSuggestion=index;
    [...suggestionList.children].forEach((n,i)=>n.setAttribute?.('aria-selected',String(i===index)));
    if(index>=0){tagInput.setAttribute?.('aria-activedescendant','reading-tag-option-'+index);suggestionList.children[index]?.scrollIntoView?.({block:'nearest'});}
  }
  function updateSuggestions(){
    const {query,used}=currentToken();if(!query){hideSuggestions();return}
    suggestions=tagSuggestions(records,query,used,vocabulary);selectedSuggestion=-1;
    suggestionList.replaceChildren?.(...suggestions.map((t,i)=>{const li=el('li',t);li.id='reading-tag-option-'+i;li.setAttribute('role','option');li.setAttribute('aria-selected','false');li.onpointerdown=e=>{clearTimeout(blurTimer);e.preventDefault()};li.onmousedown=e=>e.preventDefault();li.onclick=()=>{setSelected(i);commitTag();tagInput.focus()};return li;}));
    suggestionList.hidden=!suggestions.length;tagInput.setAttribute?.('aria-expanded',String(!!suggestions.length));tagInput.removeAttribute?.('aria-activedescendant');
  }
  tagInput.oninput=updateSuggestions;tagInput.oncompositionend=updateSuggestions;
  tagInput.onfocus=()=>{clearTimeout(blurTimer);updateSuggestions()};
  // A mobile browser may blur the field before dispatching the option click.
  tagInput.onblur=()=>{clearTimeout(blurTimer);blurTimer=setTimeout(hideSuggestions,300)};

  tagInput.onkeydown=e=>{if(e.key==='Escape'&&!suggestionList.hidden){e.preventDefault();e.stopPropagation();hideSuggestions();return}
    if(!suggestions.length)return;
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setSelected(selectedSuggestion<0?(e.key==='ArrowDown'?0:suggestions.length-1):(selectedSuggestion+(e.key==='ArrowDown'?1:-1)+suggestions.length)%suggestions.length);}
    if((e.key==='Tab'&&!e.shiftKey||e.key==='Enter')&&suggestions.length&&!e.isComposing){e.preventDefault();if(selectedSuggestion<0)setSelected(0);commitTag();}
  };
  function openResult(r){
    $('reading-result-title').textContent=r.title;
    resultDialog.dataset.id=r.id;resultDialog.dataset.revision=r.revision;
    for(const p of Object.keys(providers)){ $('reading-result-'+p+'-state').value=r.providers[p].state;$('reading-result-'+p+'-note').value=r.providers[p].note; }
    $('reading-result-status').textContent='';resultDialog.showModal();
  }
  $('reading-log-new').onclick=()=>open();$('reading-log-close').onclick=()=>{if(!saving)closeEditor()};$('reading-result-close').onclick=()=>resultDialog.close();
  form.onsubmit=async e=>{
    e.preventDefault();if(!editing||saving||!active())return;
    const queue=e.submitter?.value==='sync',body={...editing,queue};
    for(const name of ['title','creator','isbn','status','startDate','finishDate','review'])body[name]=getField(name).value;
    const rating=getField('rating').value;
    body.rating=rating;
    body.goodreadsRating=rating;
    const common=tagInput.value;
    body.tags={commonplace:common,goodreads:common,storygraph:common};
    body.reviewFinished=body.status==='read'&&$('reading-review-finished').checked;
    body.progressPercent=$('reading-progress').value;
    body.formats=selectedFormats(original?.formats,$('reading-format-print').checked,$('reading-format-audiobook').checked);
    saving=true;const token=epoch;const controls=[...form.querySelectorAll('button')];controls.forEach(b=>b.disabled=true);$('reading-editor-status').textContent='Saving…';
    try{const data=await call('-reading-save',body);if(token!==epoch||!active())return;revision++;records=data.records;vocabulary=data.vocabulary||vocabulary;closeEditor();notify(queue?'Saved. Queued for Goodreads and StoryGraph.':'Reading draft saved.')}
    catch(e){if(token===epoch)$('reading-editor-status').textContent=e.message+' Your entries remain here.'}
    finally{if(token===epoch){saving=false;controls.forEach(b=>b.disabled=false)}}
  };
  // Result recording is explicit, revision-bound and independent for each provider.
  $('reading-result-form').onsubmit=async e=>{
    e.preventDefault();const provider=e.submitter?.value;if(!providers[provider])return;
    const controls=[...$('reading-result-form').querySelectorAll('button')];controls.forEach(b=>b.disabled=true);
    const id=resultDialog.dataset.id,recordRevision=resultDialog.dataset.revision;
    try{const data=await call('-reading-result',{id,revision:recordRevision,provider,state:$('reading-result-'+provider+'-state').value,note:$('reading-result-'+provider+'-note').value});revision++;records=data.records;vocabulary=data.vocabulary||vocabulary;render();resultDialog.close();notify(providers[provider]+' result saved.');}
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
    try{const data=await call('-reading-metadata',body);if(token!==epoch||!active())return;revision++;records=data.records;vocabulary=data.vocabulary||vocabulary;const r=records.find(x=>x.id===body.id||sameBook(x,{title:body.bookTitle,creator:body.bookCreator,isbn:body.isbn}));metadataEditing.id=r.id;metadataEditing.revision=r.revision;render();$('book-metadata-status').textContent=providers[p]+' information saved.';notify(providers[p]+' information saved.');}
    catch(e){if(token===epoch)$('book-metadata-status').textContent=e.message;}finally{if(token===epoch){saving=false;buttons.forEach(b=>b.disabled=false)}}
  };
  $('reading-vocabulary-panel').hidden=!maintenance;
  $('reading-wake-test').hidden=!maintenance;
  $('reading-wake-test').onclick=async()=>{
    if(!maintenance||!active())return;const b=$('reading-wake-test');b.disabled=true;
    try{const r=await call('-reading-wake-test',{test:true});if(!r.delivered)throw Error('Notification not confirmed.');notify('Test notification delivered. No book information changed.');}
    catch(e){notify(e.message);}finally{b.disabled=false;}
  };
  $('reading-vocabulary-form').onsubmit=async e=>{
    e.preventDefault();if(!maintenance||!active()||saving||editing)return;
    const input=$('reading-vocabulary-input'),message=$('reading-vocabulary-status');
    const tags=input.value.trim();if(!tags)return;
    saving=true;const token=epoch;message.textContent='Saving suggestions…';
    try{const data=await call('-reading-tags',{tags});if(token!==epoch||!active())return;revision++;records=data.records;vocabulary=data.vocabulary||[];input.value='';message.textContent=vocabulary.length+' previous tags available for autocomplete.';render();}
    catch(e){if(token===epoch)message.textContent=e.message;}
    finally{if(token===epoch)saving=false;}
  };
  return {refresh,open,renderRecord,openMetadata,isEditing:()=>!!editing,getRecords:()=>records,reset(){epoch++;loading=false;saving=false;closeEditor(false);records=[];vocabulary=[];signature='';closeMetadata();if(resultDialog.open)resultDialog.close()}};
}
