"""Run from repo root with python tests/smoke.py (requires Playwright + Chromium)."""
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright
import os
root=Path(__file__).resolve().parents[1]
server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=root/'dist'))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1280,'height':800})
    errors=[]
    page.on('pageerror', lambda err:errors.append(str(err)))
    page.goto(url)
    page.get_by_role('button',name='Explore sample vault').click()
    page.locator('#note-title').get_by_text('Start Here',exact=True).wait_for()
    page.locator('.preview input').first.check()
    assert not page.locator('#save').is_disabled()
    page.locator('#save').click()
    assert page.locator('#save').is_disabled()
    page.get_by_role('button',name='Weekend ideas',exact=True).click()
    page.locator('#note-title').get_by_text('Weekend ideas',exact=True).wait_for()
    page.locator('#markdown-tab').click()
    page.locator('#source').fill('# New text\n\n<script>alert(1)</script>\n\n[[Things to do]]')
    page.locator('#save').click()
    page.locator('#read-tab').click()
    assert page.locator('#preview').get_by_text('<script>alert(1)</script>',exact=True).count()==1
    assert page.locator('#preview script').count()==0
    page.locator('#new-note').click()
    page.locator('#create-name').fill('New sample note')
    page.locator('#create-submit').click()
    page.locator('#note-title').get_by_text('New sample note',exact=True).wait_for()
    assert page.locator('#rich-editor').is_visible()
    page.locator('#search').fill('A reading list')
    page.locator('#file-list button').first.click()
    page.locator('#note-title').get_by_text('A reading list',exact=True).wait_for()
    page.screenshot(path=str(root.parent/'desktop-preview.png'))
    # Provider unit integration: simulate Drive API, including optimistic conflict.
    result=page.evaluate("""async()=>{
      const {Drive,FOLDER}=await import('./drive.js');
      let version='1', content='# Note', writes=0, calls=[];
      const root={id:'root-12345678',name:'Vault',mimeType:FOLDER,parents:[],version:'1'};
      const note={id:'test-note',name:'Note.md',mimeType:'text/markdown',parents:[root.id],version,capabilities:{canEdit:true}};
      const oldFetch=window.fetch;
      window.fetch=async(input,opts={})=>{
        let u=new URL(input), path=u.pathname;
        calls.push({path,method:opts.method||'GET'});
        const json=x=>new Response(JSON.stringify(x),{headers:{'Content-Type':'application/json'}});
        if(path.endsWith('/files')&&u.searchParams.get('q'))return json({files:[{...note,version}]});
        if(path.endsWith(root.id))return json(root);
        if(path.endsWith(note.id)){
          if(u.searchParams.get('alt')==='media')return new Response(content);
          if(opts.method==='PATCH'){writes++;content=opts.body;version=String(Number(version)+1);}
          return json({...note,version});
        }
        throw Error('Unexpected request '+u);
      };
      try{
        const d=new Drive('testing-token',3600,root.id);
        await d.index();
        const n=await d.read(note.id);
        const saved=await d.save(n,'# New');
        version='3';let conflict=false;try{await d.save(saved,'# Stale')}catch(e){conflict=e.message.includes('changed')}
        return {writes,content,conflict};
      }finally{window.fetch=oldFetch}
    }""")
    assert result=={'writes':1,'content':'# New','conflict':True},result
    assert not errors,errors
    page.close()
    phone=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,device_scale_factor=2,has_touch=True)
    phone.goto(url)
    phone.get_by_role('button',name='Explore sample vault').click()
    phone.locator('#note-title').get_by_text('Start Here',exact=True).wait_for()
    phone.screenshot(path=str(root.parent/'mobile-preview.png'))
    phone.get_by_role('button',name='Browse notes').click()
    assert phone.locator('#sidebar').is_visible()
    phone.locator('#search').fill('Weekend')
    phone.locator('#file-list button').first.click()
    phone.locator('#note-title').get_by_text('Weekend ideas',exact=True).wait_for()
    assert not phone.locator('#sidebar').is_visible()
    assert phone.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), 'horizontal overflow'
    browser.close()
server.shutdown()
print('PASS: desktop and phone navigation, Markdown rendering safety, task toggle, edit/save/create, search, simulated Drive save and stale-write conflict.')
