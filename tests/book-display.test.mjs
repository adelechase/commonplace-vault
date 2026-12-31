import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createMediaArchive} from '../media-archive.js';
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
test('book information is not a dialog and maintenance panel begins hidden',()=>{
  assert.doesNotMatch(html,/<dialog id="book-metadata-dialog"/);
  assert.match(html,/<section id="book-metadata-dialog" hidden /);
});
test('one read-only source block per service, with no duplicate confirmed tags or source links',async()=>{
  const nodes=new Map();
  const node=(tag='')=>({tag,dataset:{},value:'',textContent:'',className:'',hidden:false,children:[],querySelectorAll(){return []},append(...children){this.children.push(...children)},replaceChildren(...children){this.children=children},setAttribute(k,v){this[k]=v},showModal(){this.open=true},close(){this.open=false}});
  const walk=n=>[n,...n.children.flatMap(walk)];
  globalThis.document={getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)},createElement:node};
  globalThis.location={search:''};
  try{
    const now=new Date().toISOString();
    const n=id=>document.getElementById(id);
    n('book-metadata-dialog').hidden=true;
    const provider={state:'draft',note:''};
    const record={id:'book1',title:'The Example',creator:'An Author',revision:'r1',status:'',updatedAt:now,queued:false,captureIds:['capture'],formats:[],providers:{goodreads:provider,storygraph:provider},tags:{goodreads:['Mystery','Unread tag']},metadata:{goodreads:{title:'The Example',creator:'An Author',url:'https://www.goodreads.com/book/show/123',cover:'https://i.gr-assets.com/sample.jpg',rating:4.2,ratings:12345,reviews:321,genres:['Mystery'],personalTags:['Mystery'],checkedAt:now},storygraph:{title:'The Example',creator:'An Author',url:'https://app.thestorygraph.com/books/example',rating:4.15,appeal:'Moods: tense',checkedAt:now}}};
    const details={title:'The Example',creator:'An Author',state:'identified',goodreads:'added',storygraph:'added'};
    const call=async (path,body)=>{
      if(path==='media-archive')return {files:[{id:'capture',kind:'book',modifiedTime:now,version:'1',hasDetails:true,detailVersion:'1'}]};
      if(path==='media-archive-details')return {details,detailVersion:'1',goodreadsURL:'https://www.goodreads.com/search?q=example',storygraphURL:'https://app.thestorygraph.com/browse?search_term=example'};
      if(path==='media-archive-reading-log')return {records:[record]};
      throw Error(path);
    };
    const archive=createMediaArchive({getStore:()=>({call}),notify:()=>{}});await archive.reload();
    const grid=n('archive-entries'),all=walk(grid);
    assert.equal(grid.children.length,1);
    const links=all.filter(x=>x.tag==='a'&&/Goodreads|StoryGraph/.test(x.textContent));
    assert.deepEqual(links.map(x=>x.textContent),['Open StoryGraph','Open Goodreads']);
    assert.deepEqual(links.map(x=>x.href),['https://app.thestorygraph.com/books/example','https://www.goodreads.com/book/show/123']);
    assert.equal(all.filter(x=>x.tag==='details').length,2);
    assert.ok(all.filter(x=>x.tag==='details').every(x=>!x.open));
    assert.deepEqual(all.filter(x=>x.tag==='summary').map(x=>x.textContent),['StoryGraph','Goodreads']);
    assert.equal(all.filter(x=>x.tag==='h2'&&x.textContent==='The Example').length,1);
    assert.equal(all.filter(x=>x.textContent==='An Author').length,1);
    assert.equal(all.filter(x=>x.tag==='img').length,1);
    assert.ok(all.some(x=>x.textContent.includes('12,345 ratings')));
    assert.ok(all.some(x=>x.textContent==='Moods: tense'));
    assert.ok(all.some(x=>x.textContent==='My tags: Mystery'));
    assert.ok(all.some(x=>x.textContent==='Tags to add: Unread tag'));
    assert.ok(!all.some(x=>x.tag==='select'||/^(Book information|Record provider metadata)$/.test(x.textContent)));
    assert.equal(n('book-metadata-dialog').hidden,true);
    archive.stop();
    // The authenticated sync worker can still record source data, without showing a modal.
    nodes.clear();globalThis.location.search='?provider-sync=1';
    n('book-metadata-dialog').hidden=true;
    const maintenance=createMediaArchive({getStore:()=>({call}),notify:()=>{}});await maintenance.reload();
    const maintenanceNodes=walk(n('archive-entries'));
    const update=maintenanceNodes.find(x=>x.textContent==='Record provider metadata');
    assert.ok(update);assert.ok(maintenanceNodes.filter(x=>x.tag==='details').every(x=>x.open));assert.equal(maintenanceNodes.filter(x=>x.tag==='select').length,2);
    update.onclick();assert.equal(n('book-metadata-dialog').hidden,false);
    assert.equal(n('metadata-goodreads-url').value,record.metadata.goodreads.url);
    n('book-metadata-close').onclick();assert.equal(n('book-metadata-dialog').hidden,true);
    maintenance.stop();
  }finally{delete globalThis.document;delete globalThis.location}
});
