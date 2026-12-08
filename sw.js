/* AKAI Dealer Billing — offline support. Change VERSION whenever you upload a new index.html */
const VERSION = 'akai-billing-v3';
const SHELL = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png'];
const LIBS = ['https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL).then(() => Promise.all(LIBS.map(u => c.add(new Request(u, { mode: 'no-cors' })).catch(() => {}))))));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.hostname.includes('script.google') || u.hostname.includes('googleusercontent')) return;   // live data is never cached
  if (u.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(res => { const cp = res.clone(); caches.open(VERSION).then(c => c.put(e.request, cp)); return res; })));
    return;
  }
  if (u.origin === location.origin) {   // newest version if the network answers within 2.5 s, otherwise the saved copy (instant)
    const net = fetch(e.request).then(res => { if (res.ok) { const cp = res.clone(); caches.open(VERSION).then(c => c.put(e.request, cp)); } return res; });
    const saved = caches.match(e.request, { ignoreSearch: true });
    e.respondWith(new Promise(resolve => {
      let done = false; const finish = r => { if (!done && r) { done = true; resolve(r); } };
      const t = setTimeout(() => saved.then(finish), 2500);
      net.then(r => { clearTimeout(t); finish(r); }).catch(() => saved.then(r => finish(r || Response.error())));
    }));
  }
});
