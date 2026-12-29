// Cache only a fixed list of public app-shell assets, never Drive requests or notes.
const CACHE='commonplace-shell-persistent-mega-journal-v37';
const SHELL=['./','./index.html','./styles.css','./studio-style.css?v=37','./studio.js?v=30','./photo-metadata.js','./fonts/fraunces.woff','./fonts/dm-sans.woff','./fonts/dm-sans-bold.woff','./app.js?v=37','./media-archive.js?v=37','./reading-log.js?v=37','./book-stream.js?v=37','./view-state.js?v=34','./capture.js','./today.js?v=30','./attachments.js','./attachment-ui.js?v=24','./drive.js','./markdown.js','./rich-markdown.js','./rich-editor.js','./session-drive.js?v=30','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('commonplace-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||e.request.headers.has('Authorization'))return;
  const allowed=SHELL.map(x=>new URL(x,self.registration.scope).href);
  if(!allowed.includes(e.request.url))return;
  e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)));
});
