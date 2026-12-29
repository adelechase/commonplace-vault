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
import struct,zlib,json

root=Path(__file__).resolve().parents[1]
png=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/8L8AAAAASUVORK5CYII=')
# Add a synthetic EXIF TIFF to the test PNG, without using any private photo.
tiff=bytearray(256)
struct.pack_into('<2sHI',tiff,0,b'II',42,8)
def entry(pos,tag,typ,count,value):struct.pack_into('<HHII',tiff,pos,tag,typ,count,value)
struct.pack_into('<H',tiff,8,2);entry(10,0x8769,4,1,38);entry(22,0x8825,4,1,68)
struct.pack_into('<H',tiff,38,2);entry(40,0x9003,2,20,122);entry(52,0x9011,2,7,142)
struct.pack_into('<H',tiff,68,4);entry(70,1,2,2,78);entry(82,2,5,3,150);entry(94,3,2,2,87);entry(106,4,5,3,174)
tiff[122:142]=b'2026:11:16 13:27:06\0';tiff[142:149]=b'-05:00\0'
for addr,nums in [(150,[23,30,0]),(174,[45,15,0])]:
    for i,n in enumerate(nums):struct.pack_into('<II',tiff,addr+i*8,n,1)
chunk=b'eXIf'+tiff
png=png[:33]+struct.pack('>I',len(tiff))+chunk+struct.pack('>I',zlib.crc32(chunk)&0xffffffff)+png[33:]
html=b"""<!doctype html><link rel=stylesheet href=/styles.css><link rel=stylesheet href=/studio-style.css><style>img{width:100px;height:100px;display:block}span{display:block}</style><header class=topbar><button id=capture class="primary capture-top">+</button></header><main></main><footer id=address-credit hidden></footer><button class='primary attachment-button'>clip</button>
<script type=module>
import {makePhotoCaption,makeLocationEditor,setPhotoAddressEnabled} from '/photo-metadata.js';
setPhotoAddressEnabled(true);
for(const id of ['a','b']){
  const img=document.createElement('img');img.className='creative-cover';img.src='/api/attachment-content?id='+id;
  const main=document.querySelector('main');const file={name:id+'.png',id:'testphoto-'+id+'123456',version:'v1',size:336};main.append(img,makePhotoCaption(file,img.src));if(id==='a')main.append(makeLocationEditor(file,img.src));
}
const waitFor=async fn=>{for(let i=0;i<150;i++){if(fn())return;await new Promise(r=>setTimeout(r,100))}throw Error('Timed out')};
const locations=()=>[...document.querySelectorAll('.photo-location')];
await waitFor(()=>locations().length===3&&locations().every(x=>x.textContent.includes('123 Example Street')));
document.querySelector('.photo-location-editor .text-action').click();
document.querySelector('.location-edit-form input').value='987 Corrected Avenue';
document.querySelector('.location-edit-form button[type=submit]').click();
await waitFor(()=>locations().filter(x=>x.textContent==='987 Corrected Avenue').length===2);
const isolated=locations().filter(x=>x.textContent.includes('123 Example Street')).length===1;
document.querySelector('.photo-location-editor .text-action').click();
[...document.querySelectorAll('.location-edit-actions button')].find(b=>b.textContent==='Use automatic').click();
await waitFor(()=>locations().every(x=>x.textContent.includes('123 Example Street')));
fetch('/done?ok='+ (isolated&&[...document.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth>0)&&getComputedStyle(document.querySelector('#capture')).backgroundColor==='rgba(0, 0, 0, 0)'&&getComputedStyle(document.querySelector('.attachment-button')).backgroundColor==='rgba(0, 0, 0, 0)'));
</script>"""
events=[];done=Event();lock=Lock()
class Handler(SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_POST(self):
        body=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert body['photo']['version']=='v1'
        if self.path=='/api/photo-location-edit':
            with lock:events.append(('edit',body))
            result={'ok':True,'reset':True} if body.get('reset') else {'enabled':True,'manual':True,'address':body['address']}
        else:
            assert self.path=='/api/photo-location'
            assert body['lat']==23.5 and body['lon']==-45.25,body
            with lock:events.append(('geocode',self.path))
            result={'enabled':True,'address':'123 Example Street, Example City','attribution':'Test map data'}
        data=json.dumps(result).encode()
        self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(data)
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
        assert len([e for e in events if isinstance(e,tuple) and e[0]=='edit'])==2,events
        print('PASS: both delayed photographs finished before any EXIF fetch or parser load; per-photo edit updates both copies, other photo unchanged, reset works; plus and paperclip backgrounds transparent.')
    finally:
        browser.terminate();browser.wait(timeout=10);server.shutdown()
