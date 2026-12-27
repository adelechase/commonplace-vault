// Render a deliberately limited, safe Markdown subset using DOM nodes, never raw HTML.
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
function inline(node,text,onLink,onEmbed) {
  const pattern=/!?\[\[([^\]]+)\]\]|\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*/g;
  let last=0;
  for(const m of text.matchAll(pattern)){
    node.append(document.createTextNode(text.slice(last,m.index)));
    if(m[1]){const [dest,label]=m[1].split('|');const embedded=m[0].startsWith('!')&&onEmbed?.(dest,label);if(embedded)node.append(embedded);else{const b=el('button',label||dest);b.type='button';b.className='wikilink';b.onclick=()=>onLink(dest);node.append(b)}}
    else if(m[2]){let safe;try{const u=new URL(m[3]);if(['https:','http:'].includes(u.protocol))safe=u.href}catch{}if(safe){const a=el('a',m[2]);a.href=safe;a.target='_blank';a.rel='noopener noreferrer';node.append(a)}else node.append(document.createTextNode(m[0]))}
    else if(m[4])node.append(el('strong',m[4]));
    else if(m[5])node.append(el('code',m[5]));
    else if(m[6])node.append(el('em',m[6]));
    last=m.index+m[0].length;
  }
  node.append(document.createTextNode(text.slice(last)));
}
export function renderMarkdown(container,body,onLink,onTask,onEmbed){
  container.replaceChildren();
  const lines=body.split(/\r?\n/);
  let i=0,list=null;
  if(lines[0]==='---'){
    const end=lines.indexOf('---',1);
    if(end>0){const d=el('details');d.className='property-list';d.append(el('summary','Properties'),el('pre',lines.slice(1,end).join('\n')));container.append(d);i=end+1}
  }
  for(;i<lines.length;i++){
    const line=lines[i];let m;
    if(/^\s*```/.test(line)){list=null;const content=[];while(++i<lines.length&&!/^\s*```/.test(lines[i]))content.push(lines[i]);container.append(el('pre',content.join('\n')));continue}
    if((m=line.match(/^\s*[-*] \[([ xX])\] (.*)$/))){list=null;const label=el('label');label.className='task-line';const input=el('input');input.type='checkbox';input.checked=m[1]!==' ';const idx=i;input.onchange=()=>onTask(idx,input.checked);const span=el('span');inline(span,m[2],onLink,onEmbed);label.append(input,span);container.append(label);continue}
    if((m=line.match(/^\s*(?:[-*]|(\d+)\.) (.*)$/))){const type=m[1]?'ol':'ul';if(!list||list.tagName.toLowerCase()!==type){list=el(type);container.append(list)}const li=el('li');inline(li,m[2],onLink,onEmbed);list.append(li);continue}
    list=null;
    if(!line.trim())continue;
    let n;
    if((m=line.match(/^(#{1,6})\s+(.+)$/))){n=el('h'+m[1].length);inline(n,m[2],onLink,onEmbed)}
    else if((m=line.match(/^>\s?(.*)$/))){n=el('blockquote');inline(n,m[1],onLink,onEmbed)}
    else if(/^---+$/.test(line))n=el('hr');
    else{n=el('p');inline(n,line,onLink,onEmbed)}
    container.append(n);
  }
}
