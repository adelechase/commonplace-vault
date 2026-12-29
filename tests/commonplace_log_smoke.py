"""End-to-end journal layout test against an entirely synthetic vault."""
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Event, Thread
from subprocess import Popen, DEVNULL
from tempfile import TemporaryDirectory
from datetime import date
import json, os, base64
root=Path(__file__).resolve().parents[1]
today=date.today().isoformat()
stamp=today+'T12:00:00Z'
folder='application/vnd.google-apps.folder'
entries=[{'id':'root','name':'Vault','mimeType':folder,'parents':[]}]
for id,name in [('tasks','04 Tasks'),('ideas','03 Ideas'),('memories','01 Memories'),('journal','02 Journal'),('projects','05 Projects'),('attachments','10 Attachments')]:
    entries.append({'id':id,'name':name,'parents':['root'],'mimeType':folder,'capabilities':{'canEdit':True}})
entries.extend([{'id':'imports','name':'11 Imports','mimeType':folder,'parents':['root']},{'id':'bee','name':'Bee','mimeType':folder,'parents':['imports']},{'id':'convos','name':'Conversations','mimeType':folder,'parents':['bee']}])
notes={}
def add(id,name,parent,record,body):
    file={'id':id,'name':name+'.md','mimeType':'text/markdown','parents':[parent],'modifiedTime':stamp,'version':'1','capabilities':{'canEdit':True}}
    entries.append(file);notes[id]={'file':file,'body':'# '+name+'\n\n'+body,'summary':{'kind':'record','record':dict({'id':id,'title':name,'created':today,'updated':today,'due':'','scheduled':'','targetDate':'','occurredOn':'','completedOn':'','priority':'','status':'','cover':'','modifiedTime':stamp,'links':[]},**record)}}
add('bee-task','Linked Bee task','tasks',{'type':'task','status':'next','beeId':'12345','version':'1'},'Linked synthetic task.')
add('one','Open task','tasks',{'type':'task','status':'next'},'Details')
add('two','Moved task','tasks',{'type':'task','status':'next','scheduled':'2099-01-01'},'Details')
add('three','Done task','tasks',{'type':'task','status':'done','completedOn':today},'Details')
add('memory-note','A memory','memories',{'type':'memory'},'I remember.')
add('idea-note','An idea','ideas',{'type':'idea','links':[{'dest':'Garden plans','label':'Garden plans'}]},'[[Garden plans]]')
add('garden','Garden plans','journal',{'type':'note'},'Plant list.')
add('bee-note','Bee conversation 123','convos',{'type':'note'},'This private synthetic transcript includes a zygotestword and a fallbackword.')
add('matching-note','Green glazed bowl','journal',{'type':'note'},'My glaze notes.')
add('project','Pottery project','projects',{'type':'project','status':'active','cover':'10 Attachments/First.png'},'An original project.')
media=[{'id':'photoA','name':'First.png','path':'10 Attachments/First.png','mimeType':'image/png','modifiedTime':stamp,'version':'1','size':68},{'id':'photoB','name':'Second.png','path':'10 Attachments/Second.png','mimeType':'image/png','modifiedTime':stamp,'version':'1','size':68}]
png=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/8L8AAAAASUVORK5CYII=')
js="""const $=id=>document.getElementById(id);
const wait=async pred=>{for(let i=0;i<250;i++){if(pred())return;await new Promise(r=>setTimeout(r,80));}throw Error('wait timed out')};
const check=(v,msg)=>{if(!v)throw Error(msg)};
try{
  await wait(()=>!$('studio-view').hidden&&$('studio-log').textContent.includes('A memory')&&document.querySelectorAll('#studio-view img.creative-cover').length===2&&$('today-status').textContent.startsWith('Checked'));
  check(document.querySelector('.side-heading .eyebrow').textContent==='Index','Index label');
  const mobile=innerWidth<=740;
  if(mobile){$('browse-toggle').click();await wait(()=>$('sidebar').classList.contains('open'));}
  const heading=document.querySelector('.side-heading .eyebrow'),folderIcon=$('new-folder').querySelector('path');
  const headingX=heading.getBoundingClientRect().left,folderRight=folderIcon.getBoundingClientRect().right;
  check(Math.abs(headingX-document.querySelector('.side-heading').getBoundingClientRect().left)<2,'Index title left-aligned');
  check(Math.abs($('new-folder').getBoundingClientRect().top-$('new-note').getBoundingClientRect().top)<1,'icons aligned horizontally');
  if(mobile)$('browse-toggle').click();
  const studioFrame=document.querySelector('.studio-media .studio-photo');
  check(getComputedStyle(studioFrame).backgroundColor==='rgb(48, 62, 53)','dark studio photograph backing');
  check(getComputedStyle(document.querySelector('.project-image')).borderTopColor==='rgb(48, 62, 53)','dark project photograph border');
  check(getComputedStyle(studioFrame,'::after').transform!=='none','preserved angled tape');

  check([...$('folder-nav').querySelectorAll('.ruled-index-row')].some(b=>b.getAttribute('aria-label')==='04 Tasks'&&b.querySelector('.index-count').textContent==='4'),'index counts');
  const srcs=[...document.querySelectorAll('#studio-view img.creative-cover')].map(x=>x.src);
  check(new Set(srcs).size===2,'duplicate photograph');
  check($('studio-log').querySelectorAll('.daily-log-list').length===1,'Studio daily log');
  const beeRow=()=>document.querySelector('#studio-log [data-log-id="bee-task"]');
  check(beeRow()?.querySelector('.bee-task-mark')?.title==='Mark complete in Bee','linked task completion control');
  beeRow().querySelector('.bee-task-mark').click();
  await wait(()=>beeRow()?.querySelector('.bee-task-mark')?.title==='Reopen in Bee');
  beeRow().querySelector('.bee-task-mark').click();
  await wait(()=>beeRow()?.querySelector('.bee-task-mark')?.title==='Mark complete in Bee');

  check([...$('studio-log').querySelectorAll('.log-mark')].some(x=>x.textContent==='×'),'completed mark');
  check(getComputedStyle($('studio-upload')).display==='none','duplicate clip');
  check(document.querySelector('#capture .ink-icon path').getAttribute('fill')==='none','line art');
  check(getComputedStyle($('mobile-refresh')).display==='none','duplicate refresh');
  check(getComputedStyle($('refresh')).display!=='none','refresh active');
  check(getComputedStyle($('studio-nav'),'::before').clipPath!=='none','bookmark');
  // Open a selected Library photo immediately, without re-listing the vault.
  (innerWidth<=740?$('mobile-cabinet'):$('cabinet-nav')).click();
  await wait(()=>!$('cabinet-view').hidden&&document.querySelector('#cabinet-grid .contact-item'));
  const tile=document.querySelector('#cabinet-grid .contact-item');check(getComputedStyle(tile).backgroundColor==='rgb(48, 62, 53)','dark gallery backing');check(getComputedStyle(tile.querySelector('.contact-caption')).color==='rgb(238, 226, 202)','readable dark-mode caption');tile.click();
  check($('attachments-dialog').open&&!$('attachment-preview').hidden,'direct photo opened synchronously');
  check($('attachments-dialog').classList.contains('direct-preview'),'dedicated viewer');
  await wait(()=>document.querySelector('#attachment-preview img')?.naturalWidth>0);
  check(getComputedStyle($('attachment-list')).display==='none','no redundant listing in photo viewer');
  $('attachments-close').click();
  check(!document.getElementById('photo-search-query'),'no duplicate search box');
  const search=$('cabinet-search');search.value='green glazed bowl';search.dispatchEvent(new Event('input'));
  check($('cabinet-grid').textContent.includes('Green glazed bowl'),'immediate note title match');
  await wait(()=>$('photo-search-status').textContent.includes('Photo contents included')&&$('cabinet-grid').querySelectorAll('.contact-item').length===1);
  check($('cabinet-grid').textContent.includes('Green glazed bowl'),'note retained alongside visual result');
  check(document.querySelector('#cabinet-grid img').src.includes('photoB'),'visual search rank and filter');
  document.querySelector('#cabinet-grid .contact-item').click();
  const detail=document.querySelector('#attachment-preview .photo-ai-details');
  detail.querySelector('summary').click();
  await wait(()=>detail.querySelector('textarea'));
  detail.querySelector('textarea').value='A corrected bowl';
  detail.querySelector('form').requestSubmit();
  await wait(()=>detail.textContent.includes('Saved. Your corrections'));
  [...detail.querySelectorAll('button')].find(b=>b.textContent==='Find similar photos').click();
  await wait(()=>$('photo-search-status').textContent.includes('Similar photographs')&&document.querySelector('#cabinet-grid img')?.src.includes('photoA'));
  $('photo-search-clear').click();
  await wait(()=>$('cabinet-grid').querySelectorAll('.contact-item').length===2);
  check(document.documentElement.scrollWidth<=innerWidth,'photo search horizontal overflow');
  search.value='green glazed bowl';search.dispatchEvent(new Event('input'));
  [...$('cabinet-filters').querySelectorAll('button')].find(b=>b.dataset.filter==='note').click();
  await wait(()=>$('cabinet-grid').textContent.includes('Green glazed bowl')&&!$('cabinet-grid').querySelector('.contact-item'));
  check($('photo-search-status').textContent==='','notes-only filter avoids photo AI');
  search.value='zygotestword';search.dispatchEvent(new Event('input'));
  await wait(()=>$('cabinet-grid').textContent.includes('Bee conversation 123')&&$('note-search-status').textContent.includes('note bodies'));
  check($('cabinet-grid').textContent.includes('Match in note text'),'matches Bee transcript not just title');check($('note-search-status').textContent.includes('from cloud index'),'used private index without scanning matched notes');
  search.value='fallbackword';search.dispatchEvent(new Event('input'));
  await wait(()=>$('cabinet-grid').textContent.includes('Bee conversation 123')&&$('note-search-status').textContent.includes('note bodies'));
  check($('cabinet-grid').textContent.includes('Match in note text'),'unindexed note fallback works');
  if(mobile){$('browse-toggle').click();await wait(()=>$('sidebar').classList.contains('open'));}
  $('search').value='zygotestword';$('search').dispatchEvent(new Event('input'));
  await wait(()=>$('file-list').textContent.includes('Bee conversation 123'));
  $('search').value='';$('search').dispatchEvent(new Event('input'));
  if(mobile)$('browse-toggle').click();
  (innerWidth<=740?$('mobile-studio'):$('studio-nav')).click();
  await wait(()=>!$('studio-view').hidden&&$('studio-log').textContent.includes('A memory'));
  $('studio-today-link').click();
  await wait(()=>!$('today-view').hidden&&$('today-content').querySelectorAll('.daily-log-photo').length===2&&$('today-content').textContent.includes('Garden plans'));
  check($('today-content').querySelectorAll('.daily-log-list').length===1,'single daily list');
  check(getComputedStyle($('today-content').querySelector('.log-photo-frame')).backgroundColor==='rgb(48, 62, 53)','dark daily log backing');
  const marks=[...$('today-content').querySelectorAll('.log-mark')].map(x=>x.textContent);
  check(['•','○','!','×','>','–'].every(x=>marks.includes(x)),'journal symbols');
  check(document.documentElement.scrollWidth<=innerWidth,'horizontal overflow');
  const thread=[...$('today-content').querySelectorAll('.margin-thread')].find(x=>x.textContent.includes('Garden plans'));check(!!thread,'margin link');
  thread.click();await wait(()=>$('note-title').textContent==='Garden plans'&&!$('editor').hidden&&!$('attachments-nav').disabled);
  check($('attachments-nav').getAttribute('aria-label')==='Attach media to this note','global attach in editor');
  $('capture').click();await wait(()=>$('capture-dialog').open);
  check([...$('capture-type').options].map(x=>x.textContent).join(' ').includes('• Task'),'capture symbols');
  $('capture-cancel').click();
  if(mobile){$('browse-toggle').click();await wait(()=>$('sidebar').classList.contains('open'));}
  check($('media-archive-nav').previousElementSibling.id==='cabinet-nav','Media Archive under Library');
  $('media-archive-nav').click();
  await wait(()=>!$('media-archive-view').hidden&&$('archive-entries').textContent.includes('Synthetic book'));
  check(![...$('folder-nav').children].some(n=>n.textContent==='Media Archive'),'archive is separate from Index');
  check($('archive-entries').querySelector('a[href*="thestorygraph.com/browse"]').href.includes('9780307743664'),'verified lookup URL format');
  check($('archive-exceptions').hidden,'no false StoryGraph failure alert');
  const story=$('archive-entries').querySelector('select[data-provider="storygraph"]');
  const good=$('archive-entries').querySelector('select[data-provider="goodreads"]');
  check(story.value==='unverified'&&good.value==='unverified','two independent pending provider statuses');
  story.value='read';story.dispatchEvent(new Event('change'));
  await wait(()=>$('archive-entries').querySelector('select[data-provider="goodreads"]').value==='held_read'&&!$('archive-exceptions').hidden);
  check($('archive-entries').querySelector('select[data-provider="storygraph"]').value==='read','read hold saved');
  const dt=new DataTransfer();dt.items.add(new File([new Uint8Array([137,80,78,71,13,10,26,10])],'cover.png',{type:'image/png'}));
  $('archive-book-file').click();$('archive-file-input').files=dt.files;$('archive-file-input').dispatchEvent(new Event('change'));
  await wait(()=>$('archive-entries').textContent.includes('Saved · identifying automatically'));
  check(document.documentElement.scrollWidth<=innerWidth,'Media Archive mobile overflow');
  (mobile?$('mobile-cabinet'):$('cabinet-nav')).click();
  await wait(()=>!$('cabinet-view').hidden);
  check(!$('cabinet-grid').textContent.includes('Synthetic book'),'archive absent from Library');
  await fetch('/qa-done',{method:'POST',body:JSON.stringify({ok:true,viewport:innerWidth})});
}catch(e){await fetch('/qa-done',{method:'POST',body:JSON.stringify({ok:false,error:e.message})})}""".encode()
archive_file={'id':'archive-synthetic','name':'book-synthetic.png','kind':'book','version':'1','hasDetails':True,'detailVersion':'details-1','modifiedTime':stamp}
archive_details={'version':'1','kind':'book','title':'Synthetic book','creator':'Synthetic author','isbn':'9780307743664','state':'identified','storygraph':'unverified','goodreads':'unverified'}
archive_uploads=[]
done=Event();results=[]
class Handler(SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
    def out(self,data,mime='application/json'):
        buf=json.dumps(data).encode() if mime=='application/json' else data
        self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Cache-Control','no-store');self.end_headers();self.wfile.write(buf)
    def do_GET(self):
        if self.path=='/':
            self.out((root/'dist/index.html').read_text().replace('</body>','<script type="module" src="/qa-test.js"></script></body>').encode(),'text/html');return
        if self.path=='/qa-test.js':self.out(js,'text/javascript');return
        if self.path=='/api/session':self.out({'connected':True,'root':'root'});return
        if self.path.startswith('/api/attachment-content') or self.path.startswith('/api/media-archive-image'):self.out(png,'image/png');return
        super().do_GET()
    def do_POST(self):
        raw=self.rfile.read(int(self.headers.get('Content-Length',0)))
        if self.path=='/api/media-archive-upload':
            assert self.headers.get('X-Commonplace-Filename').startswith('book-')
            assert raw.startswith(b'\x89PNG')
            new={'id':'archive-uploaded','name':'book-uploaded.png','kind':'book','version':'2','hasDetails':False,'modifiedTime':stamp}
            archive_uploads.append(new);self.out({'file':new});return
        body=json.loads(raw or b'{}')
        if self.path=='/qa-done':results.append(body);self.out({});done.set();return
        action=self.path.rsplit('/',1)[-1]
        if action=='index':result={'files':[f for f in entries if not body.get('shallow') or f['id']=='root' or 'root' in f.get('parents',[])]}
        elif action=='folder':result={'files':[f for f in entries if f['id']==body['id'] or body['id'] in f.get('parents',[])]}
        elif action=='media-archive':result={'files':[archive_file]+archive_uploads}
        elif action=='media-archive-details':result={'details':archive_details,'detailVersion':'details-1','storygraphURL':'https://app.thestorygraph.com/browse?search_term=9780307743664','goodreadsURL':'https://www.goodreads.com/search?q=9780307743664'}
        elif action=='media-archive-reading-status':
            assert body['provider']=='storygraph' and body['state']=='read' and body['detailVersion']=='details-1'
            result={'details':dict(archive_details,storygraph='read',goodreads='held_read'),'detailVersion':'details-2','storygraphURL':'https://app.thestorygraph.com/browse?search_term=9780307743664','goodreadsURL':'https://www.goodreads.com/search?q=9780307743664'}
        elif action=='attachments':result={'files':media,'partial':False}
        elif action=='today':result={'results':[{'id':id,'version':'1','summary':notes[id]['summary']} for id in body['ids']]}
        elif action=='read':result={k:v for k,v in notes[body['id']].items() if k!='summary'}
        elif action=='bee-todo-toggle':
            assert body['id']=='bee-task' and isinstance(body['completed'],bool)
            file=dict(notes['bee-task']['file']);file['version']=str(int(body['version'])+1)
            status='done' if body['completed'] else 'next';completed=today if body['completed'] else ''
            note_body=f'---\ntype: task\ntitle: Linked Bee task\nsource: bee\nsource_id: "12345"\nstatus: {status}\ncompleted_on: {completed}\ncreated: {today}\nupdated: {today}\nprivacy: personal\n---\n# Linked Bee task\n'
            result={'confirmed':True,'saved':True,'completed':body['completed'],'note':{'file':file,'body':note_body}}
        elif action=='note-search':result={'results':[{'id':id,'version':'1'} for id,data in notes.items() if body['query']!='fallbackword' and body['query'].lower() in data['body'].lower()],'coverage':[{'id':id,'version':'1'} for id in notes if body['query']!='fallbackword' or id!='bee-note'],'total':len(notes),'indexed':len(notes),'pending':0}
        elif action=='note-find':result={'results':[{'id':id,'version':'1'} for id in body['ids'] if body['query'].lower() in notes[id]['body'].lower()],'checked':len(body['ids']),'failed':0}
        elif action=='photo-ai-status':result={'configured':True,'total':2,'indexed':2,'pending':0,'skipped':0}
        elif action=='photo-ai-search':
            result={'results':[{'id':'photoA' if body.get('photo') else 'photoB','version':'1'}],'configured':True,'visual':True,'total':2,'indexed':2}
        elif action=='photo-ai-detail':result={'indexed':True,'description':'Green glazed bowl','ocr':'GLAZE','tags':['bowl']}
        elif action=='photo-ai-edit':
            assert body['description']=='A corrected bowl' and body['photo']['id']=='photoB'
            result={'indexed':True,'description':body['description'],'manual':True}
        else:raise AssertionError(action)
        self.out(result)
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=root/'dist'))
Thread(target=server.serve_forever,daemon=True).start()
chrome=os.environ.get('CHROMIUM_PATH','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
for width in [1280,550]:
    done.clear();results.clear();archive_uploads.clear()
    with TemporaryDirectory() as profile:
        browser=Popen([chrome,'--no-sandbox','--headless','--disable-gpu','--disable-background-networking','--no-first-run','--no-default-browser-check','--user-data-dir='+profile,'--window-size='+str(width)+',850',f'http://127.0.0.1:{server.server_port}/'],stdout=DEVNULL,stderr=DEVNULL)
        try:
            assert done.wait(30),results
            assert results[0]['ok'],results
            print('PASS commonplace log, index counts, deduplicated photos, symbols, margin navigation, capture, attachment, Bee full-text search, AI photo search/corrections/similarity and bookmark, viewport',results[0]['viewport'])
        finally:
            browser.terminate();browser.wait(timeout=10)
            import time;time.sleep(1)
server.shutdown()
