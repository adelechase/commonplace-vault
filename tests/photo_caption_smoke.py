"""Browser sequencing test using only synthetic images; never production vault data."""
import base64
import os
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Event, Thread, Lock
from subprocess import Popen, DEVNULL
from tempfile import TemporaryDirectory
import time

root=Path(__file__).resolve().parents[1]
png=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/8L8AAAAASUVORK5CYII=')
html=b"""<!doctype html><style>img{width:100px;height:100px;display:block}span{display:block}</style><main></main>
<script type=module>
import {makePhotoCaption} from '/photo-metadata.js';
for(const id of ['a','b']){
  const img=document.createElement('img');img.className='creative-cover';img.src='/api/attachment-content?id='+id;
  const main=document.querySelector('main');main.append(img,makePhotoCaption({name:id+'.png',id,size:68},img.src));
}
const t=setInterval(()=>{if(document.querySelectorAll('.photo-date').length===2){
 clearInterval(t);fetch('/done?ok='+[...document.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth>0));
}},100);
</script>"""
events=[];done=Event();lock=Lock()
class Handler(SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        if self.path=='/test':
            self.send_response(200);self.send_header('Content-Type','text/html');self.end_headers();self.wfile.write(html);return
        if self.path.startswith('/done'):
            with lock:events.append(self.path)
            self.send_response(200);self.end_headers();done.set();return
        if self.path.startswith('/api/attachment-content'):
            metadata=bool(self.headers.get('Range'))
            with lock:events.append(('metadata' if metadata else 'photo-start',self.path))
            if not metadata:time.sleep(0.7 if self.path.endswith('b') else 0.2)
            self.send_response(206 if metadata else 200);self.send_header('Content-Type','image/png');self.send_header('Cache-Control','no-store')
            self.send_header('Content-Length',str(len(png)));self.end_headers();self.wfile.write(png);self.wfile.flush()
            if not metadata:
                with lock:events.append(('photo-end',self.path))
            return
        if self.path=='/photo-parser.js':
            with lock:events.append(('parser',self.path))
        super().do_GET()
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=root/'dist'))
Thread(target=server.serve_forever,daemon=True).start()
chrome=os.environ.get('CHROMIUM_PATH','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
with TemporaryDirectory() as profile:
    browser=Popen([chrome,'--headless','--disable-gpu','--disable-background-networking','--no-first-run','--no-default-browser-check','--user-data-dir='+profile,'--window-size=800,800',f'http://127.0.0.1:{server.server_port}/test'],stdout=DEVNULL,stderr=DEVNULL)
    try:
        assert done.wait(25),events
        ends=[i for i,e in enumerate(events) if isinstance(e,tuple) and e[0]=='photo-end']
        starts=[i for i,e in enumerate(events) if isinstance(e,tuple) and e[0] in ('metadata','parser')]
        assert len(ends)==2 and len(starts)==3 and max(ends)<min(starts),events
        assert '/done?ok=true' in events,events
        print('PASS: both delayed photographs finished before any EXIF fetch or parser load; both captions rendered.')
    finally:
        browser.terminate();browser.wait(timeout=10);server.shutdown()
