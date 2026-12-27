// Local-only Markdown parser and serializer. Never enable arbitrary HTML,
// fetch remote images, or persist a copy of note content outside Drive.
import MarkdownIt from 'markdown-it';
import TurndownService from 'turndown';
import {gfm} from 'turndown-plugin-gfm';

export function splitNote(source){
  const text=String(source??'');
  const m=text.match(/^(\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$))/);
  const prefix=m?.[1]||(text.startsWith('\uFEFF')?'\uFEFF':'');
  return {prefix,body:text.slice(prefix.length),lineOffset:(prefix.match(/\n/g)||[]).length};
}
const md=new MarkdownIt({html:false,linkify:false,typographer:false,breaks:false});
const esc=md.utils.escapeHtml;
const atom=(raw,label,kind='wiki')=>'<span class="cp-atom" contenteditable="false" data-cp-kind="'+kind+'" data-cp-raw="'+esc(raw)+'">'+esc(label)+'</span>';
md.inline.ruler.before('link','cp_obsidian',function(state,silent){
  const source=state.src.slice(state.pos,state.posMax);
  let m=source.match(/^(!?\[\[([^\]\r\n]+)\]\])/);
  if(m){
    if(!silent){const t=state.push('cp_atom','span',0);t.content=m[1];t.meta={kind:m[1][0]==='!'?'embed':'wiki',label:m[2].split('|').pop()}}
    state.pos+=m[0].length;return true;
  }
  m=source.match(/^\[\^([^\]\r\n]+)\]/);
  if(m){if(!silent){const t=state.push('cp_atom','span',0);t.content=m[0];t.meta={kind:'reference',label:m[0]}}state.pos+=m[0].length;return true}
  m=source.match(/^(%%[^\r\n]*?%%|<!--[^\r\n]*?-->)/);
  if(m){if(!silent){const t=state.push('cp_atom','span',0);t.content=m[0];t.meta={kind:'comment',label:'Comment'}}state.pos+=m[0].length;return true}
  m=source.match(/^(==([^=\r\n]+)==|<u>([^\r\n]*?)<\/u>)/i);
  if(m){
    if(!silent){const t=state.push('cp_inline_format',m[2]!==undefined?'mark':'u',0);t.children=[];state.md.inline.parse(m[2]??m[3],state.md,state.env,t.children)}
    state.pos+=m[0].length;return true;
  }
  return false;
});
// Renderer rule is invoked with the complete token array and index.
md.renderer.rules.cp_atom=(ts,i)=>atom(ts[i].content,ts[i].meta.label,ts[i].meta.kind);
md.renderer.rules.cp_inline_format=(ts,i,options,env,self)=>'<'+ts[i].tag+'>'+self.renderInline(ts[i].children,options,env)+'</'+ts[i].tag+'>';
md.renderer.rules.cp_task=(ts,i)=>'<input class="cp-task-check" type="checkbox" contenteditable="false" data-cp-line="'+ts[i].meta.line+'"'+(ts[i].meta.checked?' checked':'')+'> ';
md.renderer.rules.image=(ts,i)=>{
  const t=ts[i],alt=t.content||'Image',src=t.attrGet('src')||'',title=t.attrGet('title');
  const raw='!['+alt.replace(/\]/g,'\\]')+'](<'+src.replace(/>/g,'%3E')+'>'+(title?' "'+title.replace(/"/g,'\\"')+'"':'')+')';
  return atom(raw,alt,'image');
};
const defaultLink=md.renderer.rules.link_open||((tokens,idx,options,env,self)=>self.renderToken(tokens,idx,options));
md.renderer.rules.link_open=(tokens,idx,options,env,self)=>{
  tokens[idx].attrSet('target','_blank');tokens[idx].attrSet('rel','noopener noreferrer');
  return defaultLink(tokens,idx,options,env,self);
};
function preparedBody(body){
  // Preserve common advanced Obsidian constructs as opaque editable-in-source
  // blocks, with their original text intact. Leave fenced code untouched.
  const lines=body.split(/\r?\n/),reserved=new Map();
  let fence=null;
  for(let i=0;i<lines.length;i++){
    const line=lines[i],fm=line.match(/^\s*([\x60~]{3,})/);
    if(fm){if(!fence)fence=fm[1];else if(fm[1][0]===fence[0]&&fm[1].length>=fence.length)fence=null;continue}
    if(fence)continue;
    // Callouts and multiline comments have no lossless ordinary rich-text
    // representation; reserve their raw Markdown instead of flattening it.
    let end=i;
    if(/^\s*>\s*\[![^\]]+\]/.test(line)){while(end+1<lines.length&&/^\s*>/.test(lines[end+1]))end++;}
    else if(/^\s*%%/.test(line)&&!line.trim().slice(2).includes('%%')){while(end+1<lines.length){end++;if(lines[end].includes('%%'))break}}
    else if(/^\s*\[\^[^\]]+\]:/.test(line)){while(end+1<lines.length&&/^\s{2,}\S/.test(lines[end+1]))end++}
    else if(/^\s*<(?!\/?u>)(?:[A-Za-z!/])/.test(line)){
      // Existing raw HTML never executes in Commonplace; retain source.
      while(end+1<lines.length&&lines[end+1].trim())end++;
    }
    else continue;
    const raw=lines.slice(i,end+1).join('\n');
    let marker='COMMONPLACERAW'+i+'X';
    while(body.includes(marker)||reserved.has(marker))marker+='X';
    reserved.set(marker,raw);lines[i]=marker;for(let j=i+1;j<=end;j++)lines[j]='';i=end;
  }
  return {body:lines.join('\n'),reserved};
}
export function renderNoteDOM(container,source){
  const parts=splitNote(source),prep=preparedBody(parts.body),env={};
  const tokens=md.parse(prep.body,env);
  const stack=[];
  for(let i=0;i<tokens.length;i++){
    const t=tokens[i];
    if(t.type==='list_item_open')stack.push(t);
    else if(t.type==='list_item_close')stack.pop();
    else if(t.type==='inline'&&stack.length&&tokens[i-1]?.type==='paragraph_open'&&tokens[i-2]?.type==='list_item_open'){
      const first=t.children?.[0],match=first?.type==='text'&&first.content.match(/^\[([ xX])\]\s+/);
      if(match){first.content=first.content.slice(match[0].length);const item=stack[stack.length-1];item.attrJoin('class','cp-task-item');
        const Task=first.constructor,box=new Task('cp_task','input',0);box.meta={checked:match[1]!==' ',line:(item.map?.[0]??0)+parts.lineOffset};t.children.unshift(box);}
    }
  }
  // markdown-it has html:false; our extra rules only emit escaped attributes
  // and a fixed allowlist of elements. No source HTML is passed through.
  const template=document.createElement('template');template.innerHTML=md.renderer.render(tokens,md.options,env);
  for(const p of template.content.querySelectorAll('p')){
    const raw=prep.reserved.get(p.textContent);
    if(raw===undefined)continue;
    const block=document.createElement('div');block.className='cp-raw-block';block.contentEditable='false';block.dataset.cpRaw=raw;
    const desc=document.createElement('span');desc.className='cp-raw-label';desc.textContent='Advanced Markdown · edit in Markdown mode';
    const pre=document.createElement('pre');pre.textContent=raw;block.append(desc,pre);p.replaceWith(block);
  }
  // A protected block adjacent to ordinary text can parse into a shared
  // paragraph. Replace any surviving marker in text nodes as well; never
  // allow a generated placeholder to reach the saved Markdown.
  const walker=document.createTreeWalker(template.content,NodeFilter.SHOW_TEXT),pending=[];
  let textNode;
  while(textNode=walker.nextNode())if(!textNode.parentElement?.closest('[data-cp-raw]')&&[...prep.reserved.keys()].some(k=>textNode.nodeValue.includes(k)))pending.push(textNode);
  for(const n of pending){
    let remainder=n.nodeValue;const fragment=document.createDocumentFragment();
    while(remainder){
      const match=[...prep.reserved.keys()].map(k=>[k,remainder.indexOf(k)]).filter(([,i])=>i>=0).sort((a,b)=>a[1]-b[1])[0];
      if(!match){fragment.append(document.createTextNode(remainder));break}
      const [key,i]=match;if(i)fragment.append(document.createTextNode(remainder.slice(0,i)));
      const block=document.createElement('span');block.className='cp-raw-block cp-raw-inline';block.contentEditable='false';block.dataset.cpRaw=prep.reserved.get(key);block.textContent=prep.reserved.get(key);fragment.append(block);remainder=remainder.slice(i+key.length);
    }
    n.replaceWith(fragment);
  }
  container.replaceChildren(template.content);
  return parts;
}
let converter;
function turndown(){
  if(converter)return converter;
  const t=new TurndownService({headingStyle:'atx',bulletListMarker:'-',codeBlockStyle:'fenced',emDelimiter:'*',strongDelimiter:'**',hr:'---'});
  t.use(gfm);
  t.addRule('commonplaceRaw',{filter:n=>n.nodeType===1&&n.hasAttribute('data-cp-raw'),replacement:(content,n)=>n.classList.contains('cp-raw-block')?'\n\n'+n.getAttribute('data-cp-raw')+'\n\n':n.getAttribute('data-cp-raw')});
  t.addRule('commonplaceHeading',{filter:n=>/^H[1-6]$/.test(n.nodeName),replacement:(content,n)=>{
    const level=Number(n.nodeName[1]),body=content.replace(/\n+/g,' ').trim();
    return '\n\n'+'#'.repeat(level)+' '+body+'\n\n';
  }});
  t.addRule('commonplaceUnderline',{filter:'u',replacement:c=>c?'<u>'+c+'</u>':''});
  t.addRule('commonplaceHighlight',{filter:'mark',replacement:c=>c?'=='+c+'==':''});
  t.addRule('commonplaceStrike',{filter:['s','strike','del'],replacement:c=>c?'~~'+c+'~~':''});
  t.addRule('commonplaceListItem',{filter:'li',replacement:(content,n)=>{const parent=n.parentNode,prefix=parent.nodeName==='OL'?String(Number(parent.getAttribute('start')||1)+Array.from(parent.children).indexOf(n))+'. ':'- ';const isParagraph=/\n$/.test(content);content=content.replace(/^\n+|\n+$/g,'').replace(/^\s*(\[[ xX]\])\s+/,'$1 ')+(isParagraph?'\n':'');return prefix+content.replace(/\n/g,'\n'+' '.repeat(prefix.length))+(n.nextElementSibling?'\n':'')}});
  t.addRule('commonplaceBarePre',{filter:n=>n.nodeName==='PRE'&&n.firstElementChild?.tagName!=='CODE',replacement:(_,n)=>{const code=n.textContent,fence='`'.repeat(Math.max(3,...[...code.matchAll(/^`{3,}/gm)].map(m=>m[0].length+1)));return '\n\n'+fence+'\n'+code.replace(/\n$/,'')+'\n'+fence+'\n\n'}});
  t.addRule('commonplaceTask',{filter:n=>n.nodeName==='INPUT'&&n.getAttribute('type')==='checkbox',replacement:(_,n)=>n.checked||n.hasAttribute('checked')?'[x] ':'[ ] '});
  // Chromium may produce DIV paragraphs during keyboard editing.
  t.addRule('commonplaceDiv',{filter:n=>n.nodeName==='DIV'&&!n.hasAttribute('data-cp-raw'),replacement:c=>'\n\n'+c+'\n\n'});
  converter=t;return t;
}
export function serializeNoteDOM(container,prefix=''){
  const copy=container.cloneNode(true);
  for(const [i,input] of [...container.querySelectorAll('input[type=checkbox]')].entries()){
    const other=copy.querySelectorAll('input[type=checkbox]')[i];
    if(other){other.checked=input.checked;other.toggleAttribute('checked',input.checked)}
  }
  const walker=document.createTreeWalker(copy,NodeFilter.SHOW_TEXT);let node;while(node=walker.nextNode())if(!node.parentElement?.closest('pre,code,[data-cp-raw]'))node.nodeValue=node.nodeValue.replace(/\u00a0/g,' ');
  // Disable external images including anything introduced by pasted content.
  for(const img of copy.querySelectorAll('img'))if(!img.closest('[data-cp-raw]'))img.replaceWith(document.createTextNode(img.alt||'Image'));
  const body=turndown().turndown(copy).trimEnd();
  return prefix+(prefix&&body&&!prefix.endsWith('\n')?'\n':'')+body+(body?'\n':'');
}
