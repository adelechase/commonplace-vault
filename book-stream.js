// Pure work identity and chronology shared by the browser and Worker.
const norm=s=>String(s||'').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export function workISBN(x){
 const s=String(x||'').replace(/[\s-]/g,'').toUpperCase();
 if(/^\d{9}[\dX]$/.test(s)&&[...s].reduce((n,c,i)=>n+(c==='X'?10:Number(c))*(10-i),0)%11===0){
   const base='978'+s.slice(0,9);return base+(10-[...base].reduce((n,c,i)=>n+Number(c)*(i%2?3:1),0)%10)%10;
 }
 return /^97[89]\d{10}$/.test(s)&&[...s].reduce((n,c,i)=>n+Number(c)*(i%2?3:1),0)%10===0?s:'';
}
export function sameBook(a,b){
 const one=workISBN(a?.isbn),two=workISBN(b?.isbn);
 const variants=x=>[x,...Object.values(x?.metadata||{})].filter(v=>norm(v?.title)&&norm(v?.creator));
 return !!(one&&one===two)||variants(a).some(x=>variants(b).some(y=>norm(x.title)===norm(y.title)&&norm(x.creator)===norm(y.creator)));
}
export function monthOf(value){
 if(!value||!Number.isFinite(Date.parse(value)))return '';
 return new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',timeZone:'America/New_York'}).formatToParts(new Date(value)).filter(x=>['year','month'].includes(x.type)).sort((a,b)=>b.type.localeCompare(a.type)).map(x=>x.value).join('-');
}
export function bookStream(records, captures){
 const groups=[];
 for(const r of records){
   let group=groups.find(g=>sameBook(g.identity,r));
   if(!group){group={identity:r,record:r,captures:[],updatedAt:r.updatedAt||''};groups.push(group);}
   else if((r.updatedAt||'')>group.updatedAt){group.record=r;group.identity=r;group.updatedAt=r.updatedAt||'';}
 }
 for(const c of captures){
   const d=c.result?.details;
   let group=c.file.kind==='book'&&d?.state==='identified'&&groups.find(g=>g.record?.captureIds?.includes(c.file.id)||sameBook(g.identity,d));
   if(!group){group={identity:d||{},record:null,captures:[],updatedAt:''};groups.push(group);}
   group.captures.push(c);
   const t=c.result?.details?.updatedAt||c.file.modifiedTime||'';
   if(t>group.updatedAt)group.updatedAt=t;
 }
 for(const g of groups){
  g.captures.sort((a,b)=>String(b.file.modifiedTime).localeCompare(String(a.file.modifiedTime)));
  // Prefer a verified capture when duplicate photos have already been processed.
  const resolved=g.captures.find(c=>['storygraph','goodreads'].some(p=>['added','existing','read','held_read','no_match','ambiguous'].includes(c.result?.details?.[p])));
  g.primary=resolved||g.captures[0]||null;g.key=g.record?.id||g.primary?.file.id;g.month=monthOf(g.updatedAt);
 }
 return groups.sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt))||String(a.key).localeCompare(String(b.key)));
}
export function searchStream(groups,query){
 const words=String(query||'').toLowerCase().trim().split(/\s+/).filter(Boolean);
 return groups.filter(g=>{const d=g.identity;const text=[d.title,d.creator,d.isbn,g.record?.metadata?.goodreads?.title,g.record?.metadata?.storygraph?.title,...(g.record?.metadata?.goodreads?.genres||[]),...(g.record?.metadata?.goodreads?.personalTags||[]),...(g.record?.metadata?.storygraph?.personalTags||[]),...(g.record?.tags?.commonplace||[]),...(g.record?.tags?.goodreads||[]),...(g.record?.tags?.storygraph||[]),...g.captures.flatMap(c=>[c.result?.details?.title,c.result?.details?.creator,c.result?.details?.isbn])].filter(Boolean).join(' ').toLowerCase();return words.every(w=>text.includes(w));});
}
