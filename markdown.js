// Safe read-mode rendering shares the local rich Markdown parser.
import {renderNoteDOM} from './rich-markdown.js';
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
export function renderMarkdown(container,body,onLink,onTask,onEmbed){
  const parts=renderNoteDOM(container,body);
  if(parts.prefix.startsWith('---')||parts.prefix.startsWith('\uFEFF---')){
    const d=el('details');d.className='property-list';const lines=parts.prefix.trim().split(/\r?\n/);
    d.append(el('summary','Properties'),el('pre',lines.slice(1,-1).join('\n')));container.prepend(d)
  }
  for(const atom of container.querySelectorAll('.cp-atom')){
    const raw=atom.dataset.cpRaw||'',kind=atom.dataset.cpKind;
    if(kind==='comment'){atom.remove();continue}
    if(kind==='wiki'||kind==='embed'){
      const value=raw.replace(/^!?\[\[/,'').replace(/\]\]$/,'');const [dest,label]=value.split('|');
      const embedded=kind==='embed'&&onEmbed?.(dest,label);
      if(embedded)atom.replaceWith(embedded);else{
        const b=el('button',label||dest);b.type='button';b.className='wikilink';b.onclick=()=>onLink(dest);atom.replaceWith(b)
      }
    }
  }
  for(const a of container.querySelectorAll('a')){a.onclick=e=>{try{if(!['http:','https:','mailto:'].includes(new URL(a.getAttribute('href')).protocol))e.preventDefault()}catch{e.preventDefault()}}}
  for(const input of container.querySelectorAll('input.cp-task-check')){
    input.setAttribute('aria-label','Mark task complete');
    input.onchange=()=>onTask(Number(input.dataset.cpLine),input.checked);
  }
}
