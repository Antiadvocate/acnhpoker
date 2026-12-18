// Network-first so deploys show up immediately; cache is the offline fallback.
// Bump CACHE on every release: a changed sw.js is what tells open copies of the app to reload.
const CACHE = 'hyper-v46';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/data.js', 'js/store.js', 'js/engine.js', 'js/ai.js', 'js/importers.js', 'js/charts.js', 'js/nutrition.js', 'js/native.js', 'js/mantra.js', 'js/photos.js', 'js/voice.js', 'js/tone.js', 'js/gaze.js', 'js/vendor/rnnoise/rnnoise.js', 'js/vendor/rnnoise/rnnoise.wasm', 'icon.svg', 'manifest.webmanifest'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // no-cache = always revalidate with the server; without it GitHub Pages' 10-minute HTTP cache can serve a stale mix of files.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
