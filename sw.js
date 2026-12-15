// Hors ligne : tout est mis en cache à l'installation.
// Changer CACHE (v12, v13…) à chaque modification : le numéro est affiché dans Réglages.
const CACHE = 'mes-heures-v14';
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
// Réseau d'abord (toujours la dernière version), copie locale si pas de réseau ou réseau trop lent (3 s).
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const cached = caches.match(e.request, { ignoreSearch: true });
  const net = fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  });
  e.respondWith(Promise.race([net, new Promise(ok => setTimeout(ok, 3000))])
    .then(r => r || cached.then(c => c || net))
    .catch(() => cached.then(c => c || Response.error())));
});
