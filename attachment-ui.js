import {MAX_ATTACHMENT,fileType,validName,previewKind,formatSize,attachmentLink} from './attachments.js';
import {makeLocationEditor} from './photo-metadata.js';
const $=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
export function createAttachmentUI({getStore,canInsert,insertLink,attachFile,notify,onUpload,onSimilar}){
  const dialog=$('attachments-dialog'),form=$('attachment-form'),preview=$('attachment-preview'),list=$('attachment-list');
  let files=[],draft=null,localURL=null,busy=false,partial=false,noteTitle=null,direct=false;
  const status=message=>$('attachment-status').textContent=message;
  const error=message=>{$('attachment-error').textContent=message||'';$('attachment-error').hidden=!message};
  function setBusy(value){
    busy=value;
    for(const id of ['attachment-file','attachment-camera','attachment-name','attachment-upload','attachment-cancel','attachments-refresh','attachments-close','attachment-search'])$(id).disabled=value;
    for(const b of [...list.querySelectorAll('button'),...preview.querySelectorAll('button')])b.disabled=value;
  }
  function clearPreview(){
    for(const m of preview.querySelectorAll('video,audio')){m.pause();m.removeAttribute('src');m.load()}
    preview.replaceChildren();preview.hidden=true;
  }
  function clearDraft(){
    draft=null;form.hidden=true;$('attachment-file').value='';$('attachment-camera').value='';$('attachment-name').value='';
    $('attachment-local-preview').hidden=true;$('attachment-local-preview').removeAttribute('src');
    if(localURL){URL.revokeObjectURL(localURL);localURL=null}
  }
  function close(force=false){
    if(busy&&!force)return;
    if(draft&&!force&&!confirm('Discard the selected file?'))return;
    clearDraft();clearPreview();files=[];list.replaceChildren();error(null);status('');dialog.close();noteTitle=null;direct=false;dialog.classList.remove('direct-preview');
  }
  async function selectFile(file,camera=false){
    if(!file||busy)return;
    clearDraft();error(null);
    let name=file.name;
    if(!fileType(name)&&camera){const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','image/heif':'heif','image/avif':'avif'}[file.type];if(ext)name='Photo.'+ext;}
    if(!fileType(name)){error('This file format is not supported. Choose a photo, PDF, EPUB, video or audio file.');return}
    if(!file.size||file.size>MAX_ATTACHMENT){error('Choose a nonempty file no larger than 25 MB.');return}
    draft={file,type:fileType(name)};form.hidden=false;
    if(camera)name='Photo '+new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomUUID().slice(0,8)+'.'+name.split('.').pop().toLowerCase();
    if(!validName(name))name=name.replace(/[\\/\u0000-\u001f\u007f\[\]#|]/g,'-').replace(/^\.+/,'').trim().slice(-180);
    $('attachment-name').value=name;$('attachment-size').textContent=formatSize(file.size);
    if(previewKind(name)==='image'){
      localURL=URL.createObjectURL(file);const img=$('attachment-local-preview');
      img.src=localURL;img.hidden=false;img.onerror=()=>{img.hidden=true};
    }
    // The camera's acceptance action is the save action; behavior is explicit in the label.
    if((camera||noteTitle)&&validName(name))await performUpload();
    else if(camera||noteTitle){status('Confirm the filename, then upload.');form.scrollIntoView({block:'nearest'});}
    else form.scrollIntoView({block:'nearest'});
  }
  function render(){
    list.replaceChildren();
    const q=$('attachment-search').value.trim().toLowerCase(),matches=files.filter(f=>f.path.toLowerCase().includes(q));
    if(!matches.length){list.append(node('p',q?'No matching files.':'No supported attachments found.','muted'));return}
    for(const f of matches){
      const b=node('button',undefined,'attachment-row');b.type='button';
      const info=node('span',undefined,'attachment-info'),title=node('strong',f.name),sub=node('span',[previewKind(f.name)==='download'?f.name.split('.').pop().toUpperCase():previewKind(f.name),formatSize(f.size),f.path.split('/').slice(1,-1).join('/')].filter(Boolean).join(' · '),'muted');
      info.append(title,sub);b.append(info,node('span','›','today-chevron'));b.onclick=()=>show(f);b.disabled=busy;list.append(b);
    }
  }
  function photoDetails(f){
    const panel=node('details',undefined,'photo-ai-details'),summary=node('summary','Search information'),content=node('div');
    panel.append(summary,content);
    const store=getStore(),photo={id:f.id,version:String(f.version)};
    if(typeof store?.call!=='function')return null;
    let loaded=false;
    panel.addEventListener('toggle',async()=>{
      if(!panel.open||loaded)return;
      content.textContent='Checking photo index…';
      try{
        const r=await store.call('photo-ai-detail',{photo});
        if(!panel.isConnected)return;
        content.replaceChildren();
        if(!r.indexed){content.append(node('p',r.state==='unsupported'?'This format or size is unsupported by automatic indexing.':'This photograph has not been indexed yet.','muted'));return}
        loaded=true;
        const form=node('form',undefined,'photo-ai-edit'),desc=node('textarea'),ocr=node('textarea'),tag=node('input');
        desc.maxLength=3000;desc.value=r.description||'';desc.rows=3;
        ocr.maxLength=6000;ocr.value=r.ocr||'';ocr.rows=3;
        tag.maxLength=2100;tag.value=(r.tags||[]).join(', ');
        function field(title,input){const label=node('label',title);label.append(input);form.append(label);}
        field('Description',desc);field('Visible text',ocr);field('Tags (comma separated)',tag);
        const save=node('button','Save corrections','secondary');save.type='submit';
        const similar=node('button','Find similar photos','secondary');similar.type='button';similar.onclick=()=>onSimilar?.(f);
        const message=node('p',r.manual?'Your corrected information':'AI-generated: verify and correct as needed.','muted');message.setAttribute('role','status');
        form.append(save,similar,message);content.append(form);
        form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{
          await store.call('photo-ai-edit',{photo,description:desc.value,ocr:ocr.value,tags:tag.value.split(',').map(t=>t.trim()).filter(Boolean)});
          message.textContent='Saved. Your corrections are searchable.';
        }catch(e){message.textContent=e.message}finally{save.disabled=false}};
      }catch(e){content.textContent=e.message;}
    });
    return panel;
  }
  function show(f){
    if(busy)return;
    clearPreview();error(null);preview.hidden=false;
    const heading=node('h3',direct&&previewKind(f.name)==='image'?'Photograph':f.name);if(!direct||previewKind(f.name)!=="image")preview.append(heading);
    const url=getStore().attachmentURL(f.id),kind=previewKind(f.name);
    if(['image','video','audio'].includes(kind)){
      const media=node(kind==='image'?'img':kind);
      if(kind==='image'){
        media.alt='Photograph';
        const loading=node('p','Loading photograph…','photo-preview-loading muted');
        preview.append(loading,media);
        media.addEventListener('load',()=>loading.remove(),{once:true});
        media.addEventListener('error',()=>{loading.remove();if(preview.contains(media)){media.hidden=true;preview.append(node('p','This photograph could not be displayed. Use Download to open the original.','muted'))}},{once:true});
        media.src=url;
        preview.append(makeLocationEditor(f,url));const aiDetails=photoDetails(f);if(aiDetails)preview.append(aiDetails);
      }else{
        media.controls=true;media.preload='metadata';if(kind==='video')media.playsInline=true;
        media.addEventListener('error',()=>{if(preview.contains(media))preview.append(node('p','Preview unavailable in this browser. Use Download to open the original.','muted'))},{once:true});
        media.src=url;preview.append(media);
      }
    }else if(kind==='pdf')preview.append(node('p','Open the PDF in your browser or download it to your PDF reader.','muted'));
    else preview.append(node('p','Download to open in a compatible reader or app.','muted'));
    const actions=node('div',undefined,'attachment-preview-actions');
    if(kind==='pdf'){
      const open=node('a','Open PDF','secondary');open.href=url;open.target='_blank';open.rel='noopener noreferrer';actions.append(open);
    }
    const download=node('a','Download','secondary');download.href=getStore().attachmentURL(f.id,true);download.download=f.name;actions.append(download);
    if(!/[\[\]#|\u0000-\u001f]/.test(f.path)){
      const link=attachmentLink(f.path);
      const copy=node('button','Copy Obsidian link','secondary');copy.type='button';
      copy.onclick=async()=>{try{await navigator.clipboard.writeText(link);notify('Obsidian link copied.')}catch{const input=node('input');input.value=link;input.readOnly=true;input.setAttribute('aria-label','Obsidian link');preview.append(input);input.select();status('Copy the selected link.')}};
      actions.append(copy);
      if(canInsert()){
        const insert=node('button',noteTitle?'Attach to this note':'Insert link in note','primary');insert.type='button';
        insert.onclick=async()=>{if(draft&&!confirm('Discard the selected file?'))return;const contextual=!!noteTitle;close(true);if(contextual)await attachFile(f);else insertLink(link)};actions.append(insert);
      }
    }
    preview.append(actions);if(!direct)heading.scrollIntoView({block:'nearest'});
  }
  async function load(target){
    if(busy)return;
    setBusy(true);error(null);status('Loading attachments…');
    try{const result=await getStore().attachments();files=result.files;partial=result.partial;status(files.length+' supported '+(files.length===1?'file':'files')+(partial?' · Partial listing; more files may exist.':'')+'.');render();}
    catch(e){error(e.message);status('Could not refresh the library.');}
    finally{setBusy(false)}
    if(target){const wanted=target.toLowerCase(),matches=files.filter(f=>f.path.toLowerCase()===wanted||f.name.toLowerCase()===wanted);if(matches.length===1)show(matches[0]);else error(matches.length?'Multiple files match this link. Search to choose one.':'Attachment not found in the available listing.')}
  }
  function openFile(file){
    if(!getStore()?.attachments||!file?.id||!file?.name||!file?.path||busy)return;
    if(dialog.open){if(draft)return;clearPreview();}
    clearDraft();error(null);status('');noteTitle=null;direct=true;
    files=[file];list.replaceChildren();$('attachment-search').value='';
    dialog.classList.add('direct-preview');
    $('attachments-heading').textContent=previewKind(file.name)==='image'?'Photograph':'Attachment';
    if(!dialog.open)dialog.showModal();
    // The selected attachment is already indexed by the authenticated vault.
    // Render it now; the content endpoint independently rechecks authorization.
    show(file);dialog.scrollTop=0;
  }
  async function open(target,forNote=null){
    if(!getStore()?.attachments)return;
    if(!dialog.open){direct=false;dialog.classList.remove('direct-preview');clearDraft();clearPreview();$('attachment-search').value='';noteTitle=forNote;
      $('attachments-heading').textContent=noteTitle?'Attach media':'Attachments';
      $('attachment-context').textContent=noteTitle?'Attaching to: '+noteTitle:'Photos, documents, video and audio in 10 Attachments.';
      $('camera-label').textContent=noteTitle?'Take & attach photo':'Take & save photo';
      $('file-label').textContent=noteTitle?'Choose & attach file':'Choose file';
      $('attachment-instructions').textContent=noteTitle?'Accept a photo or choose a file to upload and attach it automatically. You can also attach an existing file below. Up to 25 MB.':'Photos upload automatically after you accept them; other files require Upload. Up to 25 MB. Photos are indexed for private search in the background.';
      dialog.showModal()}
    await load(target);
  }
  $('attachments-close').onclick=()=>close();
  dialog.addEventListener('cancel',e=>{e.preventDefault();close()});
  $('attachments-refresh').onclick=()=>load();
  $('attachment-search').oninput=render;
  $('attachment-file').onchange=e=>selectFile(e.target.files[0]);
  $('attachment-camera').onchange=e=>selectFile(e.target.files[0],true);
  $('attachment-cancel').onclick=()=>{clearDraft();error(null)};
  form.onsubmit=e=>{e.preventDefault();performUpload()};
  async function performUpload(){
    if(!draft||busy)return;
    const name=$('attachment-name').value.trim();
    if(!validName(name)||fileType(name)!==draft.type){error('Use a valid name with the original file extension.');return}
    error(null);setBusy(true);status('Uploading to cloud storage…');$('attachment-upload').textContent='Uploading…';
    let saved;
    try{saved=await getStore().uploadAttachment(name,draft.file);onUpload?.(saved);clearDraft();files=[saved,...files.filter(f=>f.id!==saved.id)];$('attachment-search').value='';render();status('Uploaded '+saved.name+' to 10 Attachments.');}
    catch(e){error(e.message+' The selected file is retained.');status('Upload not confirmed.')}
    finally{setBusy(false);$('attachment-upload').textContent='Upload'}
    if(saved&&noteTitle){close(true);await attachFile(saved)}
    else if(saved)show(saved);
  }
  return {open,openFile,close,dirty:()=>dialog.open&&!!draft};
}
