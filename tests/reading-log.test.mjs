import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeReadingEntry,updateReadingEntry,updateProviderResult,mergeTagVocabulary} from '../backend/reading-log.js';
import worker from '../backend/worker.js';
import {DirectMegaDrive,MEDIA_ARCHIVE} from '../backend/direct-mega-drive.js';
const id='04e2f2d3-a662-4b0e-a28b-ca1f063e5665';
const req={id,title:'Example',creator:'Author',status:'reading',startDate:'2026-12-29',finishDate:'',rating:'4.25',goodreadsRating:'4',review:'Private reading review',formats:[{format:'ebook',isbn:'',unit:'pages',position:53,total:240},{format:'audiobook',isbn:'',unit:'minutes',position:90,total:600}],queue:true};
test('one queued reading update retains distinct format positions, ratings and review',()=>{
 const [r]=updateReadingEntry([],req);
 assert.equal(r.formats.length,2);assert.deepEqual(r.formats.map(f=>f.position),[53,90]);assert.equal(r.rating,4.25);assert.equal(r.goodreadsRating,4);assert.equal(r.providers.goodreads.state,'pending');assert.equal(r.providers.storygraph.state,'pending');
 assert.equal(r.review,req.review);
 const results=updateProviderResult([r],{id,revision:r.revision,provider:'goodreads',state:'partial',note:'Progress supported; other format unavailable'});assert.equal(results[0].providers.storygraph.state,'pending');assert.equal(results[0].providers.goodreads.state,'partial');assert.equal(results[0].formats.length,2);
 assert.throws(()=>updateProviderResult(results,{id,revision:'old',provider:'storygraph',state:'synced'}),/changed/);
 const [draft]=updateReadingEntry(results,{...req,revision:r.revision,queue:false});assert.equal(draft.queued,false);assert.equal(draft.providers.goodreads.state,'draft');
});
test('validation rejects duplicates, invalid positions, dates and unrequested empty sync',()=>{
 const [r]=updateReadingEntry([],req);
 assert.throws(()=>updateReadingEntry([r],{...req,id:'25e2f2d3-a662-4b0e-a28b-ca1f063e5665'}),/already has/);
 assert.throws(()=>updateReadingEntry([r],req),/changed/);
 assert.equal(normalizeReadingEntry({...req,goodreadsRating:4.25}).goodreadsRating,4.25);
 assert.throws(()=>normalizeReadingEntry({...req,goodreadsRating:4.3}),/valid number/);
 assert.throws(()=>normalizeReadingEntry({...req,progressPercent:101}),/valid number/);
 assert.throws(()=>normalizeReadingEntry({...req,finishDate:'2026-12-28'}),/precede/);
 assert.throws(()=>normalizeReadingEntry({...req,formats:[{format:'ebook',unit:'pages',position:99,total:10}]}),/exceed/);
 assert.throws(()=>normalizeReadingEntry({...req,formats:[{format:'ebook'},{format:'ebook'}]}),/once/);
 assert.throws(()=>updateReadingEntry([],{id,title:'X',creator:'Y',queue:true}),/at least one/);
});
test('reading log is private, isolated and its endpoints route to the archive',async()=>{
 const r=updateReadingEntry([],req)[0];const bytes=Buffer.from(JSON.stringify({records:[r],vocabulary:['historical-fiction','horror']}));
 const file={name:'reading-log.json',nodeId:'private-version',size:bytes.length,downloadBuffer:async()=>bytes};
 const makeFolder=(name,children)=>{const n={directory:true,name,nodeId:name,children};children.forEach(c=>c.parent=n);return n};
 const drive=new DirectMegaDrive(makeFolder('Vault',[makeFolder(MEDIA_ARCHIVE,[file])]));
 const log=await drive.readReadingLog();assert.equal(log.records[0].title,'Example');assert.equal(log.version,'private-version');assert.deepEqual(log.vocabulary,['historical-fiction','horror']);
 assert.equal((await drive.listMediaArchive()).length,0);assert.ok(![...(await drive.index()).values()].some(x=>x.name===MEDIA_ARCHIVE||x.name===file.name));
 const paths=[];const origin='https://app.example';const env={APP_ORIGIN:origin,STORAGE_PROVIDER:'mega-direct',MEGA_COMPUTE:{idFromName:n=>n,get:n=>({fetch:async r=>{paths.push([n,new URL(r.url).pathname]);return new Response('{}')}})}};
 for(const path of ['log','save','result','tags'])await worker.fetch(new Request(origin+'/api/media-archive-reading-'+path,{method:'POST'}),env);
 assert.ok(paths.every(([scope])=>scope==='private-media-archive'));assert.equal(paths.length,4);
});
test('review remains private until the book and review are explicitly finished',()=>{
 const [reading]=updateReadingEntry([], {...req,reviewFinished:true});
 assert.equal(reading.reviewFinished,false);assert.equal(reading.review,req.review);
 const [finished]=updateReadingEntry([reading],{...req,revision:reading.revision,status:'read',reviewFinished:true});
 assert.equal(finished.reviewFinished,true);
 const [edited]=updateReadingEntry([finished],{...req,revision:finished.revision,status:'read',review:'more private notes',reviewFinished:false});
 assert.equal(edited.reviewFinished,false);
 assert.throws(()=>updateReadingEntry([],{id,title:'X',creator:'Y',queue:true,review:'private notes'}),/at least one/);
});
test('personal tags queue independently and never replace the review or shelf status',()=>{
 const [tagged]=updateReadingEntry([],{id,title:'Example',creator:'Author',tags:{goodreads:'Mystery, mystery, book club',storygraph:'Mystery\nreadalong'},queue:true});
 assert.equal(tagged.status,'');assert.deepEqual(tagged.tags.goodreads,['Mystery','book club']);assert.deepEqual(tagged.tags.storygraph,['Mystery','readalong']);
 assert.equal(tagged.queued,true);assert.equal(tagged.reviewFinished,false);
 assert.throws(()=>updateReadingEntry([],{id,title:'Example',creator:'Author',tags:{goodreads:'currently reading'},queue:true}),/standard Goodreads shelves/);
 const [draft]=updateReadingEntry([tagged],{id,revision:tagged.revision,title:'Example',creator:'Author',tags:{goodreads:'private draft'},queue:false});
 assert.equal(draft.queued,false);assert.deepEqual(draft.tags.goodreads,['private draft']);
 const [legacy]=updateReadingEntry([tagged],{id,revision:tagged.revision,title:'Example',creator:'Author',status:'reading',queue:true});
 assert.deepEqual(legacy.tags,tagged.tags);
});

test('shared progress and quarter stars and local tags round trip without altering old formats',()=>{
 const [r]=updateReadingEntry([], {...req,progressPercent:'42.5',rating:'4.75',goodreadsRating:'4.75',tags:{commonplace:'horror, satire',goodreads:'horror, satire',storygraph:'horror, satire'}});
 assert.equal(r.progressPercent,42.5);assert.equal(r.rating,4.75);assert.equal(r.goodreadsRating,4.75);
 assert.deepEqual(r.tags.commonplace,['horror','satire']);assert.deepEqual(r.formats.map(f=>f.position),[53,90]);
});

test('imported tag vocabulary is additive and excludes standard shelf statuses',()=>{
 assert.deepEqual(mergeTagVocabulary(['Horror'], 'horror\nread\ncurrently-reading\nhistorical-fiction'),['Horror','historical-fiction']);
});
test('unchanged synced submission does not generate a new revision or wake request',()=>{
 const [r]=updateReadingEntry([],req);
 let records=updateProviderResult([r],{id,revision:r.revision,provider:'goodreads',state:'synced'});
 records=updateProviderResult(records,{id,revision:r.revision,provider:'storygraph',state:'synced'});
 assert.strictEqual(updateReadingEntry(records,{...req,revision:r.revision}),records);
 assert.notEqual(updateReadingEntry(records,{...req,revision:r.revision,rating:'4.5'})[0].revision,r.revision);
});
