import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const archive=html.split('<section id="media-archive-view"')[1].split('<section id="book-metadata-dialog"')[0];
test('capture actions pair camera and file choices and place the plus beside the month filter',()=>{
  assert.match(archive,/<div class="archive-capture-group"><button[^>]+id="archive-book-camera"[^>]*>[^<]+<\/button><button[^>]+id="archive-book-file"/);
  assert.match(archive,/<div class="archive-capture-group"><button[^>]+id="archive-movie-camera"[^>]*>[^<]+<\/button><button[^>]+id="archive-movie-file"/);
  assert.match(archive,/<button[^>]+id="reading-log-new"[^>]*>\+<\/button><select id="reading-month" aria-label="Month"/);
  assert.doesNotMatch(archive,/Photograph a book cover|Film poster|<label for="reading-month"/);
});
test('compact filters and counters retain accessible controls but omit crossed-out copy',()=>{
  assert.match(archive,/<input id="reading-search" type="search" aria-label="Search all months for a book"/);
  assert.doesNotMatch(archive,/<label for="reading-search"/);
  assert.match(archive,/<div class="archive-counts"><p id="reading-log-status"[^>]+><\/p><p id="archive-status"[^>]+><\/p><button[^>]+id="archive-refresh"/);
  assert.match(archive,/<p id="archive-exceptions" role="status" hidden>/);
  assert.doesNotMatch(archive,/One entry per book|Books are queued for Goodreads/);
});
