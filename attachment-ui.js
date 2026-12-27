import {MAX_ATTACHMENT,fileType,validName,previewKind,formatSize,attachmentLink} from './attachments.js';
const $=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
export function createAttachmentUI({getStore,canInsert,insertLink,notify}){
  const dialog=$('attachments-dialog'),form=$('attachment-form'),preview=$('attachment-preview'),list=$('attachment-list');
  let files=[],draft=null,localURL=null,busy=false,partial=false;
  const status=message=>$('attachment-status').textContent=message;
  const error=message=>{$('attachment-error').textContent=message||'';$('attachment-error').hidden=!message};
  function setBusy(value){
    busy=value;
    for(const id of ['attachment-file','attachment-camera','attachment-name','attachment-upload','attachment-cancel','attachments-refresh','attachments-close','attachment-search'])$(id).disabled=value;
    for(const b of list.querySelectorAll('button'))b.disabled=value;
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
    clearDraft();clearPreview();files=[];list.replaceChildren();error(null);status('');dialog.close();
  }
  function selectFile(file){
    if(!file||busy)return;
    clearDraft();error(null);
    if(!fileType(file.name)){error('This file format is not supported. Choose a photo, PDF, EPUB, video or audio file.');return}
    if(!file.size||file.size>MAX_ATTACHMENT){error('Choose a nonempty file no larger than 25 MB.');return}
    draft=file;form.hidden=false;$('attachment-name').value=file.name;$('attachment-size').textContent=formatSize(file.size);
    if(previewKind(file.name)==='image'){
      localURL=URL.createObjectURL(file);const img=$('attachment-local-preview');
      img.src=localURL;img.hidden=false;img.onerror=()=>{img.hidden=true};
    }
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
  function show(f){
    if(busy)return;
    clearPreview();error(null);preview.hidden=false;
    const heading=node('h3',f.name);preview.append(heading);
    const url=getStore().attachmentURL(f.id),kind=previewKind(f.name);
    if(['image','video','audio'].includes(kind)){
      const media=node(kind==='image'?'img':kind);media.src=url;
      if(kind==='image')media.alt=f.name;
      else{media.controls=true;media.preload='metadata';if(kind==='video')media.playsInline=true}
      media.addEventListener('error',()=>{if(preview.contains(media))preview.append(node('p','Preview unavailable in this browser. Use Download to open the original.','muted'))},{once:true});
      preview.append(media);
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
        const insert=node('button','Insert link in note','primary');insert.type='button';
        insert.onclick=()=>{if(draft&&!confirm('Discard the selected file?'))return;close(true);insertLink(link)};actions.append(insert);
      }
    }
    preview.append(actions);heading.scrollIntoView({block:'nearest'});
  }
  async function load(target){
    if(busy)return;
    setBusy(true);error(null);status('Loading attachments…');
    try{const result=await getStore().attachments();files=result.files;partial=result.partial;status(files.length+' supported '+(files.length===1?'file':'files')+(partial?' · Partial listing; more files may exist.':'')+'.');render();}
    catch(e){error(e.message);status('Could not refresh the library.');}
    finally{setBusy(false)}
    if(target){const wanted=target.toLowerCase(),matches=files.filter(f=>f.path.toLowerCase()===wanted||f.name.toLowerCase()===wanted);if(matches.length===1)show(matches[0]);else error(matches.length?'Multiple files match this link. Search to choose one.':'Attachment not found in the available listing.')}
  }
  async function open(target){
    if(!getStore()?.attachments)return;
    if(!dialog.open){clearDraft();clearPreview();$('attachment-search').value='';dialog.showModal()}
    await load(target);
  }
  $('attachments-close').onclick=()=>close();
  dialog.addEventListener('cancel',e=>{e.preventDefault();close()});
  $('attachments-refresh').onclick=()=>load();
  $('attachment-search').oninput=render;
  $('attachment-file').onchange=e=>selectFile(e.target.files[0]);
  $('attachment-camera').onchange=e=>selectFile(e.target.files[0]);
  $('attachment-cancel').onclick=()=>{clearDraft();error(null)};
  form.onsubmit=async e=>{
    e.preventDefault();if(!draft||busy)return;
    const name=$('attachment-name').value.trim();
    if(!validName(name)||fileType(name)!==fileType(draft.name)){error('Use a valid name with the original file extension.');return}
    error(null);setBusy(true);status('Uploading to Google Drive…');$('attachment-upload').textContent='Uploading…';
    let saved;
    try{saved=await getStore().uploadAttachment(name,draft);clearDraft();files=[saved,...files.filter(f=>f.id!==saved.id)];$('attachment-search').value='';render();status('Uploaded '+saved.name+' to 10 Attachments.');}
    catch(e){error(e.message+' The selected file is retained.');status('Upload not confirmed.')}
    finally{setBusy(false);$('attachment-upload').textContent='Upload'}
    if(saved)show(saved);
  };
  return {open,close,dirty:()=>dialog.open&&!!draft};
}
