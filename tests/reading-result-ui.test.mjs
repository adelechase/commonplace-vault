import test from 'node:test';
import assert from 'node:assert/strict';
import {createReadingLog} from '../reading-log.js';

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
