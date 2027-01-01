import test from 'node:test';
import assert from 'node:assert/strict';
import {createReadingLog,tagSuggestions,sharedProgress,selectedFormats} from '../reading-log.js';

test('successful result saves use the record revision and update the local refresh generation',async()=>{
  const elements=new Map();
  const node=()=>({dataset:{},value:'',textContent:'',open:false,disabled:false,children:[],querySelectorAll(){return []},append(...children){this.children.push(...children)},close(){this.open=false},showModal(){this.open=true}});
  globalThis.document={getElementById(id){if(!elements.has(id))elements.set(id,node());return elements.get(id)},createElement(){return node()}};
  try{
    const n=id=>document.getElementById(id);
    const record={id:'record',revision:'server-revision',title:'Example',queued:true,status:'reading',providers:{goodreads:{state:'pending',note:''},storygraph:{state:'pending',note:''}}};
    const saved={...record,providers:{...record.providers,storygraph:{state:'partial',note:'verified'}}};
    let notice='',mutation;
    const log=createReadingLog({active:()=>true,notify:s=>{notice=s},call:async(path,body)=>{
      if(path==='-reading-log')return {records:[record]};
      assert.equal(path,'-reading-result');mutation=body;return {records:[saved]};
    }});
    await log.refresh();
    const main=node(),buttons=node(),item=node();
    log.renderRecord(record,main,buttons,item);
    buttons.children.find(x=>x.textContent==='Record sync result').onclick();
    n('reading-result-storygraph-state').value='partial';
    n('reading-result-storygraph-note').value='verified';
    await n('reading-result-form').onsubmit({preventDefault(){},submitter:{value:'storygraph'}});
    assert.deepEqual(mutation,{id:'record',revision:'server-revision',provider:'storygraph',state:'partial',note:'verified'});
    assert.equal(log.getRecords()[0].providers.storygraph.state,'partial');
    assert.equal(n('reading-result-dialog').open,false);
    assert.equal(n('reading-result-status').textContent,'');
    assert.equal(notice,'StoryGraph result saved.');
  }finally{delete globalThis.document}
});

test('simple editor saves both formats, a shared percentage, quarter-star rating and identical tags',async()=>{
  const elements=new Map();
  const node=()=>({dataset:{},value:'',checked:false,textContent:'',open:false,disabled:false,children:[],querySelectorAll(){return []},append(...children){this.children.push(...children)},close(){this.open=false},showModal(){this.open=true}});
  globalThis.document={getElementById(id){if(!elements.has(id))elements.set(id,node());return elements.get(id)},createElement(){return node()}};
  try{
    const n=id=>document.getElementById(id);
    let mutation;
    const log=createReadingLog({active:()=>true,notify:()=>{},call:async(path,body)=>{assert.equal(path,'-reading-save');mutation=body;return {records:[]};}});
    log.open({title:'Example',creator:'Author'});
    n('reading-format-audiobook').checked=true;n('reading-format-print').checked=true;
    n('reading-progress').value='42.5';
    n('reading-stars').onclick({target:{closest:()=>({dataset:{rating:'4.25'}})}});
    n('reading-tags-both').value='horror, satire';
    await n('reading-log-form').onsubmit({preventDefault(){},submitter:{value:'sync'}});
    assert.deepEqual(mutation.formats.map(f=>f.format),['print','audiobook']);
    assert.equal(mutation.progressPercent,'42.5');assert.equal(mutation.rating,'4.25');assert.equal(mutation.goodreadsRating,'4.25');
    assert.deepEqual(mutation.tags,{commonplace:'horror, satire',goodreads:'horror, satire',storygraph:'horror, satire'});
    assert.equal(n('reading-log-dialog').hidden,true);
  }finally{delete globalThis.document}
});
test('legacy progress is not treated as a percentage; selecting formats retains historical details',()=>{
 const formats=[{format:'ebook',unit:'pages',position:51},{format:'audiobook',unit:'minutes',position:51}];
 assert.equal(sharedProgress({formats}),null);assert.deepEqual(selectedFormats(formats,true,true),formats);
 assert.equal(sharedProgress({formats,progressPercent:26.5}),26.5);
 assert.equal(sharedProgress({formats:[{unit:'percent',position:20},{unit:'percent',position:50}]}),null);
});
test('autocomplete uses prior private user tags and confirmed tags only, deduplicates and excludes already entered ones',()=>{
 const records=[{tags:{commonplace:['Horror','Historical'],goodreads:['horror']},metadata:{goodreads:{genres:['High fantasy'],personalTags:['Hive mind']}}}];
 assert.deepEqual(tagSuggestions(records,'h',['horror']),['Historical','Hive mind']);
});
test('existing entry editor replaces the visible summary in its own record and cancel restores it without saving',async()=>{
  const nodes=new Map();
  const node=()=>({dataset:{},value:'',checked:false,textContent:'',hidden:false,disabled:false,children:[],classList:{add(){},remove(){}},querySelectorAll(){return []},append(...children){this.children.push(...children)},after(child){this.afterNode=child},close(){this.open=false},showModal(){this.open=true}});
  globalThis.document={getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)},createElement(){return node()}};
  try{
    const n=id=>document.getElementById(id);
    const record={id:'r',revision:'r1',title:'Example',creator:'Author',status:'read',startDate:'2026-12-20',formats:[],queued:false,rating:4.25,goodreadsRating:4.25,providers:{goodreads:{state:'draft'},storygraph:{state:'draft'}}};
    let renders=0;
    const log=createReadingLog({active:()=>true,notify:()=>{},onChange:()=>renders++,call:async(path)=>{assert.equal(path,'-reading-log');return {records:[record]}}});
    await log.refresh();
    const item=node(),main=node(),actions=node();
    log.renderRecord(record,main,actions,item);
    assert.equal(main.children.find(c=>c.className==='reading-book-status').textContent,'Read');
    actions.children.find(c=>c.textContent==='Edit reading update').onclick();
    assert.equal(log.isEditing(),true);
    assert.equal(main.hidden,true);assert.equal(actions.hidden,true);
    assert.equal(main.afterNode,n('reading-log-dialog'));
    assert.equal(n('reading-log-dialog').hidden,false);
    assert.equal(n('reading-status').value,'read');
    assert.equal(n('reading-month').disabled,true);
    n('reading-log-close').onclick();
    assert.equal(log.isEditing(),false);
    assert.equal(main.hidden,false);assert.equal(actions.hidden,false);
    assert.equal(n('reading-log-dialog').hidden,true);
    assert.equal(n('reading-month').disabled,false);
    assert.equal(renders,2);
  }finally{delete globalThis.document}
});

test('previous vocabulary is available without a current book tag, and both clicks and Tab complete a suggestion',async()=>{
 const nodes=new Map();const node=()=>({dataset:{},value:'',checked:false,textContent:'',hidden:false,disabled:false,children:[],querySelectorAll(){return []},append(...children){this.children.push(...children)},replaceChildren(...children){this.children=children},setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]},focus(){},setSelectionRange(a,b){this.selectionStart=a},close(){},showModal(){}});
 globalThis.document={getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)},createElement(){return node()}};
 try{
  const n=id=>document.getElementById(id);const log=createReadingLog({active:()=>true,notify(){},call:async()=>({records:[],vocabulary:['historical-fiction','historical-fantasy','horror']})});await log.refresh();log.open({title:'Example',creator:'Author'});
  const input=n('reading-tags-both'),list=n('reading-tag-suggestions');input.value='historical f';input.selectionStart=input.value.length;input.oninput();assert.equal(list.hidden,false);assert.deepEqual(list.children.map(c=>c.textContent),['historical-fantasy','historical-fiction']);
  // Simulate mobile pointer interaction and blur before the click.
  list.children[1].onpointerdown({preventDefault(){}});input.onblur();list.children[1].onclick();assert.equal(input.value,'historical-fiction, ');
  input.value+='hor';input.selectionStart=input.value.length;input.oncompositionend();assert.equal(list.children[0].textContent,'horror');input.onkeydown({key:'Tab',preventDefault(){}});assert.equal(input.value,'historical-fiction, horror, ');
 }finally{delete globalThis.document}
});
