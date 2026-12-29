"""Verify the approved creative views with synthetic vault data, not production notes."""
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright, expect
import os,base64
root=Path(__file__).resolve().parents[1]
server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=root/'dist'))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
folder='application/vnd.google-apps.folder'
png=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/8L8AAAAASUVORK5CYII=')
sample_dir=os.environ.get('STUDIO_TEST_PHOTOS')
def image(id):
    f=Path(sample_dir)/('5.jpg' if id=='vessel' else '4.jpg') if sample_dir else None
    return (f.read_bytes(),'image/jpeg') if f and f.exists() else (png,'image/png')
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
    for width,height in [(1280,850),(390,844),(360,740)]:
        entries=[{'id':'root','name':'Vault','mimeType':folder,'parents':[]}]
        for id,name in [('projects','05 Projects'),('journal','02 Journal'),('collections','09 Collections'),('attach','10 Attachments'),('idea','03 Ideas'),('tasks','04 Tasks'),('memories','01 Memories')]:
            entries.append({'id':id,'name':name,'mimeType':folder,'parents':['root'],'capabilities':{'canEdit':True}})
        notes={}
        def add(id,title,parent,body):
            f={'id':id,'name':title+'.md','parents':[parent],'mimeType':'text/markdown','version':'1','modifiedTime':'2026-12-27T18:00:00Z','capabilities':{'canEdit':True}}
            entries.append(f);notes[id]={'file':f,'body':body}
        add('project','Pierced vessels','projects','# Pierced vessels\n\nRecord the changes in the pattern study.\n')
        add('project2','Surface research','projects','# Surface research\n\nKeep references for the next series.')
        add('entry','Portfolio studies','journal','# Portfolio studies\n\n![[10 Attachments/Vessel.png]]\n\n## Notes & references\nA sample studio entry.')
        add('entry2','Pattern references','journal','# Pattern references\n\nA note about a reference.')
        add('restricted','Restricted entry','journal','---\nprivacy: restricted\n---\nDO NOT SHOW THIS EXCERPT')
        add('research','Exhibition research','collections','# Exhibition research')
        media=[{'id':'vessel','name':'Vessel.png','path':'10 Attachments/Vessel.png','mimeType':'image/png','modifiedTime':'2026-12-27T19:00:00Z'},{'id':'bowl','name':'Lidded bowl.png','path':'10 Attachments/Lidded bowl.png','mimeType':'image/png','modifiedTime':'2026-12-27T18:00:00Z'},{'id':'pdf','name':'Call for entries.pdf','path':'10 Attachments/Call for entries.pdf','mimeType':'application/pdf','modifiedTime':'2026-12-27T17:00:00Z'}]
        def api(route):
            req=route.request;action=req.url.split('/api/')[1].split('?')[0];data=req.post_data_json if req.method=='POST' and action!='attachment-upload' else {}
            if action=='session':result={'connected':True,'root':'root'}
            elif action=='index':result={'files':[f for f in entries if f['id']=='root' or 'root' in f.get('parents',[])] if data.get('shallow') else entries}
            elif action=='folder':result={'files':[f for f in entries if f['id']==data['id'] or data['id'] in f.get('parents',[])]}
            elif action=='read':result=notes[data['id']]
            elif action=='today':result={'results':[{'id':id,'version':'1','summary':{'kind':'record','record':{'id':id,'type':'project','status':'active','title':notes[id]['file']['name'].removesuffix('.md'),'cover':'10 Attachments/Vessel.png' if id=='project' else '','created':'','updated':'','due':'','scheduled':'','targetDate':'','occurredOn':'','completedOn':'','priority':'','modifiedTime':'2026-12-27T18:00:00Z'}} if id in ['project','project2'] else {'kind':'ignored'}} for id in data['ids']]}
            elif action=='attachments':result={'files':media,'partial':False}
            elif action=='attachment-content':
                id=req.url.split('id=')[1].split('&')[0];bytes_,mime=image(id);return route.fulfill(status=200,body=bytes_,content_type=mime)
            elif action=='save':
                n=notes[data['id']];n['body']=data['body'];n['file']['version']='2';result=n
            else:raise AssertionError(action)
            route.fulfill(json=result)
        page=browser.new_page(viewport={'width':width,'height':height},is_mobile=width<500,has_touch=width<500,service_workers='block')
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.route('**/api/**',api)
        page.goto(url)
        expect(page.locator('#studio-heading')).to_be_visible();expect(page.locator('#studio-projects')).to_contain_text('Pierced vessels')
        expect(page.locator('#studio-media img')).to_have_count(1);expect(page.locator('#studio-projects img')).to_have_count(1)
        assert len(set(page.locator('#studio-view img.creative-cover').evaluate_all('(imgs)=>imgs.map(i=>i.src)')))==2
        page.wait_for_function("Array.from(document.querySelectorAll('#studio-media img')).every(i=>i.naturalWidth>0)")
        expect(page.locator('#studio-projects')).to_contain_text('Record the changes in the pattern study.')
        page.locator('#studio-project-index').get_by_role('button',name='Surface research',exact=False).click()
        expect(page.locator('#studio-projects')).to_contain_text('Keep references for the next series.')
        page.locator('#studio-project-index').get_by_role('button',name='Pierced vessels',exact=False).click()
        expect(page.locator('#studio-projects img')).to_have_count(1)
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.screenshot(path=str(root.parent/f'studio-home-{width}.png'),full_page=True)
        page.locator('#cabinet-nav' if width>=500 else '#mobile-cabinet').click()
        expect(page.locator('#cabinet-heading')).to_be_visible()
        expect(page.locator('#cabinet-grid .cabinet-item')).to_have_count(9)
        page.locator('#cabinet-filters button[data-filter=photo]').click();expect(page.locator('#cabinet-grid .cabinet-item')).to_have_count(2)
        page.locator('#cabinet-filters button[data-filter=all]').click()
        page.locator('#cabinet-list-view').click()
        expect(page.locator('#cabinet-grid .archive-file')).to_have_count(9)
        expect(page.locator('#cabinet-size')).to_be_disabled()
        page.locator('#cabinet-grid-view').click()
        expect(page.locator('#cabinet-grid .contact-item')).to_have_count(2)
        page.locator('#cabinet-size').fill('3')
        expect(page.locator('#cabinet-grid')).to_have_attribute('data-size','3')
        page.locator('#cabinet-size').fill('2')
        page.screenshot(path=str(root.parent/f'studio-cabinet-{width}.png'),full_page=True)
        page.locator('#cabinet-search').fill('call for entries');expect(page.locator('#cabinet-grid .cabinet-item')).to_have_count(1)
        page.locator('#cabinet-grid .cabinet-item').click();expect(page.locator('#attachment-preview')).to_contain_text('Call for entries.pdf');page.locator('#attachments-close').click()
        page.locator('#journal-nav' if width>=500 else '#mobile-journal').click()
        expect(page.locator('#journal-heading')).to_be_visible();expect(page.locator('#journal-entries')).to_contain_text('Portfolio studies')
        expect(page.locator('#journal-entries')).to_contain_text('A sample studio entry.')
        expect(page.locator('#journal-entries .notebook-excerpt img')).to_have_count(1)
        assert 'DO NOT SHOW THIS EXCERPT' not in page.locator('#journal-entries').inner_text()
        page.screenshot(path=str(root.parent/f'archive-notebook-{width}.png'),full_page=True)
        page.locator('#journal-entries').get_by_role('button',name='Portfolio studies',exact=False).click()
        expect(page.locator('#note-title')).to_have_text('Portfolio studies')
        expect(page.locator('#preview .note-attachment img')).to_be_visible()
        if width>=500:expect(page.locator('#editor-siblings')).to_contain_text('Pattern references')
        page.screenshot(path=str(root.parent/f'studio-journal-{width}.png'),full_page=True)
        page.locator('#markdown-tab').click();page.locator('#source').fill('A new draft');page.once('dialog',lambda d:d.dismiss())
        page.locator('#cabinet-nav' if width>=500 else '#mobile-cabinet').click();expect(page.locator('#source')).to_have_value('A new draft')
        page.locator('#save').click();expect(page.locator('#save-state')).to_have_text('Saved in Drive')
        assert not errors,errors
        page.close()
    browser.close()
server.shutdown()
print('PASS: Studio home, Cabinet mixed media/filter/search, journal entries and inline attachment, desktop/mobile, unsaved draft safety.')
