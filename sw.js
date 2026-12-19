// Сервис-воркер: держит оболочку сайта, чтобы он открывался с главного экрана быстро.
// Тайлы карты и фото не кэшируем: они чужие (OpenFreeMap) или приватные (подписанные ссылки).
const CACHE = 'nm-shell-v2';
const SHELL = ['./', 'index.html', 'styles.css', 'js/app.js', 'js/data.js', 'js/map-style.js', 'js/links.js', 'js/image.js', 'js/config.js', 'icons/icon.svg', 'manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Сначала сеть (свежая версия), без сети — из кэша.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }) // сверять с сервером, а не брать из кэша браузера
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))),
  );
});
