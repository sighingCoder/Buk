// Network-first for the app shell, with a real cache fallback for offline and HTTP errors.
const CACHE='buk-shell-v17';
const SHELL=['./','index.html','subjects.html','notes.html','diary.html','app.css','app.js','manifest.json','icon-192.png','icon-512.webp'];
const SHELL_URLS = SHELL.map(path => new URL(path, self.registration.scope).href);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // A transient outage must not prevent installation when some shell files are reachable.
    await Promise.allSettled(SHELL_URLS.map(async url => {
      const response = await fetch(url, {cache:'reload'});
      if(response.ok) await cache.put(url, response);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const complete = (await Promise.all(SHELL_URLS.map(url => cache.match(url)))).every(Boolean);
    const keys = await caches.keys();
    // Keep the previous working shell if this update was installed during a partial outage.
    if(complete) await Promise.all(keys.filter(key => key.startsWith('buk-shell-') && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if(request.method !== 'GET') return;
  const url = new URL(request.url);
  if(url.origin !== self.location.origin) return;
  url.search = url.hash = "";
  if(!SHELL_URLS.includes(url.href)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const fallbackFor = async () => await cache.match(url.href) || (request.mode === "navigate" ? cache.match(SHELL_URLS[0]) : undefined);
    try {
      const response = await fetch(request);
      if(response && response.ok && response.type !== 'opaque') {
        // Cache only successful same-origin shell responses; never replace good cache with an error page.
        await cache.put(url.href, response.clone());
        return response;
      }
      const fallback = await fallbackFor();
      return fallback || response;
    } catch(error) {
      const fallback = await fallbackFor();
      return fallback || Response.error();
    }
  })());
});
