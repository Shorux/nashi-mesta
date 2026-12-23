// Сервис-воркер: сайт и карта открываются с телефона, а не из сети (23.12.2026: на слабой сети карта была пустой).
// Оболочка — из своей версии кэша; библиотеки (vendor/) и карта — в отдельных кэшах, выкладка их не стирает.
// Фото не храним: они приватные (подписанные ссылки).
const CACHE = 'nm-shell-20261223113240';
const LIB = 'nm-lib';
const MAP = 'nm-map';
const MAP_MAX = 1500; // плиток, ~20 КБ каждая
const SHELL = ['./', 'index.html', 'tokens.css?v=20261223113240', 'styles.css?v=20261223113240', 'js/app.js?v=20261223113240', 'js/data.js?v=20261223113240', 'js/map-style.js?v=20261223113240', 'js/links.js?v=20261223113240', 'js/image.js?v=20261223113240', 'js/config.js?v=20261223113240', 'icons/icon.svg', 'manifest.webmanifest'];
const VENDOR = ['vendor/maplibre-gl-5.24.2.js', 'vendor/maplibre-gl-5.24.2.css', 'vendor/supabase-2.121.0.js']; // новая версия — новое имя

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    await (await caches.open(CACHE)).addAll(SHELL);
    const lib = await caches.open(LIB);
    for (const u of VENDOR) if (!(await lib.match(u))) await lib.add(u);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (![CACHE, LIB, MAP].includes(k)) await caches.delete(k);
    const lib = await caches.open(LIB);
    for (const r of await lib.keys()) {
      const u = new URL(r.url);
      if (u.origin === location.origin && !VENDOR.some((v) => u.pathname.endsWith(v))) await lib.delete(r);
    }
    await self.clients.claim();
  })());
});

// Имя файла содержит версию: есть в кэше — сеть не нужна. Нет — до трёх попыток.
async function cacheFirst(req, name, after) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit) return hit;
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(req.clone());
      if (res.status >= 500 && i < 2) throw new Error(res.status);
      if (res.ok) {
        await c.put(req, res.clone()).catch(() => {});
        if (after) after(c);
      }
      return res;
    } catch (e) {
      if (i === 2 || req.signal.aborted) throw e;
      await wait(500 * (i + 1));
    }
  }
}

let puts = 0;
async function trim(c) {
  if (++puts % 100) return;
  const keys = await c.keys(); // в порядке записи: первые — самые старые
  for (const k of keys.slice(0, Math.max(0, keys.length - MAP_MAX))) await c.delete(k);
}

// Стиль и описание плиток меняются редко: отдаём сохранённое, свежее берём на следующий раз.
// Старше 5 дней — сначала сеть: старые плитки сервер со временем убирает.
async function staleFirst(e, name) {
  const c = await caches.open(name);
  const hit = await c.match(e.request);
  const net = fetch(e.request.clone()).then(async (res) => {
    if (res.ok) await c.put(e.request, res.clone()).catch(() => {});
    return res;
  });
  if (!hit) return net;
  e.waitUntil(net.catch(() => {}));
  const exp = Date.parse(hit.headers.get('expires') || '');
  if (exp && Date.now() - exp > 5 * 864e5) return Promise.race([net.catch(() => hit), wait(4000).then(() => hit)]);
  return hit;
}

// Страница: свежая, если сеть отвечает за 1,5 с, иначе сохранённая (о новой версии скажет полоска «Обновить»).
async function page(req) {
  const c = await caches.open(CACHE);
  const hit = await c.match('index.html');
  const net = fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' });
  if (!hit) return net;
  return Promise.race([net.then((r) => (r.ok ? r : hit)).catch(() => hit), wait(1500).then(() => hit)]);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === 'tiles.openfreemap.org') {
    const head = /^\/(styles\/|planet$)/.test(url.pathname);
    e.respondWith(head ? staleFirst(e, MAP) : cacheFirst(req, MAP, trim));
    return;
  }
  if (url.hostname === 'fonts.googleapis.com') return e.respondWith(staleFirst(e, LIB));
  if (url.hostname === 'fonts.gstatic.com') return e.respondWith(cacheFirst(req, LIB));
  if (url.origin !== location.origin) return;
  if (url.pathname.endsWith('/version.json')) return;
  if (req.mode === 'navigate') return e.respondWith(page(req));
  if (url.pathname.includes('/vendor/')) return e.respondWith(cacheFirst(req, LIB));
  if (url.searchParams.has('v')) return e.respondWith(cacheFirst(req, CACHE));
  e.respondWith(fetch(req, { cache: 'no-cache' }).catch(() => caches.match(req).then((r) => r || Response.error())));
});
