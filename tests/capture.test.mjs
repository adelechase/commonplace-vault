import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildCapture,captureFolder,localDate} from '../capture.js';
import {DemoDrive,FOLDER} from '../drive.js';
const now=new Date(2026,11,27,15,10,12);
test('capture matches vault properties and keeps user text',()=>{
  const idea=buildCapture({type:'idea',title:'A: test / idea',details:'One thought\nSecond line',tags:'#art, art, ideas',privacy:'restricted'},now);
  assert.equal(idea.name,'A- test - idea — 2026-12-27 151012.md');
  assert.match(idea.body,/type: "idea"\nschema_version: 1\ntitle: "A: test \/ idea"/);
  assert.match(idea.body,/created: "2026-12-27"\nupdated: "2026-12-27"/);
  assert.match(idea.body,/status: "captured"/);
  assert.match(idea.body,/privacy: "restricted"\ntags: \["art","ideas"\]/);
  assert.match(idea.body,/## Idea\n\nOne thought\nSecond line/);
  assert.match(idea.body,/related_project: \n/);
  const task=buildCapture({type:'task',title:'Submit grant',date:'2027-01-15'},now);
  assert.match(task.body,/status: "inbox"/);
  assert.match(task.body,/due: "2027-01-15"/);
  assert.match(task.body,/calendar_sync: "not-requested"/);
  assert.match(task.body,/- \[ \] Submit grant/);
  const memory=buildCapture({type:'memory',details:'A good evening\nDetails.',date:'2026-12-26'},now);
  assert.match(memory.body,/title: "A good evening"/);
  assert.match(memory.body,/occurred_on: "2026-12-26"\npeople: \[\]\nplaces: \[\]/);
  assert.match(memory.body,/## What happened\n\nA good evening/);
  assert.equal(localDate(now),'2026-12-27');
});
test('invalid types, dates, empty input, and filenames are safe',()=>{
  for(const type of ['unknown','constructor','__proto__'])assert.throws(()=>buildCapture({type,title:'Test',details:'Hi'}),/Choose/);
  assert.throws(()=>buildCapture({type:'task',title:''}),/title/);
  assert.throws(()=>buildCapture({type:'idea',title:'T',details:''}),/words/);
  assert.throws(()=>buildCapture({type:'memory',details:'Hi',date:'2026-02-30'}),/date/);
  const o=buildCapture({type:'task',title:'.. / "unsafe" ?'},now);
  assert(!/^[.]|[\\/:*?"<>|]/.test(o.name));
});
test('folder resolves only unique direct-root writable folders',async()=>{
  const d=new DemoDrive(),entries=await d.index();
  const target=captureFolder(entries,d.root,'task',true);assert.equal(target.name,'Tasks');
  assert.equal(captureFolder(entries,d.root,'task'),null);
  const id='another';entries.set(id,{id,name:'Tasks',mimeType:FOLDER,parents:[d.root]});
  assert.equal(captureFolder(entries,d.root,'task',true),null);
  entries.delete(id);const t=buildCapture({type:'task',title:'Demo capture'},now);
  const f=await d.create(target.id,t.name,false,t.body);
  assert.equal((await d.read(f.id)).body,t.body);
  await assert.rejects(d.create(target.id,t.name,false,t.body),/exists/);
  assert.equal(captureFolder(entries,d.root,'constructor',true),null);
});

import {buildNoteDraft,projectKind,buildProjectTemplate,recoverPendingNote} from '../capture.js';
test('project types require a direct project subfolder, and templates contain the approved fields',async()=>{
 const d=new DemoDrive(),list=await d.index(),root=d.root;
 const projects={id:'p',name:'05 Projects',mimeType:FOLDER,parents:[root]};
 list.set('p',projects);
 for(const name of ['Pottery','Writing','Other']){list.set(name,{id:name,name,mimeType:FOLDER,parents:['p']});assert.equal(projectKind(list,name,root),name)}
 assert.equal(projectKind(list,'p',root),'');
 const pottery=buildProjectTemplate('Pottery','Vessel',now);
 for(const field of ['## Photo','## Clay type','## Glaze information'])assert(pottery.includes(field));
 assert(!/firing temperature/i.test(pottery));
 assert.match(buildProjectTemplate('Writing','Story',now),/## Premise \/ idea[\s\S]*## Revision questions/);
 assert.match(buildProjectTemplate('Other','Idea',now),/## Goal \/ finished outcome[\s\S]*## Notes and decisions/);
});
test('new draft saves title-only, embeds, and template metadata without duplicate title',()=>{
 assert.deepEqual(buildNoteDraft('New note',''),{name:'New note.md',body:'# New note\n\n'});
 assert.equal(buildNoteDraft('New note','# New note\n\nWords.').body,'# New note\n\nWords.');
 assert.throws(()=>buildNoteDraft('bad/name',''),/valid note title/);
 const body=buildNoteDraft('Blue vessel','---\ntype: "project"\ntitle: ""\n---\n## Photo\n\n![[10 Attachments/blue.png]]\n\n## Clay type\n', 'Pottery').body;
 assert.match(body,/title: "Blue vessel"\n---\n# Blue vessel\n\n## Photo/);
 assert(body.includes('![[10 Attachments/blue.png]]'));
 assert.equal((body.match(/^# Blue vessel$/gm)||[]).length,1);
});
test('uncertain create verifies exact same saved note; never overwrites a mismatching note',async()=>{
 const drive=new DemoDrive(),note=buildNoteDraft('Draft test','words'),parent=drive.root;
 drive.folder=async id=>[...(await drive.index()).values()].filter(f=>f.parents?.includes(id));
 assert.equal(await recoverPendingNote(drive,parent,note,note),null);
 const saved=await drive.create(parent,note.name,false,note.body);
 assert.equal((await recoverPendingNote(drive,parent,note,note)).id,saved.id);
 await assert.rejects(recoverPendingNote(drive,parent,note,{...note,body:'changed'}),/previous save/);
 await assert.rejects(recoverPendingNote(drive,parent,note,note,[saved,{...saved,id:'dup'}]),/More than one/);
 await assert.rejects(drive.create(parent,note.name,false,note.body),/exists/);
});
