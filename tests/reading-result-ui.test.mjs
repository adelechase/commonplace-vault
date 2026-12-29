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

test('audiobook input defaults to minutes listened, has no total, and saves just the position',async()=>{
  const elements=new Map();
  const node=()=>({dataset:{},value:'',checked:false,textContent:'',open:false,disabled:false,children:[],querySelectorAll(){return []},append(...children){this.children.push(...children)},close(){this.open=false},showModal(){this.open=true}});
  globalThis.document={getElementById(id){
    if(id==='reading-audiobook-total'||id==='reading-audiobook-total-label')return null;
    if(!elements.has(id))elements.set(id,node());return elements.get(id);
  },createElement(){return node()}};
  try{
    const n=id=>document.getElementById(id);
    let mutation;
    const log=createReadingLog({active:()=>true,notify:()=>{},call:async(path,body)=>{
      assert.equal(path,'-reading-save');mutation=body;
      return {records:[]};
    }});
    log.open({title:'Example',creator:'Author'});
    assert.equal(n('reading-audiobook-unit').value,'minutes');
    assert.equal(n('reading-audiobook-position-label').textContent,'Minutes listened');
    n('reading-format-audiobook').checked=true;n('reading-format-audiobook').onchange();
    n('reading-audiobook-unit').value='percent';n('reading-audiobook-unit').onchange();
    assert.equal(n('reading-audiobook-position-label').textContent,'Percent listened');
    assert.equal(n('reading-audiobook-position').max,'100');
    n('reading-audiobook-unit').value='minutes';n('reading-audiobook-unit').onchange();
    n('reading-audiobook-position').value='51';
    n('reading-format-print').checked=true;n('reading-format-print').onchange();
    n('reading-print-unit').value='pages';n('reading-print-unit').onchange();
    n('reading-print-position').value='60';n('reading-print-total').value='300';
    await n('reading-log-form').onsubmit({preventDefault(){},submitter:{value:'sync'}});
    assert.deepEqual(mutation.formats,[
      {format:'print',unit:'pages',position:'60',total:'300',isbn:''},
      {format:'audiobook',unit:'minutes',position:'51',total:'',isbn:''}
    ]);
    assert.equal(n('reading-log-dialog').open,false);
  }finally{delete globalThis.document}
});
