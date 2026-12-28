import test from 'node:test';
import assert from 'node:assert/strict';
import {noteExcerpt} from '../studio.js';
test('short previews omit restricted and ambiguous frontmatter, hidden text, raw markup and embeds',()=>{
  assert.deepEqual(noteExcerpt('---\nprivacy: restricted\n---\nSecret'),{text:'',cover:''});
  assert.deepEqual(noteExcerpt('---\nprivacy: personal\nprivacy: restricted\n---\nSecret'),{text:'',cover:''});
  assert.deepEqual(noteExcerpt('---\nprivacy: [restricted]\n---\nSecret'),{text:'',cover:''});
  const body='---\nprivacy: personal\n---\n# Project\n\n![[10 Attachments/Photo.png]]\n\nHere is a **test**. %%hide this%%\n\n```js\nsecret code\n```\n\n<!--private comment-->\n\nA [[link|reference]].';
  assert.deepEqual(noteExcerpt(body),{text:'Here is a test. A reference.',cover:'10 Attachments/Photo.png'});
  assert.equal(noteExcerpt('x '.repeat(300)).text.length<=280,true);
});
