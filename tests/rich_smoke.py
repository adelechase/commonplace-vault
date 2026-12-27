"""Browser-level visual editing, heading cycling and Markdown roundtrip on desktop/mobile."""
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
initial='''---
type: memory
title: "A studio note"
privacy: personal
---

Cycle me

Bold italic underline strike highlight inlinecode

- [ ] An existing task

[[Related note]]

![[10 Attachments/Photo.png]]

```js
const sample = 1;
```

| First | Second |
| --- | --- |
| A | B |

> [!note]
> Keep this exact callout.

<script>alert("not executed")</script>
'''
def select(page,text):
    page.evaluate("""text=>{const root=document.querySelector('#rich-editor');root.focus();const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let n;while(n=walker.nextNode()){const i=n.textContent.indexOf(text);if(i>=0&&!n.parentElement.closest('[contenteditable=false]')){const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+text.length);const sel=getSelection();sel.removeAllRanges();sel.addRange(r);document.dispatchEvent(new Event('selectionchange'));return}}throw Error('Text not found: '+text)}""",text)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
    for width,height in [(1280,850),(390,844),(360,740)]:
        folder='application/vnd.google-apps.folder'
        entries=[{'id':'root','name':'Vault','mimeType':folder,'parents':[]},{'id':'note','name':'A studio note.md','mimeType':'text/markdown','parents':['root'],'version':'1','capabilities':{'canEdit':True}}]
        note_body=[initial];saved=[]
        def api(route):
            req=route.request;action=req.url.split('/api/')[1].split('?')[0]
            if action=='session':result={'connected':True,'root':'root'}
            elif action=='index':result={'files':entries}
            elif action=='attachments':result={'files':[],'partial':False}
            elif action=='read':result={'file':entries[1],'body':note_body[0]}
            elif action=='save':
                data=req.post_data_json;assert data['version']==entries[1]['version'];note_body[0]=data['body'];saved.append(data['body']);entries[1]['version']=str(int(entries[1]['version'])+1);result={'file':entries[1],'body':note_body[0]}
            else:raise AssertionError(action)
            route.fulfill(json=result)
        page=browser.new_page(viewport={'width':width,'height':height},is_mobile=width<500,has_touch=width<500,service_workers='block')
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.route('**/api/**',api)
        page.goto(url);expect(page.locator('#studio-heading')).to_be_visible()
        if width<500:page.locator('#browse-toggle').click()
        page.locator('#file-list').get_by_role('button',name='A studio note').click()
        expect(page.locator('#note-title')).to_have_text('A studio note')
        expect(page.locator('#preview .cp-task-check')).to_be_visible()
        assert page.locator('#preview script').count()==0
        page.locator('#edit-tab').click();expect(page.locator('#rich-editor')).to_be_visible()
        # All toolbar groups scroll together; the first group must not overlay the rest.
        if width<500:
            toolbar=page.locator('#rich-toolbar')
            first_group=toolbar.locator('.rich-tools-group').first
            assert first_group.evaluate("el=>getComputedStyle(el).position")!='sticky'
            before=first_group.evaluate('el=>el.getBoundingClientRect().left')
            toolbar.evaluate('el=>el.scrollLeft=el.scrollWidth')
            assert toolbar.evaluate('el=>el.scrollLeft')>0
            assert first_group.evaluate('el=>el.getBoundingClientRect().right')<toolbar.evaluate('el=>el.getBoundingClientRect().left')
            assert first_group.evaluate('el=>el.getBoundingClientRect().left')<before
            toolbar.evaluate('el=>el.scrollLeft=0')
        # Opening the visual editor must not alter the original bytes.
        assert page.locator('#source').input_value()==initial
        select(page,'Cycle me')
        for level in [1,2,3,4,5,6,1]:
            page.locator('#rich-heading').click()
            selector=f'h{level}'
            expect(page.locator('#rich-editor '+selector).filter(has_text='Cycle me')).to_have_count(1)
            md=page.locator('#source').input_value()
            assert '#'*level+' Cycle me' in md,md
            assert 'commonplace:h7' not in md
        # Undo and redo heading cycle including rollover.
        page.get_by_role('button',name='Undo',exact=True).click();expect(page.locator('#rich-editor h6')).to_have_text('Cycle me')
        page.get_by_role('button',name='Redo',exact=True).click();expect(page.locator('#rich-editor h1')).to_have_text('Cycle me')
        for word,command,expected in [('Bold','Bold','**Bold**'),('italic','Italic','*italic*'),('underline','Underline','<u>underline</u>'),('strike','Strikethrough','~~strike~~'),('highlight','Highlight','==highlight=='),('inlinecode','Inline code','`inlinecode`')]:
            select(page,word);page.get_by_role('button',name=command,exact=True).click()
            assert expected in page.locator('#source').input_value(),(expected,page.locator('#source').input_value(),page.locator('#rich-editor').inner_html())
        page.locator('#rich-editor input[type=checkbox]').first.check()
        md=page.locator('#source').input_value()
        assert '- [x] An existing task' in md,md
        for fragment in ['title: "A studio note"','[[Related note]]','![[10 Attachments/Photo.png]]','const sample = 1;','| First','> [!note]','> Keep this exact callout.','<script>alert("not executed")</script>']:
            assert fragment in md,(fragment,md)
        page.locator('#save').click();expect(page.locator('#save-state')).to_have_text('Saved in Drive')
        assert saved[-1]==md
        page.locator('#read-tab').click();expect(page.locator('#preview strong').filter(has_text='Bold')).to_be_visible()
        expect(page.locator('#preview mark').filter(has_text='highlight')).to_be_visible()
        expect(page.locator('#preview .cp-task-check')).to_be_checked()
        assert page.locator('#preview script').count()==0
        page.locator('#markdown-tab').click();expect(page.locator('#source')).to_be_visible()
        assert page.locator('#source').input_value()==md
        page.locator('#edit-tab').click();expect(page.locator('#rich-editor h1')).to_have_text('Cycle me')
        # Add more standard blocks from the toolbar, not by typing Markdown.
        page.locator('#markdown-tab').click();page.locator('#source').fill(md+'\n\nBullet line\n\nNumber line\n\nChecklist line\n\nQuote line\n\nCode line\n\nLink text\n\nWiki text\n\nTable spot\n\nDivider spot\n')
        page.locator('#edit-tab').click()
        for word,command,fragment in [('Bullet line','Bulleted list','- Bullet line'),('Number line','Numbered list','1. Number line'),('Checklist line','Checklist','- [ ] Checklist line'),('Quote line','Blockquote','> Quote line'),('Code line','Code block','```\nCode line')]:
            select(page,word);page.get_by_role('button',name=command,exact=True).click()
            assert fragment in page.locator('#source').input_value(),(fragment,page.locator('#source').input_value())
        select(page,'Link text');page.once('dialog',lambda d:d.accept('https://example.test/'));page.get_by_role('button',name='Web link',exact=True).click()
        assert '[Link text](https://example.test/)' in page.locator('#source').input_value()
        select(page,'Wiki text');page.once('dialog',lambda d:d.accept('My project'));page.get_by_role('button',name='Obsidian note link',exact=True).click()
        assert '[[My project]]' in page.locator('#source').input_value()
        select(page,'Table spot');page.get_by_role('button',name='Insert table',exact=True).click()
        assert page.locator('#rich-editor table').count()==2
        select(page,'Cell');page.get_by_role('button',name='Add table row',exact=True).click()
        select(page,'Cell');page.get_by_role('button',name='Add table column',exact=True).click()
        assert page.locator('#rich-editor table').last.locator('tr').count()==3
        assert page.locator('#rich-editor table').last.locator('tr').first.locator('th').count()==3
        select(page,'Divider spot');page.get_by_role('button',name='Horizontal divider',exact=True).click()
        assert page.locator('#rich-editor hr').count()>=1
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.screenshot(path=str(root.parent/f'visual-editor-{width}.png'))
        assert not errors,errors
        page.close()
    browser.close()
server.shutdown()
print('PASS: H1–H6 cycle and rollover, undo/redo, formatting, protected blocks, Markdown/Read modes, save, desktop and two mobile widths.')
