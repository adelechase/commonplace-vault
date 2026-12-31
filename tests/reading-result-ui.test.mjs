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
    assert.equal(n('reading-log-dialog').open,false);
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
