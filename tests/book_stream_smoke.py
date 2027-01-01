"""Browser integration test of the single reading stream with synthetic data only."""
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread, Event
from subprocess import Popen, DEVNULL
from tempfile import TemporaryDirectory
import os, json
root=Path(__file__).resolve().parents[1]
done=Event(); results=[]
js=r'''
import {createMediaArchive} from './media-archive.js?v=46';
import {monthOf} from './book-stream.js?v=46';
const $=id=>document.getElementById(id);
const wait=async pred=>{for(let i=0;i<100;i++){if(pred())return;await new Promise(r=>setTimeout(r,60))}throw Error('wait timed out')};
const check=(v,msg)=>{if(!v)throw Error(msg)};
const now=new Date().toISOString(),older=new Date();older.setMonth(older.getMonth()-2);const old=older.toISOString();
const providers={storygraph:{state:'draft',note:''},goodreads:{state:'draft',note:''}};
const rec=(id,title,updatedAt)=>({id,title,creator:'Test Author',isbn:'',updatedAt,revision:'r1',queued:false,status:'reading',startDate:'2026-12-20',finishDate:'',rating:null,goodreadsRating:null,formats:[],review:'draft words',providers});
let records=[{...rec('a','Together',now),metadata:{goodreads:{title:'Together',creator:'Test Author',url:'https://www.goodreads.com/book/show/123',cover:'https://i.gr-assets.com/images/example.jpg',rating:4.15,ratings:12345,reviews:321},storygraph:{title:'Together',creator:'Test Author',url:'https://app.thestorygraph.com/books/example',rating:4.2,appeal:'Moods: tense; pace: fast'}}},{...rec('b','Earlier book',old),tags:{commonplace:['Historical fiction','Horror']}}];
let files=[{id:'captureA',kind:'book',modifiedTime:now,version:'1',hasDetails:true,detailVersion:'d1'},{id:'captureB',kind:'book',modifiedTime:old,version:'1',hasDetails:true,detailVersion:'d2'}];
const call=async (path,body)=>{
 if(path==='media-archive')return {files};
 if(path==='media-archive-details')return {details:{title:'TOGETHER',creator:'TEST AUTHOR',state:'identified',storygraph:'added',goodreads:'added'},detailVersion:body.id};
 if(path==='media-archive-reading-log')return {records};
 if(path==='media-archive-reading-save'){
  check(body.reviewFinished===false,'editing review resets completion');
  if(body.id==='a'){check(body.rating==='4.25'&&body.goodreadsRating==='4.25','shared rating');check(body.progressPercent==='47.5','shared progress');check(body.tags.commonplace.includes('Historical fiction')&&body.tags.goodreads===body.tags.storygraph,'shared autocomplete tags');}
  records=records.map(r=>r.id===body.id?{...r,...body,revision:'r2',updatedAt:now,queued:body.queue,providers}:r);return {records};
 }
 throw Error(path);
};
try{
 $('media-archive-view').hidden=false;const archive=createMediaArchive({getStore:()=>({call}),notify:()=>{}});archive.start();
 await wait(()=>$('archive-entries').textContent.includes('12,345 ratings')&&$('archive-entries').textContent.includes('View photo 2'));
 check($('archive-entries').children.length===1,'one book for two covers and one reading update');
 check($('archive-entries').querySelectorAll('.book-provider-summary').length===2,'one disclosure per service');
 check([...$('archive-entries').querySelectorAll('details')].every(d=>!d.open),'provider information collapsed');
 $('archive-entries').querySelector('summary').click();
 check($('archive-entries').querySelector('details').open,'triangle expands provider details');
 check($('archive-entries').querySelector('.reading-book-status').textContent==='Currently reading','own-line status');
 check(!$('archive-entries').querySelector('select'),'provider facts read-only on normal archive');
 check($('book-metadata-dialog').hidden&&$('book-metadata-dialog').tagName==='SECTION','metadata panel not a popup');
 check(![...$('archive-entries').querySelectorAll('button')].some(b=>/Book information|Record provider metadata/.test(b.textContent)),'metadata form not available in normal archive');
 check($('archive-entries').textContent.includes('Moods: tense'),'appeal factors');check($('archive-entries').textContent.includes('321 reviews'),'review count');
 check($('archive-entries').textContent.includes('Started 2026-12-20'),'personal reading start');
 $('reading-month').value=monthOf(old);$('reading-month').dispatchEvent(new Event('change'));
 check($('archive-entries').children.length===1&&$('archive-entries').textContent.includes('Earlier book'),'archive month');
 $('reading-search').value='Together';$('reading-search').dispatchEvent(new Event('input'));
 check($('archive-entries').children.length===1&&$('archive-entries').textContent.includes('Together'),'search all months');
 [...$('archive-entries').querySelectorAll('button')].find(b=>b.textContent==='Edit reading update').click();
 check($('reading-log-dialog').tagName==='SECTION'&&!$('reading-log-dialog').hidden,'inline editor');
 check($('reading-log-dialog').closest('article')?.dataset.readingId==='a','editor inside record');
 check($('reading-log-dialog').closest('article').querySelector('.reading-display').hidden,'summary not duplicated during edit');
 check($('reading-log-dialog').closest('article').querySelectorAll('#reading-status').length===1,'one status control');
 check($('reading-review-finished').disabled,'review locked when not finished');
 $('reading-format-print').click();$('reading-format-audiobook').click();$('reading-progress').value='47.5';
 document.querySelector('[data-rating="4.25"]').click();check($('reading-rating-value').textContent==='4.25 / 5','star visual rating');
 $('reading-tags-both').value='His';$('reading-tags-both').dispatchEvent(new Event('input'));
 check($('reading-tag-suggestions').textContent.includes('Historical fiction'),'tag history suggested');
 $('reading-tags-both').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));
 $('reading-tags-both').dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));
 check($('reading-tags-both').value==='Historical fiction, ','tab completes selected tag');
 const top=id=>$(id).getBoundingClientRect().top;
 check(Math.abs(top('reading-format-print')-top('reading-format-audiobook'))<2,'format checkboxes aligned');
 check($('reading-progress').getBoundingClientRect().left>$('reading-format-audiobook').getBoundingClientRect().right,'progress beside both checkboxes');
 $('reading-status').value='read';$('reading-status').dispatchEvent(new Event('change'));check(!$('reading-review-finished').disabled,'review finish enabled for read');
 $('reading-review-finished').checked=true;$('reading-review').value='more notes';$('reading-review').dispatchEvent(new Event('input'));check(!$('reading-review-finished').checked,'editing notes resets finish');
 $('reading-log-form').requestSubmit($('reading-log-form').querySelector('[value=draft]'));await wait(()=>$('reading-log-dialog').hidden);
 $('reading-search').value='Earlier';$('reading-search').dispatchEvent(new Event('input'));check($('archive-entries').textContent.includes('Earlier book'),'search older record');
 [...$('archive-entries').querySelectorAll('button')].find(b=>b.textContent==='Edit reading update').click();$('reading-log-form').requestSubmit($('reading-log-form').querySelector('[value=draft]'));await wait(()=>$('reading-log-dialog').hidden);
 $('reading-month').value=monthOf(now);$('reading-month').dispatchEvent(new Event('change'));check($('archive-entries').children.length===2,'updated old book moved into current month');
 check(document.documentElement.scrollWidth<=innerWidth,'no horizontal overflow');
 archive.stop();await fetch('/done',{method:'POST',body:JSON.stringify({ok:true,width:innerWidth})});
}catch(e){await fetch('/done',{method:'POST',body:JSON.stringify({ok:false,error:e.message})})}
'''.encode()
class Handler(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_GET(self):
  if self.path in ('/','/qa.js'):
   b=(root/'dist/index.html').read_text().replace('<script type="module" src="./app.js?v=46"></script>','<script type="module" src="/qa.js"></script>').encode() if self.path=='/' else js
   self.send_response(200);self.send_header('Content-Type','text/html' if self.path=='/' else 'text/javascript');self.end_headers();self.wfile.write(b);return
  super().do_GET()
 def do_POST(self):
  results.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))));self.send_response(200);self.end_headers();done.set()
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=root/'dist'));Thread(target=server.serve_forever,daemon=True).start()
for width in [1280,550,390]:
 done.clear();results.clear()
 with TemporaryDirectory() as profile:
  browser=Popen([os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),'--headless','--no-sandbox','--disable-gpu','--disable-background-networking','--no-first-run','--user-data-dir='+profile,'--window-size='+str(width)+',850',f'http://127.0.0.1:{server.server_port}/'],stdout=DEVNULL,stderr=DEVNULL)
  try:
   assert done.wait(30),results
   assert results[0]['ok'],results
   print('PASS unified reading stream',results)
  finally:browser.terminate();browser.wait(timeout=10)
server.shutdown()
