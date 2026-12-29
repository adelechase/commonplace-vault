import test from 'node:test';
import assert from 'node:assert/strict';
import {rememberView,restoreView,clearView} from '../view-state.js';
function fixtures(){const m=new Map(),storage={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)},loc={pathname:'/',search:'',hash:''},history={state:null,replaceState(_,__,url){loc.hash=new URL(url,'https://example.test').hash}};return {storage,loc,history,m}}
test('section routes remain after a refresh, and no private note IDs or queries enter URLs',()=>{
 const {storage,loc,history}=fixtures();
 rememberView({view:'media-archive-view'},loc,history,storage);
 assert.equal(loc.hash,'#media-archive');assert.equal(restoreView(loc.hash,storage).view,'media-archive-view');
 rememberView({view:'cabinet-view',filter:'photo',layout:'list',query:'Private search'},loc,history,storage);
 assert.equal(loc.hash,'#library');assert.equal(restoreView(loc.hash,storage).query,'Private search');assert.equal(restoreView(loc.hash,storage).filter,'photo');
 rememberView({view:'editor',note:'mega_path_private_note',mode:'edit'},loc,history,storage);
 assert.equal(loc.hash,'#note');assert.equal(restoreView(loc.hash,storage).note,'mega_path_private_note');assert.equal(restoreView(loc.hash,storage).mode,'edit');
 // Different section from an explicit link overrides saved note, and a note
 // route without local details cannot expose another browser's private note.
 assert.equal(restoreView('#today',storage).view,'today-view');assert.equal(restoreView('#note',null).view,'studio-view');
 clearView(loc,history,storage);assert.equal(loc.hash,'');assert.equal(restoreView(loc.hash,storage).note,null);
});
test('malformed or disabled tab storage and an unsaved note fail safely',()=>{
 const {storage,loc,history}=fixtures();rememberView({view:'journal-view'},loc,history,storage);rememberView({view:'editor'},loc,history,storage);assert.equal(loc.hash,'#journal');
 assert.equal(restoreView('#media-archive',{getItem(){throw Error('disabled')}}).view,'media-archive-view');
 assert.equal(restoreView('',{getItem(){return '{broken'}}).view,'studio-view');
});
