const CACHE_NAME = 'rxplained-v65';
const APP_SHELL = [
  './',
  './browse/',
  './saved/',
  './about/',
  './play/',
  './play/redacted/',
  './play/study/',
  './play/pitch/',
  './404.html',
  './css/app.css',
  './js/app.js',
  './js/play-core.js',
  './js/play.js',
  './data/terms.json',
  './data/puzzles.json',
  './data/puzzle-order.json',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './fonts/space-grotesk-latin-wght-normal.woff2',
  './fonts/plus-jakarta-sans-latin-wght-normal.woff2',
  './fonts/jetbrains-mono-latin-wght-normal.woff2',
  'https://cdnjs.cloudflare.com/ajax/libs/fuse.js/7.0.0/fuse.min.js',
  'https://cdn.jsdelivr.net/npm/canvas-confetti@1.6.0/dist/confetti.browser.min.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    // cache: 'reload' skips the browser's HTTP cache, so a new version never precaches stale files.
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: 'reload' }))))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

function keep(request, response) {
  if (response && response.status === 200 && response.type === 'basic') {
    const clone = response.clone();
    caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
  }
  return response;
}

// The daily puzzle (and its order) must be current, so the network is asked first for these, and for
// the dictionary when a page asks for it with cache: 'reload'. The cached copy answers when the
// network is slow or gone, which keeps the games playable offline.
const FRESH = ['data/puzzles.json', 'data/puzzle-order.json'].map((p) => new URL(p, self.location).href);
const DICTIONARY = new URL('data/terms.json', self.location).href;
const FRESH_TIMEOUT_MS = 3000;

function networkFirst(event) {
  const url = new URL(event.request.url);
  url.search = '';
  url.hash = '';
  // the whole file has to arrive inside the time limit, not just the response headers
  const network = fetch(url.href, { cache: 'no-cache' }).then(async (response) => {
    if (!response.ok) throw new Error(`${url.pathname}: ${response.status}`);
    return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers: response.headers });
  });
  // A late answer still refreshes the cache for next time.
  event.waitUntil(network.then((response) => {
    const copy = response.clone();
    return caches.open(CACHE_NAME).then((cache) => cache.put(url.href, copy));
  }).catch(() => {}));
  let timer;
  const slow = new Promise((resolve) => { timer = setTimeout(resolve, FRESH_TIMEOUT_MS); });
  event.respondWith(
    Promise.race([network, slow]).catch(() => undefined).then(async (response) => {
      clearTimeout(timer);
      // with nothing cached, waiting for the network is all that is left
      return response || (await caches.match(url.href, { cacheName: CACHE_NAME })) || network;
    })
  );
}

// Cache-first for the app shell and data (except the above); network fallback for anything else.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const plain = request.url.split(/[?#]/)[0];
  if (FRESH.includes(plain) || (plain === DICTIONARY && request.cache === 'reload')) {
    networkFirst(event);
    return;
  }

  if (request.mode === 'navigate') {
    const url = new URL(request.url);
    url.search = '';      // /browse/?cat=… and /term/x/?r=1 are the same file
    url.hash = '';
    event.respondWith(
      caches.match(url.href, { cacheName: CACHE_NAME }).then((cached) => {
        if (cached) return cached;
        // A page not cached yet: revalidate with the server so a stale copy is never stored.
        return fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' })
          .then((response) => (response.redirected ? Response.redirect(response.url) : keep(url.href, response)))
          .catch(() => caches.match('./404.html'));   // offline and never visited
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request).then((response) => keep(request, response)))
  );
});
