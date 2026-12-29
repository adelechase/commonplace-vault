import test from 'node:test';
import assert from 'node:assert/strict';
import {bookStream,monthOf,searchStream,sameBook,workISBN} from '../book-stream.js';
import {updateBookMetadata,updateReadingEntry} from '../backend/reading-log.js';
const id='04e2f2d3-a662-4b0e-a28b-ca1f063e5665';
const title='2001: A Space Odyssey',creator='Arthur C. Clarke';
const dec='2026-12-29T15:00:00.000Z',nov='2026-11-25T18:00:00.000Z';
const cap=(id,t,c=creator)=>({file:{id,kind:'book',modifiedTime:t},result:{details:{title:'2001 A SPACE ODYSSEY',creator:c,state:'identified'}}});
test('book grouping merges cover photos and reading updates, latest month wins',()=>{
 const records=updateReadingEntry([],{id,title,creator,status:'reading'},dec);
 const groups=bookStream(records,[cap('x',nov),cap('y',dec),cap('different',nov,'Different author')]);
 assert.equal(groups.length,2);assert.equal(groups[0].captures.length,2);assert.equal(groups[0].record.id,id);assert.equal(groups[0].month,'2026-12');assert.equal(groups[1].month,'2026-11');
 assert.equal(searchStream(groups,'space clarke').length,1);
 assert.equal(monthOf('2027-01-01T03:00:00Z'),'2026-12');
 assert.equal(workISBN('0-306-40615-2'),'9780306406157');assert(sameBook({isbn:'0306406152'},{isbn:'9780306406157'}));
});
test('metadata is extensible, independent of reading details, private and does not requeue or change chronology',()=>{
 const meta={id,bookTitle:title,bookCreator:creator,title,creator,revision:'',updatedAt:nov,provider:'goodreads',url:'https://www.goodreads.com/book/show/70535.2001',cover:'https://i.gr-assets.com/images/example.jpg',rating:4.15,ratings:12345,reviews:321};
 const [m]=updateBookMetadata([],meta,dec);assert.equal(m.queued,false);assert.equal(m.updatedAt,nov);assert.equal(m.metadata.goodreads.ratings,12345);
 const [entry]=updateReadingEntry([m],{id,revision:m.revision,title,creator,status:'read',review:'my private notes',queue:true},dec);
 assert.equal(entry.metadata.goodreads.rating,4.15);assert.equal(entry.reviewFinished,false);
 const [enriched]=updateBookMetadata([entry],{...meta,revision:entry.revision,provider:'storygraph',cover:'https://cdn.thestorygraph.com/example.jpg',url:'https://app.thestorygraph.com/books/example',appeal:'Moods: tense; pace: medium'},dec);
 assert.equal(enriched.queued,true);assert.equal(enriched.revision,entry.revision);assert.equal(enriched.updatedAt,dec);assert.equal(enriched.metadata.storygraph.appeal,'Moods: tense; pace: medium');assert.equal(enriched.metadata.goodreads.ratings,12345);assert.equal(enriched.review,'my private notes');
 assert.throws(()=>updateBookMetadata([],{...meta,cover:'https://evil.example/pixel'}),/official/);
});
test('public genres and verified personal tags are separate and searchable',()=>{
 const info={id,bookTitle:title,bookCreator:creator,title,creator,revision:'',updatedAt:nov,provider:'goodreads',url:'https://www.goodreads.com/book/show/70535.2001',rating:4.18,genres:'Science Fiction, Classics, Science fiction',personalTags:'space books, book club'};
 const [r]=updateBookMetadata([],info,dec);
 assert.deepEqual(r.metadata.goodreads.genres,['Science Fiction','Classics']);
 assert.deepEqual(r.metadata.goodreads.personalTags,['space books','book club']);
 assert.equal(r.queued,false);assert.deepEqual(r.tags.goodreads,[]);
 const groups=bookStream([r],[]);assert.equal(searchStream(groups,'science fiction').length,1);assert.equal(searchStream(groups,'space books').length,1);
 const [updated]=updateBookMetadata([r],{...info,revision:r.revision,personalTags:null},dec);assert.deepEqual(updated.metadata.goodreads.personalTags,r.metadata.goodreads.personalTags);
});
