"""Test actual dashboard UI using Chromium against a simulated private vault."""
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from datetime import date, timedelta
from playwright.sync_api import sync_playwright, expect
import os
root=Path(__file__).resolve().parents[1]
server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=root/'dist'))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
folder_mime='application/vnd.google-apps.folder'
today=date.today().isoformat(); yesterday=(date.today()-timedelta(days=1)).isoformat(); tomorrow=(date.today()+timedelta(days=1)).isoformat()
def fixture():
    entries=[{'id':'root','name':'Vault','mimeType':folder_mime,'parents':[]}]
    for id,name in [('ideas','03 Ideas'),('tasks','04 Tasks'),('memories','01 Memories'),('projects','05 Projects'),('system','99 System')]:
        entries.append({'id':id,'name':name,'mimeType':folder_mime,'parents':['root'],'capabilities':{'canEdit':True}})
    notes={}
    def add(id,title,parent,props):
        f={'id':id,'name':title+'.md','parents':[parent],'mimeType':'text/markdown','version':'1','modifiedTime':today+'T12:00:00Z','capabilities':{'canEdit':True}}
        entries.append(f);notes[id]={'file':f,'body':'---\n'+props+'\ntitle: "'+title+'"\n---\n# '+title+'\n'}
    add('overdue','Submit application','tasks','type: task\nstatus: next\ndue: '+yesterday)
    add('due','Call supplier','tasks','type: task\nstatus: doing\ndue: '+today)
    add('no-due','Read project notes','tasks','type: task\nstatus: inbox')
    add('done','Completed task','tasks','type: task\nstatus: done\ndue: '+today)
    add('project','Library display plan','projects','type: project\nstatus: active\ntarget_date: '+tomorrow)
    add('paused','Paused project','projects','type: project\nstatus: paused')
    add('idea','Display idea','ideas','type: idea\ncreated: '+today)
    add('memory','First memory','memories','type: memory\ncreated: '+yesterday)
    add('restricted','Private memory','memories','type: memory\ncreated: '+today+'\nprivacy: restricted')
    add('system-note','System task','system','type: task\nstatus: next\ndue: '+today)
    add('navigation','Tasks navigation','tasks','type: navigation')
    return entries,notes
def summarize_fixture(n):
    f=n['file']
    props={}
    if n['body'].startswith('---\n'):
        for line in n['body'].split('---',2)[1].splitlines():
            if ':' in line:
                k,v=line.split(':',1);props[k]=v.strip().strip('"')
    if props.get('type') not in ['task','idea','memory','project']:summary={'kind':'ignored'}
    elif props.get('privacy')=='restricted':summary={'kind':'restricted'}
    else:
        record={k:props.get(k,'') for k in ['type','status','created','updated','due','scheduled','target_date','occurred_on','completed_on','priority']}
        record.update({'id':f['id'],'title':props.get('title',f['name'].removesuffix('.md')),'modifiedTime':f.get('modifiedTime','')})
        summary={'kind':'record','record':record}
    return {'id':f['id'],'version':f['version'],'summary':summary}
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
    for width,height in [(1280,850),(390,844),(360,740)]:
        entries,notes=fixture();calls=[];batch_calls=[]
        def api(route):
            req=route.request;action=req.url.rsplit('/',1)[-1]
            data=req.post_data_json if req.method=='POST' else {}
            if action=='session': result={'connected':True,'root':'root'}
            elif action=='index': result={'files':([f for f in entries if f['id']=='root' or 'root' in f.get('parents',[])] if data.get('shallow') else entries)}
            elif action=='folder': result={'files':[f for f in entries if f['id']==data['id'] or data['id'] in f.get('parents',[])]}
            elif action=='attachments': result={'files':[],'partial':False}
            elif action=='today':
                batch_calls.extend(data['ids']);result={'results':[summarize_fixture(notes[id]) for id in data['ids']]}
            elif action=='read': calls.append(data['id']);result=notes[data['id']]
            elif action=='create':
                f={'id':'new-capture','name':data['name'],'parents':[data['parent']],'mimeType':'text/markdown','version':'1','capabilities':{'canEdit':True}}
                entries.append(f);notes[f['id']]={'file':f,'body':data['initialBody']};result=f
            else: raise AssertionError(action)
            route.fulfill(json=result)
        page=browser.new_page(viewport={'width':width,'height':height},is_mobile=width<500,has_touch=width<500,service_workers='block')
        errors=[];page.on('pageerror',lambda err:errors.append(str(err)));page.route('**/api/**',api)
        page.goto(url);expect(page.locator('#studio-heading')).to_be_visible();expect(page.locator('#today-status')).to_contain_text('Checked ');page.locator('#studio-today-link').click();expect(page.locator('#today-status')).to_contain_text('Checked ')
        expect(page.get_by_role('heading',name='Today',exact=True)).to_be_visible()
        expect(page.locator('.today-stat strong')).to_have_text(['3','1','1'])
        expect(page.get_by_role('heading',name='Upcoming deadlines')).to_be_visible()
        assert page.locator('#today-content').get_by_text('Display idea',exact=True).count()==1
        assert page.locator('#today-content').get_by_text('First memory',exact=True).count()==1
        for hidden in ['Private memory','System task','Completed task','Paused project','Tasks navigation']:
            assert hidden not in page.locator('#today-content').inner_text()
        assert 'system-note' not in batch_calls
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.screenshot(path=str(root.parent/f'today-{width}.png'),full_page=True)
        page.locator('#today-content').get_by_role('button',name='Display idea',exact=False).click()
        expect(page.locator('#note-title')).to_have_text('Display idea')
        page.locator('#markdown-tab').click();page.locator('#source').fill('Unsaved edit')
        page.once('dialog',lambda d:d.dismiss());page.locator('#studio-nav' if width>=500 else '#mobile-studio').click()
        expect(page.locator('#source')).to_have_value('Unsaved edit')
        count=len(batch_calls)
        page.once('dialog',lambda d:d.accept());page.locator('#studio-nav' if width>=500 else '#mobile-studio').click();page.locator('#studio-today-link').click()
        expect(page.locator('#today-status')).to_contain_text('Checked ')
        assert len(batch_calls)==count, 'unchanged notes should be reused'
        notes['due']['file']['version']='2'
        page.locator('#studio-nav' if width>=500 else '#mobile-studio').click();page.locator('#studio-today-link').click();expect(page.locator('#today-status')).to_contain_text('Checked ')
        assert batch_calls[count:]==['due'],batch_calls[count:]
        page.locator('#today-capture').click()
        page.locator('#capture-type').select_option('idea')
        page.locator('#capture-title').fill('Another idea')
        page.locator('#capture-details').fill('A new thought')
        page.locator('#capture-submit').click()
        expect(page.locator('#note-title')).to_contain_text('Another idea')
        page.locator('#studio-nav' if width>=500 else '#mobile-studio').click();page.locator('#studio-today-link').click()
        expect(page.locator('#today-content')).to_contain_text('Another idea')
        assert not errors,errors
        page.close()
    # Bounded scan must report incomplete coverage, and a failed read never implies no tasks.
    entries,notes=fixture()
    for i in range(45):
        id=f'more-{i:02d}'
        f={'id':id,'name':id+'.md','parents':['tasks'],'mimeType':'text/markdown','version':'1','modifiedTime':today+'T12:00:00Z'}
        entries.append(f);notes[id]={'file':f,'body':'---\ntype: task\nstatus: inbox\n---\n# '+id}
    def large_api(route):
        action=route.request.url.rsplit('/',1)[-1]
        if action=='session': result={'connected':True,'root':'root'}
        elif action=='index': result={'files':entries}
        elif action=='attachments': result={'files':[],'partial':False}
        elif action=='today':
            result={'results':[{'id':id,'error':True} if id=='more-00' else summarize_fixture(notes[id]) for id in route.request.post_data_json['ids']]}
        elif action=='read':
            id=route.request.post_data_json['id']
            if id=='more-00': return route.fulfill(status=400,json={'error':'Simulated read failure'})
            result=notes[id]
        else: raise AssertionError(action)
        route.fulfill(json=result)
    big=browser.new_page(service_workers='block');big.route('**/api/**',large_api)
    big.goto(url);expect(big.locator('#studio-heading')).to_be_visible();big.locator('#studio-today-link').click()
    expect(big.locator('#today-status')).to_contain_text('Checked 40 of 55')
    expect(big.locator('#today-status')).to_contain_text('could not be read')
    expect(big.locator('#today-status')).to_contain_text('Results are partial')
    big.locator('#today-more').click()
    expect(big.locator('#today-status')).to_contain_text('Checked 55 of 55')
    expect(big.locator('#today-more')).to_be_hidden()
    expect(big.locator('.today-stat strong')).to_have_text(['47','1','1'])
    big.close()
    # Hold the full vault index response. Root navigation and Capture remain available;
    # opening a folder lazily and a note must not wait for the full scan.
    entries,notes=fixture();pending=[]
    def slow_api(route):
        action=route.request.url.rsplit('/',1)[-1]
        data=route.request.post_data_json if route.request.method=='POST' else {}
        if action=='session':result={'connected':True,'root':'root'}
        elif action=='index':
            if not data.get('shallow'):pending.append(route);return
            result={'files':[f for f in entries if f['id']=='root' or 'root' in f.get('parents',[])]}
        elif action=='folder':result={'files':[f for f in entries if f['id']==data['id'] or data['id'] in f.get('parents',[])]}
        elif action=='read':result=notes[data['id']]
        elif action=='attachments':result={'files':[],'partial':False}
        elif action=='today':result={'results':[summarize_fixture(notes[id]) for id in data['ids']]}
        else:raise AssertionError(action)
        route.fulfill(json=result)
    slow=browser.new_page(service_workers='block');slow.route('**/api/**',slow_api);slow.goto(url)
    expect(slow.locator('#today-status')).to_contain_text('background')
    expect(slow.locator('#capture')).to_be_enabled()
    slow.locator('#folder-nav').get_by_role('button',name='04 Tasks').click()
    slow.locator('#file-list').get_by_role('button',name='Call supplier').click()
    expect(slow.locator('#note-title')).to_have_text('Call supplier')
    assert pending
    pending.pop().fulfill(json={'files':entries})
    expect(slow.locator('#today-status')).to_contain_text('Checked')
    expect(slow.locator('#note-title')).to_have_text('Call supplier')
    slow.close()
    browser.close()
server.shutdown()
print('PASS: Today landing, task/deadline counts, recent captures, active projects, excluded notes, safe note navigation, unsaved draft protection and live-update after capture on desktop and two mobile widths.')
