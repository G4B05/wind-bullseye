// Caches the app shell only. Forecasts are kept by the app so it can state how old they are.
// VERSION is a hash of the shell files. After changing any of them run `npm run stamp`:
// browsers only notice a new release when this file changes.
const VERSION = '905fe89943';
const CACHE = 'wind-bullseye-' + VERSION;
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'theme.js', 'wind.js', 'manifest.webmanifest',
  'fonts/b612-latin-400-normal.woff2', 'fonts/b612-latin-700-normal.woff2', 'icons/icon.svg', 'icons/icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))));
// A new version waits here until the person presses Update.
self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('wind-bullseye-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Always from this version's own cache, so files from two releases never mix.
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});
