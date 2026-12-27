"""Desktop/mobile attachment library tests with a simulated authenticated vault."""
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright, expect
import base64, os
root=Path(__file__).resolve().parents[1]
server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=root/'dist'))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
png=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/8L8AAAAASUVORK5CYII=')
folder='application/vnd.google-apps.folder'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
    for width,height in [(1280,850),(390,844),(360,740)]:
        entries=[{'id':'root','name':'Vault','mimeType':folder,'parents':[]},{'id':'attach','name':'10 Attachments','mimeType':folder,'parents':['root']},{'id':'note','name':'Note.md','mimeType':'text/markdown','parents':['root'],'version':'1','capabilities':{'canEdit':True}}]
        files=[{'id':'photo','name':'Cover.png','path':'10 Attachments/Photos/Cover.png','size':str(len(png)),'mimeType':'image/png'},{'id':'pdf','name':'Sample.pdf','path':'10 Attachments/Sample.pdf','size':'1234','mimeType':'application/pdf'},{'id':'ebook','name':'Sample.epub','path':'10 Attachments/Sample.epub','size':'1234','mimeType':'application/epub+zip'}]
        saved=[];fail_once=[True]
        def api(route):
            req=route.request;action=req.url.split('/api/')[1].split('?')[0]
            if action=='session': result={'connected':True,'root':'root'}
            elif action=='index': result={'files':entries}
            elif action=='read': result={'file':entries[2],'body':'# A note\n'}
            elif action=='attachments': result={'files':files,'partial':False}
            elif action=='attachment-upload':
                assert req.headers['x-commonplace-filename']=='New%20cover.png'
                assert req.post_data_buffer==png
                if fail_once[0]:
                    fail_once[0]=False;return route.fulfill(status=503,json={'error':'Temporary failure'})
                f={'id':'new','name':'New cover.png','path':'10 Attachments/New cover.png','size':str(len(png)),'mimeType':'image/png'}
                files.insert(0,f);saved.append(f);result=f
            elif action=='attachment-content':
                return route.fulfill(status=200,content_type='image/png',body=png)
            elif action=='logout': result={'ok':True}
            else: raise AssertionError(action)
            route.fulfill(json=result)
        page=browser.new_page(viewport={'width':width,'height':height},is_mobile=width<500,has_touch=width<500,service_workers='block')
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.route('**/api/**',api)
        page.goto(url);expect(page.locator('#today-status')).to_contain_text('Checked')
        page.locator('#attachments-nav').click();expect(page.locator('#attachment-status')).to_contain_text('3 supported files')
        assert page.locator('#attachment-camera').get_attribute('capture')=='environment'
        page.get_by_role('button',name='Cover.png').click()
        expect(page.locator('#attachment-preview img')).to_be_visible()
        page.wait_for_function("document.querySelector('#attachment-preview img').naturalWidth>0")
        page.get_by_role('button',name='Sample.pdf').click()
        expect(page.get_by_role('link',name='Open PDF')).to_have_attribute('href','/api/attachment-content?id=pdf')
        page.get_by_role('button',name='Sample.epub').click();expect(page.locator('#attachment-preview')).to_contain_text('compatible reader')
        page.locator('#attachment-camera').set_input_files({'name':'New cover.png','mimeType':'image/png','buffer':png})
        expect(page.locator('#attachment-local-preview')).to_be_visible()
        page.locator('#attachment-upload').click();expect(page.locator('#attachment-error')).to_contain_text('Temporary failure')
        expect(page.locator('#attachment-name')).to_have_value('New cover.png')
        page.locator('#attachment-upload').click();expect(page.locator('#attachment-status')).to_contain_text('Uploaded New cover.png')
        expect(page.locator('#attachment-preview img')).to_be_visible()
        assert len(saved)==1
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.screenshot(path=str(root.parent/f'attachments-{width}.png'))
        page.locator('#attachments-close').click()
        if width<500:page.locator('#browse-toggle').click()
        page.locator('#file-list').get_by_role('button',name='Note').click()
        expect(page.locator('#note-title')).to_have_text('Note')
        page.locator('#edit-tab').click();page.locator('#source').fill('My unsaved draft')
        page.locator('#attachments-nav').click();page.get_by_role('button',name='New cover.png').click()
        page.get_by_role('button',name='Insert link in note').click()
        expect(page.locator('#source')).to_have_value('My unsaved draft\n\n[[10 Attachments/New cover.png]]\n')
        page.locator('#read-tab').click();page.locator('#preview').get_by_role('button',name='10 Attachments/New cover.png').click()
        expect(page.locator('#attachment-preview img')).to_be_visible()
        page.locator('#attachments-close').click()
        assert not errors,errors
        page.close()
    browser.close()
server.shutdown()
print('PASS: attachment list, camera file selection, photo preview, PDF and EPUB handling, upload retry, note link and draft protection at desktop and two mobile sizes.')
