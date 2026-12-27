import test from 'node:test';
import assert from 'node:assert/strict';
import {fileType,validName,validSignature,attachmentType,previewKind,formatSize} from '../attachments.js';
test('safe attachment types, filenames and signature checks',()=>{
  assert.equal(fileType('Photo.JPG'),'image/jpeg');
  for(const n of ['file.svg','file.html','file.__proto__','file.constructor','jpg','file.js']) assert.equal(fileType(n),null);
  for(const n of ['../photo.png','x#y.png','x[y].png',' x.png','photo.png\u0000','a|b.png'])assert.equal(validName(n),false);
  assert(validName('Café cover.jpeg'));assert(validName("Adele's notes.pdf"));
  assert.equal(attachmentType({name:'Photo.png',mimeType:'application/vnd.google-apps.shortcut'}),null);
  assert.equal(attachmentType({name:'Photo.png',mimeType:'image/png',trashed:true}),null);
  assert.equal(previewKind('Book.epub'),'download');
  assert.equal(previewKind('Photo.heic'),'download');
  assert.equal(previewKind('Video.webm'),'video');
  assert(validSignature('image/jpeg',Uint8Array.from([255,216,255])));
  assert(validSignature('application/pdf',new TextEncoder().encode('%PDF-1.7')));
  assert(!validSignature('image/png',new TextEncoder().encode('<html>')));
  assert.equal(formatSize(1048576),'1.0 MB');
});
