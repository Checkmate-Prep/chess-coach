// Offline support: app shell cache-first; chess.com, /api/ and sign-in always live.
const CACHE = 'chess-prep-42265e1fd0';
const SHELL = ['./', 'aiconsent.js', 'analysis.js', 'app.css', 'app.js', 'board.js', 'chesscom.js', 'delete-account.html',
  'engine.js', 'icon-180.png', 'icon-192.png', 'icon-512-maskable.png', 'icon-512-monochrome.png', 'icon-512-monochrome.svg', 'icon-512.png', 'icon.svg',
  'index.html', 'legal.css', 'manifest.webmanifest', 'native.js', 'pieces.js', 'plan.js', 'privacy.html', 'results.js',
  'resultsdoc.js', 'stats.js', 'store.js', 'sync.js', 'syncdoc.js', 'terms.html', 'track.js', 'vendor/auth0/auth0-spa-js.production.esm.js',
  'vendor/chess.js', 'vendor/stockfish/stockfish-19-lite-single.js', 'vendor/stockfish/stockfish-19-lite-single.wasm'];

// On localhost (development) step aside: clear this app's caches and unregister, so edits show up on reload.
const LOCAL = ['localhost', '127.0.0.1', '[::1]'].includes(self.location.hostname);
if (LOCAL) {
  self.addEventListener('install', () => self.skipWaiting());
  self.addEventListener('activate', (e) => {
    e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('chess-prep-')).map((k) => caches.delete(k))))
      .then(() => self.registration.unregister()));
  });
}

self.addEventListener('install', (e) => {
  if (LOCAL) return;
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  if (LOCAL) return;
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (LOCAL) return;
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.hostname === 'api.chess.com' || url.pathname.includes('/api/')) return;
  if (url.origin === location.origin && url.searchParams.has('state')) return; // back from sign-in: never cache that page
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => {
    if (r.ok || r.type === 'opaque') { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  })).then(unredirected));
});

// The host redirects privacy.html to /privacy (and index.html to /), so the cached copy has followed a redirect.
// Browsers refuse to open a page from such a response (ERR_FAILED), so hand over a plain copy of it.
function unredirected(r) {
  return r.redirected ? new Response(r.body, { status: r.status, statusText: r.statusText, headers: r.headers }) : r;
}
