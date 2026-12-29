import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
test('mobile Media Archive is after Library, before Search, and mirrors desktop',()=>{
 const nav=html.match(/<nav id="mobile-nav"[\s\S]*?<\/nav>/)[0];
 assert.deepEqual([...nav.matchAll(/<button id="(mobile-[^"]+)"/g)].map(m=>m[1]),['mobile-studio','mobile-journal','mobile-today','mobile-cabinet','mobile-media-archive','mobile-search']);
 assert.match(nav,/<button id="mobile-media-archive"[^>]*aria-label="Media Archive"/);
 assert.match(app,/\$\('mobile-media-archive'\)\.onclick=showArchive/);
 assert.match(app,/\$\('mobile-media-archive'\)\.disabled=\$\('media-archive-nav'\)\.disabled/);
 assert.match(app,/\['media-archive-view','mobile-media-archive'\]/);
});
