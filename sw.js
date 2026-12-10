/* PocketTeX service worker: makes the app and TeX packages work offline. */
const VERSION = 'v1';
const APP_CACHE = 'pockettex-app-' + VERSION;
const TEX_CACHE = 'pockettex-texlive';           // kept across app updates
const TEXLIVE_ORIGIN = 'https://texlive2.swiftlatex.com/';

const APP_FILES = [
  './', 'index.html', 'style.css', 'app.js', 'templates.js', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png',
  'PdfTeXEngine.js', 'swiftlatexpdftex.js', 'swiftlatexpdftex.wasm',
  'vendor/pdf.min.js', 'vendor/pdf.worker.min.js', 'vendor/jszip.min.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP_CACHE).then((c) => c.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k.startsWith('pockettex-app-') && k !== APP_CACHE) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const scope = new URL(self.registration.scope);
  const texPrefix = scope.pathname + 'texlive/';
  if (url.origin === scope.origin && url.pathname.startsWith(texPrefix)) {
    e.respondWith(texFile(url.pathname.slice(texPrefix.length)));
  } else if (url.origin === scope.origin) {
    // App shell: cache first, then network (and refresh the cache in the background).
    e.respondWith((async () => {
      const cached = await caches.match(e.request, { ignoreSearch: true });
      const net = fetch(e.request).then(async (r) => {
        if (r.ok) (await caches.open(APP_CACHE)).put(e.request, r.clone());
        return r;
      }).catch(() => null);
      return cached || (await net) || new Response('Offline', { status: 503 });
    })());
  }
});

// TeX Live files: served from cache; otherwise fetched once from the SwiftLaTeX server and stored forever.
async function texFile(path) {
  const cache = await caches.open(TEX_CACHE);
  const key = new Request(TEXLIVE_ORIGIN + path);
  const hit = await cache.match(key);
  if (hit) return hit;
  let r;
  try {
    r = await fetch(TEXLIVE_ORIGIN + path, { mode: 'cors', redirect: 'manual' });
  } catch (err) {
    return new Response('', { status: 503 }); // offline and not cached
  }
  // The server answers 301 for "file does not exist"; remember that too.
  if (r.type === 'opaqueredirect' || r.status === 301 || r.status === 404) {
    const miss = new Response('', { status: 301, headers: { 'x-missing': '1' } });
    await cache.put(key, miss.clone());
    return miss;
  }
  if (!r.ok) return new Response('', { status: r.status });
  const body = await r.arrayBuffer();
  // The engine names the stored file after the "fileid" header; fall back to a name from the path.
  const fileid = r.headers.get('fileid') || path.replace(/[^\w.]+/g, '_');
  const res = new Response(body, { status: 200, headers: { 'fileid': fileid, 'content-type': 'application/octet-stream' } });
  await cache.put(key, res.clone());
  return res;
}
