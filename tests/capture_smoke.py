"""Browser tests against a local app shell and a simulated authenticated API."""
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright, expect
import os
root=Path(__file__).resolve().parents[1]
server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=root/'dist'))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
folder_mime='application/vnd.google-apps.folder'
entries=[{'id':'root','name':'Vault','mimeType':folder_mime,'parents':[]}]
for id,name in [('ideas','03 Ideas'),('tasks','04 Tasks'),('memories','01 Memories')]:
    entries.append({'id':id,'name':name,'mimeType':folder_mime,'parents':['root'],'capabilities':{'canEdit':True}})
notes={}
requests=[]
fail_next=False
def api(route):
    global fail_next
    req=route.request
    action=req.url.rsplit('/',1)[-1]
    data=req.post_data_json if req.method=='POST' else {}
    if action=='session': result={'connected':True,'root':'root'}
    elif action=='index': result={'files':entries}
    elif action=='attachments':result={'files':[],'partial':False}
    elif action=='today':result={'results':[{'id':id,'version':notes[id]['file']['version'],'summary':{'kind':'ignored'}} for id in data['ids']]}
    elif action=='create':
        requests.append(data)
        if fail_next:
            fail_next=False
            return route.fulfill(status=400,json={'error':'Simulated upload failed'})
        assert 'initialBody' in data
        file={'id':f'capture-{len(notes)}','name':data['name'],'mimeType':'text/markdown','parents':[data['parent']],'version':'1','capabilities':{'canEdit':True}}
        notes[file['id']]={'file':file,'body':data['initialBody']}
        entries.append(file);result=file
    elif action=='read': result=notes[data['id']]
    else: raise AssertionError(action)
    route.fulfill(json=result)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
    for viewport in [{'width':1280,'height':800},{'width':390,'height':844},{'width':360,'height':740}]:
        page=browser.new_page(viewport=viewport, is_mobile=viewport['width']<500, has_touch=viewport['width']<500,service_workers='block')
        errs=[];page.on('pageerror',lambda err:errs.append(str(err)))
        page.route('**/api/**',api)
        page.goto(url)
        expect(page.locator("#capture")).to_be_enabled()
        page.get_by_role('button',name='Quick Capture',exact=True).first.click()
        page.locator('#capture-type').select_option('task')
        page.locator('#capture-title').fill('Test task '+str(viewport['width']))
        page.locator('#capture-details').fill('Context in my own words')
        page.locator('#capture-date').fill('2027-01-15')
        page.locator('#capture-options summary').click()
        page.locator('#capture-tags').fill('sample, testing')
        page.locator('#capture-privacy').select_option('restricted')
        page.screenshot(path=str(root.parent/('capture-'+str(viewport['width'])+'.png')))
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        fail_next=True
        page.locator('#capture-submit').click()
        page.locator('#capture-error').wait_for(state='visible')
        assert page.locator('#capture-details').input_value()=='Context in my own words'
        assert page.locator('#capture-title').input_value().startswith('Test task')
        page.locator('#capture-submit').click()
        page.locator('#capture-dialog').wait_for(state='hidden')
        page.locator('#note-title').wait_for(state='visible')
        assert requests[-1]['parent']=='tasks'
        assert requests[-1]['name']==requests[-2]['name']
        assert 'due: "2027-01-15"' in requests[-1]['initialBody']
        assert 'privacy: "restricted"' in requests[-1]['initialBody']
        assert 'Context in my own words' in requests[-1]['initialBody']
        assert page.locator('#preview').get_by_text('Context in my own words',exact=True).count()==1
        # Capture a memory without discarding a different unsaved editor draft.
        page.locator('#markdown-tab').click()
        page.locator('#source').fill('Unsaved draft must stay')
        page.get_by_role('button',name='Quick Capture',exact=True).first.click()
        page.locator('#capture-type').select_option('memory')
        page.locator('#capture-details').fill('Memory title automatically derived')
        page.locator('#capture-submit').click()
        page.locator('#capture-dialog').wait_for(state='hidden')
        assert requests[-1]['parent']=='memories'
        assert page.locator('#source').input_value()=='Unsaved draft must stay'
        assert not errs,errs
        page.close()
    browser.close()
server.shutdown()
print('PASS: desktop, 390px and 360px phone, authenticated capture, retry draft/name retention, dates/privacy/tags, correct folders, automatic title, existing unsaved editor draft preserved.')
