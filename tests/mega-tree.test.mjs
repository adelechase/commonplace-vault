import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scopeMegaTree} from '../backend/mega-tree.js';
const n=(h,t,p,k)=>({h,t,p,k});
test('MEGA listing imports only pinned vault ancestors and descendants, not unrelated data or old file versions',()=>{
 const response={f:[n('outside',0,'drive'),n('note',0,'nested','share:encrypted'),n('vault',1,'parent'),n('old',0,'note'),n('drive',2),n('parent',1,'drive'),n('nested',1,'vault'),n('trash',4),n('trashfile',0,'trash')],ok:[{h:'share'},{h:'outside'}],ph:[{h:'note'},{h:'outside'}]};
 const result=scopeMegaTree(response,'vault');
 assert.deepEqual(result.f.map(x=>x.h),['drive','parent','vault','nested','note']);
 assert.deepEqual(result.ok,[{h:'share'}]); assert.deepEqual(result.ph,[{h:'note'}]);
 assert.equal(response.f.length,9);
});
test('pinned MEGA root must be a folder under the real cloud drive; missing and cyclic ancestry rejected',()=>{
 assert.throws(()=>scopeMegaTree({f:[n('vault',1,'trash'),n('trash',4)]},'vault'));
 assert.throws(()=>scopeMegaTree({f:[n('vault',1,'vault')]},'vault'));
 assert.throws(()=>scopeMegaTree({f:[n('drive',2),n('vault',0,'drive')]},'vault'));
 assert.throws(()=>scopeMegaTree({f:[n('drive',2),n('vault',1,'missing')]},'vault'));
});
