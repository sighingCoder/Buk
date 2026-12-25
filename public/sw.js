// Network-first for the app shell, with a real cache fallback for offline and HTTP errors.
const CACHE='buk-shell-v4';
const SHELL=['./','index.html','subjects.html','notes.html','diary.html','app.css','app.js','native-storage.js','manifest.json','icon-192.png','icon-512.webp','preview.webp'];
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
  const isShell = SHELL_URLS.includes(url.href);
  const isAppNavigation = request.mode === 'navigate' && SHELL_URLS.includes(url.href);
  if(!isShell && !isAppNavigation) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cacheKey = isAppNavigation ? new URL('./', self.registration.scope).href : url.href;
    try {
      const response = await fetch(request);
      if(response && response.ok && response.type !== 'opaque') {
        // Cache only successful same-origin shell responses; never replace good cache with an error page.
        if(isShell) await cache.put(url.href, response.clone());
        return response;
      }
      const fallback = await caches.match(url.href) || await caches.match(cacheKey);
      return fallback || response;
    } catch(error) {
      const fallback = await caches.match(url.href) || await caches.match(cacheKey);
      return fallback || Response.error();
    }
  })());
});
