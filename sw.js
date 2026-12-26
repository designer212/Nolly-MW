'use strict';
/* Offline support. Raise VERSION when you want every device to drop its old copy. */
const VERSION = 'nollymw-v1';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'clean.js', 'movies.json', 'manifest.webmanifest', 'fonts/bebas-neue.woff2',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/favicon-32.png'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('nollymw-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())
));

// Network first, so new movies and site updates show straight away; the saved copy is used when offline.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return; // YouTube is never cached
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch (err) {
      return (await cache.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? cache.match('index.html') : Response.error());
    }
  })());
});
