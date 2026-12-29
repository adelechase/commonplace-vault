import {test} from 'node:test';
import assert from 'node:assert/strict';
import {noteProperties,candidates,summarize,dashboard,dateOnly,addDays,dailyLogRows,localNoteLinks,folderNoteCounts,dailyCandidates} from '../today.js';
const FOLDER='application/vnd.google-apps.folder';
const note=(id,props,body='Text')=>({file:{id,name:id+'.md',mimeType:'text/markdown'},body:'---\n'+props+'\n---\n'+body});
const record=(id,props)=>summarize(note(id,props)).record;
test('recognizes Commonplace and Obsidian scalar frontmatter without reading nested properties',()=>{
  const p=noteProperties('\uFEFF---\r\ntype: task\r\ntitle: "A: quoted # title" # comment\r\nstatus: next\r\ndue: 2027-01-01 # inline\r\ntags:\r\n  - test\r\n---\r\n# Header');
  assert.equal(p.type,'task');assert.equal(p.title,'A: quoted # title');assert.equal(p.due,'2027-01-01');
  assert.equal(noteProperties("---\ntype: 'idea'\ntitle: 'It''s good'\n---\n").title,"It's good");
  assert.equal(noteProperties('---\ntype: task\nstatus: done\nstatus: inbox\n---\n'),null);
  assert.equal(summarize(note('restricted','type: memory\nprivacy: restricted')).kind,'restricted');
  assert.equal(summarize(note('nav','type: navigation')).kind,'ignored');
  assert.equal(summarize({file:{id:'x',name:'x.md'},body:'# Unstructured'}).record.type,'note');
  assert.equal(dateOnly('2027-02-30'),'');assert.equal(addDays('2026-12-27',14),'2027-01-10');
});
test('only relevant direct-root folders and descendants, not template/system/import/archive',()=>{
  const root='root',files=new Map();
  const add=(id,name,parent,mime=FOLDER)=>files.set(id,{id,name,parents:parent?[parent]:[],mimeType:mime});
  add(root,'Vault',null);add('tasks','04 Tasks',root);add('nested','nested','tasks');add('ideas','03 Ideas',root);
  add('system','99 System',root);add('sysTasks','04 Tasks','system');add('archive','12 Archive',root);
  add('a','Active.md','nested','text/markdown');add('b','Idea.md','ideas','text/markdown');
  add('template','Template - task.md','tasks','text/markdown');add('sys','Secret.md','sysTasks','text/markdown');
  add('old','Archived.md','archive','text/markdown');add('native','Native.md','tasks','application/vnd.google-apps.document');
  assert.deepEqual(new Set(candidates(files,root).map(f=>f.id)),new Set(['a','b']));
});
test('builds tasks, overdue and upcoming deadlines across year boundary, recent captures and projects',()=>{
  const records=[
    record('old','type: task\nstatus: next\ndue: 2026-12-26'),
    record('today','type: task\nstatus: doing\ndue: "2026-12-27"'),
    record('soon','type: task\nstatus: waiting\ndue: 2027-01-03'),
    record('later','type: task\nstatus: inbox\ndue: 2027-01-11'),
    record('none','type: task\nstatus: inbox\nscheduled: 2026-12-27'),
    record('done','type: task\nstatus: done\ndue: 2026-12-25'),
    record('cancelled','type: task\nstatus: cancelled\ndue: 2027-01-01'),
    record('closed-date','type: task\nstatus: next\ncompleted_on: 2026-12-24'),
    record('active','type: project\nstatus: active\ntarget_date: 2027-01-09'),
    record('planned','type: project\nstatus: planned\ntarget_date: 2027-01-10'),
    record('paused','type: project\nstatus: paused\ntarget_date: 2026-12-25'),
    record('idea','type: idea\ncreated: 2026-12-27'),
    record('memory','type: memory\ncreated: 2026-12-26')
  ];
  const d=dashboard(records,'2026-12-27');
  assert.deepEqual(d.tasks.map(r=>r.id),['old','today','soon','later','none']);
  assert.deepEqual(d.dueEntries.map(r=>r.id),['old','today','soon','active','planned']);
  assert.equal(d.overdue,1);assert.equal(d.dueToday,1);
  assert.deepEqual(d.activeProjects.map(r=>r.id),['active']);
  assert.deepEqual(d.recent.map(r=>r.id),['idea','memory']);
});

test('commonplace daily log uses a single set of distinct journal entries and symbols',()=>{
 const date='2026-12-27';
 const records=[record('task','type: task\nstatus: inbox'),record('scheduled','type: task\nstatus: next\nscheduled: 2026-12-28'),record('done','type: task\nstatus: done\ncompleted_on: 2026-12-27'),record('memory','type: memory\ncreated: 2026-12-26'),record('idea','type: idea\ncreated: 2026-12-27'),record('note','type: note\ncreated: 2026-12-27')];
 const rows=dailyLogRows(dashboard(records,date),date,{media:[{id:'img',name:'test.jpg',modifiedTime:'2026-12-27T12:00:00Z'}]});
 assert.equal(new Set(rows.map(r=>r.id)).size,7);
 assert.deepEqual(Object.fromEntries(rows.map(r=>[r.id,r.symbol])),{task:'•',scheduled:'>',done:'×',memory:'○',idea:'!',note:'–','photo:img':'–'});
 assert.equal(rows.find(r=>r.id==='memory').date,'2026-12-26');
});
test('margin links exclude privacy-restricted notes, hidden comments, code and media',()=>{
 assert.deepEqual(localNoteLinks('[[Garden plans]] ![[10 Attachments/photo.jpg]] %% [[hidden]] %% `[[example]]`'),[{dest:'Garden plans',label:'Garden plans'}]);
 assert.deepEqual(localNoteLinks('---\nprivacy: restricted\n---\n[[Secret]]'),[]);
 assert.deepEqual(localNoteLinks('~~~\n[[code link]]\n~~~\n[[visible]]'),[{dest:'visible',label:'visible'}]);
 assert.deepEqual(localNoteLinks('[[Garden plans|Garden]] [[Garden plans]]'),[{dest:'Garden plans',label:'Garden'}]);
});
test('folder counts include nested Markdown descendants without counting folders',()=>{
 const entries=new Map([['root',{id:'root',name:'root',mimeType:FOLDER}],['folder',{id:'folder',name:'folder',mimeType:FOLDER,parents:['root']}],['note',{id:'note',name:'note.md',mimeType:'text/markdown',parents:['folder']}]]);
 assert.equal(folderNoteCounts(entries).get('root'),1);assert.equal(folderNoteCounts(entries).get('folder'),1);
});
