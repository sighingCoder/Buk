// Network first, so updates arrive when online; the cache is the offline fallback.
const CACHE='buk-shell-v3';
const SHELL=['./','index.html','subjects.html','notes.html','diary.html','app.css','app.js','manifest.json','icon-192.png','icon-512.png','preview.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('buk-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url);
  const shell=SHELL.map(p=>new URL(p,self.registration.scope).pathname);
  if(e.request.method!=='GET'||url.origin!==location.origin||!shell.includes(url.pathname))return;
  e.respondWith(fetch(e.request).then(res=>{
    if(res.ok){const copy=res.clone();e.waitUntil(caches.open(CACHE).then(c=>c.put(url.pathname,copy)));}
    return res;
  }).catch(()=>caches.match(url.pathname,{cacheName:CACHE}).then(r=>r||Response.error())));
});
