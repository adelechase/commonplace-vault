import {renderNoteDOM,serializeNoteDOM} from './rich-markdown.js';
const $=id=>document.getElementById(id);
const escapeHTML=text=>String(text).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
function element(tag,content){const e=document.createElement(tag);if(content!==undefined)e.textContent=content;return e;}
export function createRichEditor({onChange,onAtom}){
  const host=$('rich-editor'),toolbar=$('rich-toolbar'),properties=$('rich-properties'),hint=$('rich-hint');
  let prefix='',selectionRange=null,locked=false,commanding=false,history=[],cursor=-1,lastInput=0,typing=false;
  const buttons=[...toolbar.querySelectorAll('button[data-command]')];
  const inside=n=>!!n&&(n===host||host.contains(n));
  function remember(){
    const sel=getSelection();if(sel?.rangeCount&&inside(sel.anchorNode)&&inside(sel.focusNode))selectionRange=sel.getRangeAt(0).cloneRange();
    updateToolbar();
  }
  function restore(){
    host.focus({preventScroll:true});const sel=getSelection();
    if(selectionRange&&inside(selectionRange.startContainer)&&inside(selectionRange.endContainer)){
      sel.removeAllRanges();sel.addRange(selectionRange);
    }else{const r=document.createRange();r.selectNodeContents(host);r.collapse(false);sel.removeAllRanges();sel.addRange(r)}
    return sel;
  }
  function currentBlock(){
    const sel=getSelection(),n=inside(sel?.anchorNode)?sel.anchorNode:selectionRange?.startContainer;
    const e=n?.nodeType===1?n:n?.parentElement;
    const block=e?.closest('h1,h2,h3,h4,h5,h6,p,div,li,blockquote,pre,td,th');
    return block&&block!==host&&inside(block)?block:null;
  }
  function currentHeading(){
    const b=currentBlock();return /^H[1-6]$/.test(b?.tagName||'')?Number(b.tagName[1]):0;
  }
  function updateToolbar(){
    const level=currentHeading();const h=$('rich-heading');
    h.title='Heading '+(level?'H'+level+' · next H'+(level===6?1:level+1):' · next H1');
    h.setAttribute('aria-label','Cycle heading level'+(level?', current H'+level:''));
    h.setAttribute('aria-pressed',String(level>0));$('rich-heading-level').textContent=level?'H'+level:'Body';
    for(const b of buttons){const cmd=b.dataset.command;if(['bold','italic','underline','strikeThrough','insertUnorderedList','insertOrderedList'].includes(cmd)){let pressed=false;try{pressed=document.queryCommandState(cmd)}catch{}b.setAttribute('aria-pressed',String(pressed))}}
    for(const b of buttons)b.disabled=locked||(b.dataset.command==='undo'&&cursor<=0)||(b.dataset.command==='redo'&&cursor>=history.length-1);
  }
  function render(text){
    const parts=renderNoteDOM(host,text);prefix=parts.prefix;
    if(!host.childNodes.length)host.append(element('p'));
    properties.hidden=!prefix.startsWith('---')&&!prefix.startsWith('\uFEFF---');
    if(!properties.hidden)$('rich-properties-source').textContent=prefix.trim();
    hint.textContent=host.querySelector('.cp-raw-block')?'Advanced Markdown blocks are preserved; use Markdown mode to edit them.':'';
    for(const node of host.querySelectorAll('[data-cp-kind="embed"]'))onAtom?.(node,node.dataset.cpRaw);
    selectionRange=null;updateToolbar();
  }
  function load(text){render(text);history=[text];cursor=0;lastInput=0;typing=false;updateToolbar()}
  function clear(){host.replaceChildren();$('rich-properties-source').textContent='';properties.hidden=true;hint.textContent='';prefix='';history=[];cursor=-1;selectionRange=null;typing=false;lastInput=0;updateToolbar()}
  function setReadOnly(value){locked=value;if(host.contentEditable!==String(!value))host.contentEditable=String(!value);for(const input of host.querySelectorAll('input[type=checkbox]'))input.disabled=value;updateToolbar()}
  function sync(kind='format'){
    if(locked)return;
    const text=serializeNoteDOM(host,prefix),now=Date.now();
    if(text!==history[cursor]){
      if(cursor<history.length-1){history.splice(cursor+1);typing=false}
      if(kind==='typing'&&typing&&now-lastInput<700&&cursor>0)history[cursor]=text;
      else{history.push(text);if(history.length>100)history.shift();cursor=history.length-1;}
      typing=kind==='typing';lastInput=now;
      onChange(text);
    }
    remember();
  }
  function undo(delta){const next=cursor+delta;if(next<0||next>=history.length)return;cursor=next;typing=false;render(history[cursor]);onChange(history[cursor]);restore();remember()}
  const native=(command,value=null)=>document.execCommand(command,false,value);
  function selectedText(){const sel=restore();return sel?.toString()||''}
  function wrap(tag){
    const sel=restore(),text=sel.toString();
    if(!text){hint.textContent='Select text to apply this formatting.';return false}
    const range=sel.getRangeAt(0),block=n=>(n.nodeType===1?n:n.parentElement)?.closest('p,li,h1,h2,h3,h4,h5,h6,td,th,div');
    if(block(range.startContainer)!==block(range.endContainer)){hint.textContent='Select text within one paragraph to apply this formatting.';return false}
    const existing=(sel.anchorNode?.nodeType===1?sel.anchorNode:sel.anchorNode?.parentElement)?.closest(tag);
    if(existing&&inside(existing)&&existing.textContent===text){
      const node=document.createTextNode(text);existing.replaceWith(node);range.selectNodeContents(node);
    }else{
      const node=element(tag);
      if(tag==='code'){range.deleteContents();node.textContent=text}
      else node.append(range.extractContents());
      range.insertNode(node);range.selectNodeContents(node);
    }
    sel.removeAllRanges();sel.addRange(range);return true;
  }
  function cycleHeading(){
    const level=currentHeading(),next=level===6?1:level+1,tag='h'+next;
    const old=currentBlock();native('formatBlock',tag);
    const sel=getSelection(),range=sel.rangeCount?sel.getRangeAt(0):null;
    // formatBlock operates on selected paragraphs, not arbitrary inline fragments.
    const headings=[...host.querySelectorAll(tag)].filter(n=>n===currentBlock()||n===old||range?.intersectsNode(n)&&(!range.collapsed||n.contains(sel.anchorNode)));
    for(const h of headings)delete h.dataset.cpLevel;
  }
  function checklist(){
    let b=currentBlock(),li=b?.closest('li');
    if(!li){native('insertUnorderedList');li=currentBlock()?.closest('li')}
    if(!li)return;
    const check=li.querySelector(':scope > input[type=checkbox]');
    if(check){check.remove();li.classList.remove('cp-task-item');return}
    const input=element('input');input.type='checkbox';input.contentEditable='false';input.className='cp-task-check';
    li.classList.add('cp-task-item');li.insertBefore(document.createTextNode(' '),li.firstChild);li.insertBefore(input,li.firstChild);
  }
  function link(){
    const text=selectedText();
    const raw=prompt('Enter a web link (https:// or http://):','https://');if(!raw)return;
    let url;try{url=new URL(raw);if(!['https:','http:'].includes(url.protocol))throw Error()}catch{hint.textContent='Enter a valid HTTP or HTTPS link.';return}
    restore();native('insertHTML','<a href="'+escapeHTML(url.href)+'">'+escapeHTML(text||url.href)+'</a>');
  }
  function wiki(){
    const text=selectedText(),raw=prompt('Link to an Obsidian note:',text);if(!raw)return;
    const clean=raw.trim();
    if(!clean||/[\[\]\r\n|]/.test(clean)){hint.textContent='Enter a valid note name or vault path.';return}
    restore();native('insertHTML','<span class="cp-atom" contenteditable="false" data-cp-kind="wiki" data-cp-raw="'+escapeHTML('[['+clean+']]')+'">'+escapeHTML(clean)+'</span> ');
  }
  function tableAction(command){
    if(command==='table'){native('insertHTML','<table><thead><tr><th>Heading</th><th>Heading</th></tr></thead><tbody><tr><td>Cell</td><td>Cell</td></tr></tbody></table><p><br></p>');return}
    const cell=currentBlock()?.closest('td,th'),table=cell?.closest('table');
    if(!table){hint.textContent='Select a table cell first.';return}
    if(command==='tableRow'){const row=element('tr');for(let i=0;i<cell.parentElement.cells.length;i++)row.append(element('td','Cell'));(table.tBodies[0]||table.appendChild(element('tbody'))).append(row)}
    else if(command==='tableColumn'){for(const row of table.rows)row.append(element(row.parentElement.tagName==='THEAD'?'th':'td',row.parentElement.tagName==='THEAD'?'Heading':'Cell'))}
  }
  function run(command){
    if(locked)return;
    if(command==='undo'||command==='redo'){undo(command==='undo'?-1:1);return}
    restore();commanding=true;typing=false;hint.textContent='';
    try{
      native('styleWithCSS',false);
      if(command==='heading')cycleHeading();
      else if(command==='paragraph')native('formatBlock','p');
      else if(command==='highlight')wrap('mark');
      else if(command==='inlineCode')wrap('code');
      else if(command==='codeBlock')native('formatBlock','pre');
      else if(command==='blockquote')native('formatBlock','blockquote');
      else if(command==='checklist')checklist();
      else if(command==='link')link();
      else if(command==='wiki')wiki();
      else if(['table','tableRow','tableColumn'].includes(command))tableAction(command);
      else native(command);
    }finally{commanding=false;sync('format')}
  }
  toolbar.addEventListener('pointerdown',e=>{if(e.target.closest('button'))e.preventDefault()});
  for(const b of buttons)b.addEventListener('click',()=>run(b.dataset.command));
  document.addEventListener('selectionchange',()=>{const sel=getSelection();if(inside(sel?.anchorNode)&&inside(sel?.focusNode))remember()});
  host.addEventListener('input',()=>{if(!commanding)sync('typing')});
  host.addEventListener('change',e=>{if(e.target.matches('input[type=checkbox]')){e.target.toggleAttribute('checked',e.target.checked);sync('format')}});
  host.addEventListener('paste',e=>{e.preventDefault();if(!locked){native('insertText',e.clipboardData.getData('text/plain'));sync('typing')}});
  host.addEventListener('drop',e=>e.preventDefault()); // never insert a dropped remote image or executable HTML
  host.addEventListener('click',e=>{if(e.target.closest('a'))e.preventDefault()});
  host.addEventListener('keydown',e=>{
    if(locked)return;
    if((e.ctrlKey||e.metaKey)&&!e.altKey){
      const command={b:'bold',i:'italic',u:'underline',z:e.shiftKey?'redo':'undo',y:'redo',k:'link'}[e.key.toLowerCase()];
      if(command){e.preventDefault();run(command)}
    }
  });
  return {load,clear,setReadOnly,focus:restore,run};
}
