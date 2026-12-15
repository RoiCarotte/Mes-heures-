// Hors ligne : tout est mis en cache à l'installation.
// Après une modification de l'appli, changer CACHE (v2, v3…) pour que les téléphones la récupèrent.
const CACHE = 'mes-heures-v11';
const FILES = ['./', 'index.html', 'style.css', 'calc.js', 'app.js', 'manifest.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  // cache: 'reload' : sinon le navigateur peut redonner les anciens fichiers (GitHub Pages les garde 10 min)
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
