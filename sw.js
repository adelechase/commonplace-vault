// Cache only a fixed list of public app-shell assets, never Drive requests or notes.
const CACHE='commonplace-shell-persistent-mega-journal-v11';
const SHELL=['./','./index.html','./styles.css','./studio-style.css','./studio.js','./fonts/fraunces.woff','./fonts/dm-sans.woff','./fonts/dm-sans-bold.woff','./fonts/patrick-hand.woff2','./fonts/mali-regular.woff2','./fonts/mali-semibold.woff2','./app.js','./capture.js','./today.js','./attachments.js','./attachment-ui.js','./drive.js','./markdown.js','./rich-markdown.js','./rich-editor.js','./session-drive.js','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('commonplace-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||e.request.headers.has('Authorization'))return;
  const allowed=SHELL.map(x=>new URL(x,self.registration.scope).href);
  if(!allowed.includes(e.request.url))return;
  e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)));
});
