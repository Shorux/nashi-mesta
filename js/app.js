import { createStore, resetDemo } from './data.js?v=20261223113240';
import { buildStyle } from './map-style.js?v=20261223113240';
import { parseLocation } from './links.js?v=20261223113240';
import { compressImage } from './image.js?v=20261223113240';

const APP_V = '20261223113240'; // номер версии ставит scripts/stamp.mjs при выкладке

/* ───────────── оболочка Android-приложения (android/) ─────────────
   Приложение рисует карту под строкой состояния и само говорит отступы системных панелей;
   внешние ссылки (Яндекс Карты, Go) открывает в других приложениях. */
const NMApp = window.NMApp || null;
function applyAppInsets() {
  try {
    const i = JSON.parse(NMApp.insets());
    const st = document.documentElement.style;
    for (const k of ['t', 'b', 'l', 'r']) st.setProperty('--safe-' + k, (+i[k] || 0) + 'px');
  } catch {}
}
if (NMApp) {
  document.documentElement.classList.add('in-app');
  applyAppInsets();
  window.addEventListener('nm-insets', applyAppInsets);
}
function openExt(url) {
  if (NMApp) return NMApp.open(url);
  window.open(url, '_blank', 'noopener');
}
// значки строки состояния: светлые поверх фото и тёмного просмотра, иначе тёмные
let barsDark = null;
function syncBars() {
  if (!NMApp || !NMApp.bars) return;
  const v = document.getElementById('viewer');
  const dark = isDark() || !!((v && !v.hidden && !v.classList.contains('grid-mode')) || (S.sheetKind === 'card' && C.exp && C.hero));
  if (dark !== barsDark) NMApp.bars((barsDark = dark));
}

const darkMq = matchMedia('(prefers-color-scheme: dark)');
const themePref = () => { const t = localStorage.getItem('nm.theme'); return t === 'light' || t === 'dark' ? t : 'auto'; };
// в приложении тему телефона говорит оно само: WebView узнаёт её только при запуске
const sysDark = () => (window.NMApp?.dark ? window.NMApp.dark() : darkMq.matches);
const isDark = () => document.documentElement.dataset.theme === 'dark';

/* ───────────── константы и состояние ───────────── */

const PEOPLE = ['Шохрух', 'Шохида'];
const KINDS = [
  { e: '☕', t: 'Кафе' },
  { e: '🍽', t: 'Еда' },
  { e: '🎬', t: 'Кино' },
  { e: '🌳', t: 'Парк' },
  { e: '⛰', t: 'Горы' },
  { e: '🛍', t: 'ТЦ' },
  { e: '🎡', t: 'Развлечения' },
  { e: '🏛', t: 'Музей' },
  { e: '🏠', t: 'Дом' },
  { e: '✨', t: 'Другое' },
];
const kindLabel = (e) => (KINDS.find((k) => k.e === e) || { t: 'Место' }).t;
const CENTER = [69.2797, 41.3111];
const MAX_PHOTOS = 5;
const LONG_PRESS = 500;

const params = new URLSearchParams(location.search);
const store = createStore();
const S = {
  places: [],
  loaded: false, // места хоть раз загрузились
  who: localStorage.getItem('nm.who'),
  view: 'map',
  filter: { kind: 'all', emoji: null, special: false },
  selected: null,
  markers: new Map(),
  draft: null, // { marker, lngLat }
  move: null, // { place, marker, orig }
  sheetKind: null,
  map: null,
};
const variant = () => (params.get('map') || localStorage.getItem('nm.map') || 'b') === 'a' ? 'a' : 'b';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id, cls = '') => `<svg class="ic ${cls}"><use href="#i-${id}"/></svg>`;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmtDate = (iso, short = false) => {
  if (!iso) return '';
  const d = new Date(iso + 'T12:00:00');
  const s = d.toLocaleDateString('ru-RU', short ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'long', year: 'numeric' });
  return s.replace(/\s?г\.$/, '').replace('.', '');
};
const plural = (n, one, few, many) => {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} ${one}`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
};
const addedBy = (who) => (who === 'Шохида' ? 'добавила Шохида' : who === 'Шохрух' ? 'добавил Шохрух' : '');
const face = (who) => (who === 'Шохида' ? '👧' : '👦');
const lastVisit = (p) => (p.visits && p.visits[0]) || null;
const isSafeUrl = (u) => /^https:\/\//i.test(u || '');

function toast(text, ms = 2600) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('on'), ms);
}

function vibrate(ms) {
  try {
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch {
    /* iOS не умеет */
  }
}

/* ───────────── движение (скилл /stil, «Движение страниц») ─────────────
   Состояние меняется сразу (hidden), а уходящий слой доигрывает с пометкой data-leaving: нажатий он уже не ловит. */

const EASE = 'cubic-bezier(.2, 0, 0, 1)';
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const GROW = 380;
const SHRINK = 300;

function leave(el, frames, ms, done = () => {}) {
  el.getAnimations().forEach((a) => a.cancel());
  el.hidden = true;
  if (calm.matches || !el.animate) return done();
  el.dataset.leaving = '1';
  const a = el.animate(frames, { duration: ms, easing: EASE, fill: 'forwards' });
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    delete el.dataset.leaving;
    a.cancel();
    if (el.hidden) done(); // за это время могли открыть снова
  };
  a.onfinish = a.oncancel = end;
}
// открыть слой, даже если он ещё уходит
function enter(el, frames, ms) {
  el.getAnimations().forEach((a) => a.cancel());
  delete el.dataset.leaving;
  el.hidden = false;
  if (typeof frames === 'function') frames = frames(); // размеры слоя известны только когда он виден
  if (!calm.matches && el.animate) el.animate(frames, { duration: ms, easing: EASE });
}
const FADE_IN = [{ opacity: 0 }, { opacity: 1 }];
const FADE_OUT = [{ opacity: 1 }, { opacity: 0 }];
// окно страницы, обрезанное до места, из которого она растёт
function clipTo(r, el, round) {
  const b = el.getBoundingClientRect();
  const c = (v) => Math.max(0, v).toFixed(1) + 'px';
  return `inset(${c(r.top - b.top)} ${c(b.right - r.right)} ${c(b.bottom - r.bottom)} ${c(r.left - b.left)} round ${round}px)`;
}
const FULL = 'inset(0px 0px 0px 0px round 0px)';
const seen = (r) => r && r.width > 8 && r.height > 8 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
const humanErr = () => (navigator.onLine ? 'Не получилось. Попробуй ещё раз' : 'Нет интернета');
// «Загружаю…» — только если ждать дольше 0,4 с, раньше это мигание
function later(el, html) {
  const t = setTimeout(() => el && el.isConnected && !el.innerHTML && (el.innerHTML = html), 400);
  return () => clearTimeout(t);
}
// фото проявляется, когда загрузилось, а не выскакивает
function showImg(img, url) {
  if (!url) return;
  img.classList.add('ph-in');
  img.onload = () => img.classList.remove('ph-in');
  img.src = url;
  if (img.complete && img.naturalWidth) img.classList.remove('ph-in');
}

/* ───────────── вход ───────────── */

async function boot() {
  if (history.state && history.state.nm) history.replaceState(null, ''); // осталось от прошлой загрузки
  // вход сохранён на устройстве — не выкидываем на пароль из-за плохой сети (библиотека входа грузится из интернета)
  const saved = Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k));
  const hasKey = () => Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k));
  if (store.mode !== 'demo' && saved && PEOPLE.includes(S.who)) {
    // карту показываем сразу, вход проверяем рядом; ключ отозван — библиотека его сотрёт, тогда на пароль
    startApp();
    store.isSignedIn().then((ok) => { if (!ok && !hasKey()) { forgetPlaces(); location.reload(); } }).catch(() => {});
    return;
  }
  const signed = store.mode === 'demo' ? localStorage.getItem('nm.auth') === '1' : await store.isSignedIn().catch(() => saved);
  if (!signed) return showLogin();
  if (!PEOPLE.includes(S.who)) return showWho();
  startApp();
}

function showLogin() {
  $('#login').hidden = false;
  $('#login-note').textContent = store.mode === 'demo' ? 'Демо: подойдёт любой пароль' : '';
  const pw = $('#password');
  $('#pw-toggle').onclick = () => {
    const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    $('#pw-toggle').textContent = show ? 'Скрыть' : 'Показать';
  };
  $('#login-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#login-btn');
    btn.disabled = true;
    $('#login-error').textContent = '';
    try {
      await store.signIn(pw.value);
      localStorage.setItem('nm.auth', '1');
      $('#login').hidden = true;
      if (!PEOPLE.includes(S.who)) showWho();
      else startApp();
    } catch (err) {
      $('#login-error').textContent = err.message || 'Не получилось войти';
    } finally {
      btn.disabled = false;
    }
  };
}

function showWho() {
  $('#who').hidden = false;
  $$('.who-btn').forEach((b) => {
    b.onclick = () => {
      S.who = b.dataset.who;
      localStorage.setItem('nm.who', S.who);
      $('#who').hidden = true;
      if ($('#app').hidden) startApp();
      else updateMe();
    };
  });
}

function updateMe() {
  $('#me-label').textContent = S.who;
  const av = $('#me-avatar');
  av.className = 'avatar mini ' + (S.who === 'Шохида' ? 'h' : 's');
  av.textContent = face(S.who);
}

/* ───────────── карта ───────────── */

let started = false;
async function startApp() {
  if (started) return;
  started = true;
  $('#app').hidden = false;
  updateMe();
  bindUi();
  recallPlaces(); // булавки прошлого раза — сразу, свежие подменят их
  const data = reload(); // список не ждёт карту
  await initMap(); // карта создана; куски могут ещё ехать, булавки их не ждут
  renderMarkers();
  await data;
  await S.mapLoaded;
  maybeHint();
  setTimeout(() => { if (!anyOpen()) memoryOfDay(); }, 1500); // не поверх открытого фильтра, поиска или листа
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  setTimeout(warmList, 2500);
  window.__ready = true;
}

// Долго нет карты — говорим об этом, а не показываем пустой фон.
function mapWait(on) {
  clearTimeout(mapWait.t);
  clearTimeout(mapWait.t2);
  const el = $('#map-wait');
  el.hidden = true;
  if (!on) return;
  el.textContent = 'Загружаю карту…';
  mapWait.t = setTimeout(() => (el.hidden = false), 1200);
  mapWait.t2 = setTimeout(() => (el.textContent = 'Сеть слабая, карта ещё грузится…'), 10000);
}

/* Карта сама не повторяет сорванный запрос: описание плиток не дошло — фон остаётся пустым навсегда (23.12.2026).
   Повторяем: описание — заново, отдельные плитки — по одной, с растущей паузой и сразу, когда вернулась сеть. */
function retryTiles(map) {
  const SRC = 'openmaptiles';
  const lost = new Map();
  let head = false, n = 0, t = 0;
  const go = () => {
    clearTimeout(t);
    t = 0;
    if (S.map !== map || !map.getSource(SRC)) return;
    if (head) {
      head = false;
      const s = map.getSource(SRC);
      s.setUrl(s.url);
    } else if (lost.size) {
      const ids = [...lost.values()];
      lost.clear();
      map.refreshTiles(SRC, ids);
    }
  };
  map.on('error', (e) => {
    if (e.sourceId !== SRC) return console.warn('карта:', e.error?.message);
    const c = e.tile?.tileID?.canonical;
    if (c) {
      if (e.error?.status === 404) return; // такой плитки нет
      lost.set(`${c.z}/${c.x}/${c.y}`, { z: c.z, x: c.x, y: c.y });
    } else head = true;
    if (!t) t = setTimeout(go, Math.min(20000, 1500 * 2 ** n++));
  });
  map.on('idle', () => { if (!t && !head && !lost.size) n = 0; });
  addEventListener('online', () => { n = 0; go(); });
}

async function initMap() {
  if (S.map || initMap.busy) return;
  initMap.busy = true;
  clearTimeout(initMap.t);
  $('#map-error').hidden = true;
  mapWait(true);
  let style;
  try {
    style = await buildStyle(variant(), layerPrefs(), isDark());
  } catch {
    initMap.busy = false;
    mapWait(false);
    $('#map-error').hidden = false;
    initMap.t = setTimeout(() => initMap().then(renderMarkers), 8000); // и сами пробуем снова
    return;
  }
  initMap.busy = false;
  const b = variant() === 'b';
  const z = Number(params.get('z')) || 13;
  const pitch = Number(params.get('pitch')) || 0;
  const map = new maplibregl.Map({
    container: 'map',
    style,
    center: params.get('c') ? params.get('c').split(',').map(Number) : CENTER,
    zoom: z,
    pitch,
    maxPitch: b ? 60 : 0,
    dragRotate: b,
    pitchWithRotate: b,
    attributionControl: false,
    fadeDuration: 320, // плавное появление подписей и значков
    renderWorldCopies: false,
  });
  if (!b) {
    map.touchZoomRotate.disableRotation();
    map.touchPitch.disable();
  }
  S.map = map;
  window.__map = map;
  map.on('styleimagemissing', (e) => {
    if (e.id === 'metro-m' && !map.hasImage('metro-m')) map.addImage('metro-m', metroIcon(), { pixelRatio: 3 });
  });
  retryTiles(map);
  // «загружена» — когда пришли плитки, а не когда карта сдалась после ошибки
  S.mapLoaded = new Promise((r) => {
    const see = () => {
      if (!map.getSource('openmaptiles') || !map.isSourceLoaded('openmaptiles') || !map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' }).length) return;
      map.off('idle', see);
      mapWait(false);
      r();
    };
    map.on('idle', see);
  });
  fixTapDragZoom(map);
  setupLongPress(map);
  setupLocate(map);
  let raf = 0;
  map.on('zoom', () => {
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; updateClusters(); });
  });
  map.on('moveend', updateClusters);
  map.on('click', (e) => {
    if (S.move) return;
    const f = !S.saving && poiAt(e.point);
    if (f) return openPoi(f);
    if (S.sheetKind === 'card' || S.sheetKind === 'add-menu' || S.sheetKind === 'poi') {
      closeSheet();
      map.touchZoomRotate?._tapDragZoom?.reset?.(); // касание ушло на закрытие, в жест зума его не считаем
    }
  });
  if (!map.isStyleLoaded()) await new Promise((r) => map.once('style.load', r));
}

/* Где я: синяя точка на карте. Сама включается, если доступ к месту уже дан; кнопка — показать и следить. */
// значок станции метро: синий скруглённый квадрат с белой «M» (рисуем сами — спрайта у стиля нет)
function metroIcon() {
  const k = 3;
  const size = 24 * k;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const r = 7 * k;
  const grad = g.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#4f8ff0');
  grad.addColorStop(1, '#2f6fe0');
  g.beginPath();
  g.roundRect(k, k, size - 2 * k, size - 2 * k, r);
  g.fillStyle = '#ffffff';
  g.fill();
  g.beginPath();
  g.roundRect(2.5 * k, 2.5 * k, size - 5 * k, size - 5 * k, r - 1.5 * k);
  g.fillStyle = grad;
  g.fill();
  g.fillStyle = '#ffffff';
  g.font = `600 ${15 * k}px Manrope, system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('M', size / 2, size / 2 + 0.8 * k);
  return g.getImageData(0, 0, size, size);
}

function setupLocate(map) {
  const btn = $('#locate-btn');
  if (!navigator.geolocation) {
    btn.hidden = true;
    return;
  }
  let marker = null;
  let watch = null;
  let fly = false;
  const dot = document.createElement('div');
  dot.className = 'me-dot';
  dot.setAttribute('aria-label', 'Я здесь');
  const onPos = (pos) => {
    const ll = [pos.coords.longitude, pos.coords.latitude];
    S.me = ll;
    if (!marker) marker = new maplibregl.Marker({ element: dot }).setLngLat(ll).addTo(map);
    else marker.setLngLat(ll);
    btn.classList.remove('busy');
    btn.classList.add('on');
    if (fly) {
      fly = false;
      map.flyTo({ center: ll, zoom: Math.max(map.getZoom(), 15), duration: 900 });
    }
  };
  const onErr = (err) => {
    btn.classList.remove('busy');
    if (err.code === 1 && watch != null) {
      navigator.geolocation.clearWatch(watch);
      watch = null;
    }
    if (!fly) return;
    fly = false;
    toast(err.code === 1 ? 'Разреши доступ к месту в настройках браузера' : 'Не получилось узнать, где ты');
  };
  const start = () => {
    if (watch == null) watch = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 });
  };
  btn.onclick = () => {
    if (S.me && marker) return map.flyTo({ center: S.me, zoom: Math.max(map.getZoom(), 15), duration: 900 });
    fly = true;
    btn.classList.add('busy');
    start();
  };
  navigator.permissions?.query({ name: 'geolocation' }).then((r) => {
    if (r.state === 'granted') start();
  }).catch(() => {});
}

/* Долгое нажатие ~0.5 с: кольцо-отсчёт, вибрация; отменяется движением и вторым пальцем. */
/* Зум «тап и тап с протяжкой». MapLibre 5.24 помнит любое прошлое касание карты (хоть то, что закрыло карточку),
   и первое касание нового жеста уходит у неё только на сброс. Отдаём ей это касание ещё раз — уже как первое. */
function fixTapDragZoom(map) {
  const h = map.touchZoomRotate?._tapDragZoom;
  if (!h?.touchstart) return;
  const start = h.touchstart;
  h.touchstart = function (...a) {
    const stale = !!this._tapTime;
    const r = start.apply(this, a);
    return stale && !this._tapTime ? start.apply(this, a) : r;
  };
}

function setupLongPress(map) {
  const el = map.getCanvasContainer();
  const ring = $('#ring');
  const pointers = new Set();
  let timer = null;
  let start = null;

  const cancel = () => {
    clearTimeout(timer);
    timer = null;
    start = null;
    ring.classList.remove('on');
  };

  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('pointerdown', (e) => {
    pointers.add(e.pointerId);
    if (pointers.size > 1 || S.move || (e.pointerType === 'mouse' && e.button !== 0)) return cancel();
    if (e.target !== map.getCanvas()) return;
    const rect = el.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, px: e.clientX - rect.left, py: e.clientY - rect.top };
    ring.style.left = e.clientX + 'px';
    ring.style.top = e.clientY + 'px';
    // кольцо появляется чуть позже, чтобы не мигать при обычных касаниях
    timer = setTimeout(() => {
      ring.classList.add('on');
      timer = setTimeout(() => {
        const p = start;
        cancel();
        if (!p) return;
        vibrate(40);
        swallowNextClick();
        localStorage.setItem('nm.hint', '9');
        $('#hint').hidden = true;
        startCreate(map.unproject([p.px, p.py]));
      }, LONG_PRESS - 120);
    }, 120);
  });
  el.addEventListener('pointermove', (e) => {
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel();
  });
  const up = (e) => {
    pointers.delete(e.pointerId);
    cancel();
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', up);
  for (const ev of ['zoomstart', 'rotatestart', 'pitchstart', 'dragstart']) map.on(ev, cancel);
}

/* Палец отпускают уже над открывшимся листом — этот «клик» не должен нажать кнопку под ним. */
function swallowNextClick() {
  let armed = true;
  const stop = (e) => {
    if (!armed) return;
    e.stopPropagation();
    e.preventDefault();
  };
  const release = () => setTimeout(() => {
    armed = false;
    document.removeEventListener('click', stop, true);
  }, 120);
  document.addEventListener('click', stop, true);
  document.addEventListener('pointerup', release, { capture: true, once: true });
  document.addEventListener('touchend', release, { capture: true, once: true });
  setTimeout(release, 5000);
}

function maybeHint() {
  if (!S.loaded) return; // места ещё не пришли — новичок ли это, неизвестно
  // уже ставил булавку сам (на этом устройстве или любом другом) — подсказка не нужна
  if (S.places.some((p) => p.created_by === S.who)) localStorage.setItem('nm.hint', '9');
  const n = Number(localStorage.getItem('nm.hint') || 0);
  const empty = !S.places.length;
  if (empty || n < 3) {
    $('#hint').hidden = S.view !== 'map';
    if (!empty) localStorage.setItem('nm.hint', String(n + 1));
    clearTimeout(maybeHint.t);
    if (!empty) maybeHint.t = setTimeout(() => ($('#hint').hidden = true), 7000);
  }
}

/* ───────────── данные ───────────── */

// Места прошлого раза хранятся на телефоне: булавки и список видны сразу, даже без сети.
const PLACES_KEY = 'nm.places.v1';
function rememberPlaces() {
  if (store.mode === 'demo') return;
  try { localStorage.setItem(PLACES_KEY, JSON.stringify(S.places)); } catch {}
}
function recallPlaces() {
  if (store.mode === 'demo') return;
  try {
    const list = JSON.parse(localStorage.getItem(PLACES_KEY));
    if (Array.isArray(list) && list.length) { S.places = list; S.loaded = true; }
  } catch {}
}
function forgetPlaces() { localStorage.removeItem(PLACES_KEY); }

addEventListener('online', () => reload.fails && reload());
async function reload() {
  try {
    S.places = await store.listPlaces();
    S.loaded = true;
    rememberPlaces();
    reload.fails = 0;
  } catch (e) {
    // плохая сеть: говорим один раз и тихо пробуем снова, пока не загрузится
    if (!reload.fails) toast(navigator.onLine ? 'Не загрузилось, пробую ещё раз…' : 'Нет интернета — загружу, когда появится');
    reload.fails = (reload.fails || 0) + 1;
    clearTimeout(reload.t);
    reload.t = setTimeout(reload, Math.min(30000, 3000 * reload.fails));
  }
  renderMarkers();
  renderChips();
  if (S.view === 'list') renderList();
}

const placeById = (id) => S.places.find((p) => p.id === id);

function passes(p, inList = false) {
  const f = S.filter;
  if (inList && p.kind !== 'were') return false;
  if (!inList && f.kind !== 'all' && p.kind !== f.kind) return false;
  if (f.emoji && p.emoji !== f.emoji) return false;
  if (f.special && !p.special) return false;
  return true;
}

/* ───────────── булавки ───────────── */

function pinEl(p, draft = false) {
  // Внешний элемент двигает MapLibre (transform), внутренний .pin — наш: масштаб и цвет.
  const el = document.createElement('div');
  el.className = 'marker';
  const cls = draft ? 'draft' : p.special ? 'special' : p.kind;
  const count = !draft && p.kind === 'were' && p.visits.length > 1 ? `<span class="pin-count">${p.visits.length}</span>` : '';
  el.innerHTML = `<div class="pin ${cls}"><span class="pin-drop"></span><span class="pin-face">${esc(p.emoji || '✨')}</span>${count}</div>`;
  const kindWord = p.kind === 'want' ? 'хотим' : 'были';
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', `${p.title || 'Новое место'}, ${kindWord}${p.special ? ', особый момент' : ''}`);
  return el;
}

function renderMarkers() {
  if (!S.map) return;
  for (const m of S.markers.values()) m.remove();
  S.markers.clear();
  const list = [...S.places].sort((a, b) => b.lat - a.lat); // южные поверх северных
  for (const p of list) {
    if (!passes(p)) continue;
    const el = pinEl(p);
    if (S.selected === p.id) el.firstElementChild.classList.add('selected');
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      if (S.move || S.saving) return;
      openCard(p.id);
    });
    const label = el.getAttribute('aria-label');
    const m = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.lng, p.lat]).addTo(S.map);
    el.setAttribute('aria-label', label); // MapLibre ставит своё «Map marker»
    el.dataset.id = p.id;
    S.markers.set(p.id, m);
  }
  updateClusters();
}

/* Булавки, что на экране ближе 46 px, сливаются в одну с числом мест; нажатие — приблизить к ним. */
const CLUSTER_PX = 52;
function updateClusters() {
  const map = S.map;
  if (!map) return;
  for (const c of S.clusters || []) c.remove();
  S.clusters = [];
  const pts = [];
  for (const [id, m] of S.markers) {
    const el = m.getElement();
    el.style.visibility = '';
    if (id === S.selected) continue; // выбранная всегда видна отдельно
    pts.push({ id, m, xy: map.project(m.getLngLat()) });
  }
  // слияние цепочкой: если A рядом с B, а B рядом с C — все трое в одной группе
  const root = pts.map((_, i) => i);
  const find = (i) => (root[i] === i ? i : (root[i] = find(root[i])));
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++)
      if (Math.hypot(pts[i].xy.x - pts[j].xy.x, pts[i].xy.y - pts[j].xy.y) < CLUSTER_PX) root[find(i)] = find(j);
  const groups = new Map();
  pts.forEach((pt, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(pt);
  });
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const g of group) g.m.getElement().style.visibility = 'hidden';
    const lng = group.reduce((t, g) => t + g.m.getLngLat().lng, 0) / group.length;
    const lat = group.reduce((t, g) => t + g.m.getLngLat().lat, 0) / group.length;
    const ids = group.map((g) => g.id);
    const anyWere = ids.some((id) => placeById(id)?.kind === 'were');
    const el = document.createElement('div');
    el.className = 'marker';
    el.setAttribute('role', 'button');
    el.innerHTML = `<div class="pin cluster ${anyWere ? 'were' : 'want'}"><span class="pin-drop"></span><span class="pin-face">${group.length}</span></div>`;
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      if (S.move || S.saving) return;
      openCluster(ids);
    });
    const c = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([lng, lat]).addTo(map);
    el.setAttribute('aria-label', `${plural(group.length, 'место', 'места', 'мест')} рядом`);
    S.clusters.push(c);
  }
}
function openCluster(ids) {
  const places = ids.map(placeById).filter(Boolean);
  const b = new maplibregl.LngLatBounds();
  for (const p of places) b.extend([p.lng, p.lat]);
  const cam = S.map.cameraForBounds(b, { padding: { top: 140, bottom: 220, left: 70, right: 70 }, maxZoom: 18 });
  // если места почти в одной точке — приближение не разведёт: показываем список
  if (!cam || cam.zoom >= 17.5 || S.map.getZoom() >= 17) {
    const rows = places.map((p) => `<button class="menu-item" data-open="${p.id}"><span class="menu-ic">${esc(p.emoji)}</span>
      <span class="menu-main"><b>${esc(p.title)}</b><span>${p.kind === 'were' ? plural(p.visits.length, 'визит', 'визита', 'визитов') : 'Хотим'}</span></span></button>`).join('');
    return openSheet('add-menu', `<h2 class="sheet-title" id="sheet-title">${plural(places.length, 'место', 'места', 'мест')} здесь</h2><div class="menu">${rows}</div>`);
  }
  S.map.easeTo({ ...cam, duration: 700 });
}

function selectPin(id) {
  S.selected = id;
  for (const [pid, m] of S.markers) m.getElement().firstElementChild.classList.toggle('selected', pid === id);
  updateClusters();
}

function flyToPlace(p, opts = {}) {
  if (!S.map) return;
  const sheetH = opts.cover ?? window.innerHeight * 0.72;
  S.map.easeTo({
    center: [p.lng, p.lat],
    zoom: Math.max(S.map.getZoom(), opts.zoom || 14.5),
    offset: [0, -sheetH / 2 + 24],
    duration: opts.instant ? 0 : 600,
  });
}

/* ───────────── фильтры ───────────── */

function renderChips() {
  const f = S.filter;
  const inList = S.view === 'list';
  const pool = S.places.filter((p) => (inList ? p.kind === 'were' : f.kind === 'all' || p.kind === f.kind));
  const emojis = KINDS.filter((k) => pool.some((p) => p.emoji === k.e) || f.emoji === k.e);
  if (!inList) return renderFilterBtn(emojis);
  closeFilterMenu();
  let html = '';
  if (!inList) {
    html += chip('kind:all', 'Все', f.kind === 'all');
    html += chip('kind:were', '<span class="dot were"></span>Были', f.kind === 'were');
    html += chip('kind:want', '<span class="dot want"></span>Хотим', f.kind === 'want');
  }
  if (inList || f.kind !== 'want') {
    html += chip('special', `${icon('star', 'star')}Особые`, f.special);
  }
  if (emojis.length) html += '<span class="chip-sep"></span>';
  for (const k of emojis) html += chip('emoji:' + k.e, `<span class="emo">${k.e}</span>${k.t}`, f.emoji === k.e);
  $('#chips').innerHTML = html;
}
/* на карте фильтры — одной кнопкой с выпадающим списком */
const KIND_LABEL = { all: 'Все', were: 'Были', want: 'Хотим' };
function renderFilterBtn(emojis) {
  const f = S.filter;
  const busy = f.kind !== 'all' || f.special || f.emoji;
  const k = KINDS.find((x) => x.e === f.emoji);
  let label = KIND_LABEL[f.kind];
  if (f.special) label += ' · ★';
  if (k) label += ' · ' + k.e;
  const open = !!S.filterOpen;
  $('#chips').innerHTML = `<button class="chip filter-btn${busy ? ' on' : ''}" data-chip="menu" aria-haspopup="true" aria-expanded="${open}" aria-controls="filter-menu">${icon('filter', 'chk')}<span>${esc(label)}</span>${icon('expand', 'chev')}</button>`;
  if (open) renderFilterMenu(emojis);
}
function renderFilterMenu(emojis) {
  const f = S.filter;
  let m = $('#filter-menu');
  const fresh = !m;
  if (!m) {
    m = document.createElement('div');
    m.id = 'filter-menu';
    m.className = 'fm';
    m.setAttribute('role', 'dialog');
    m.setAttribute('aria-label', 'Фильтры');
    m.addEventListener('click', (e) => {
      const b = e.target.closest('[data-chip]');
      if (b) onChip(b.dataset.chip);
    });
    $('#chips').after(m);
  }
  const row = (key, label, on, radio) => `<button type="button" class="fm-row${on ? ' on' : ''}" data-chip="${esc(key)}" role="${radio ? 'menuitemradio' : 'menuitemcheckbox'}" aria-checked="${on}"><span class="fm-label">${label}</span><span class="fm-mark ${radio ? 'radio' : 'check'}">${on ? icon('check', 'chk') : ''}</span></button>`;
  let html = '<div class="fm-title">Показать</div>';
  html += row('kind:all', 'Все места', f.kind === 'all', true);
  html += row('kind:were', '<span class="dot were"></span>Где были', f.kind === 'were', true);
  html += row('kind:want', '<span class="dot want"></span>Куда хотим', f.kind === 'want', true);
  if (f.kind !== 'want') html += '<div class="fm-sep"></div>' + row('special', `${icon('star', 'star')}Только особые`, f.special, false);
  if (emojis.length) {
    html += '<div class="fm-sep"></div><div class="fm-title">Вид места</div>';
    html += row('emoji:', 'Любой', !f.emoji, true);
    for (const k of emojis) html += row('emoji:' + k.e, `<span class="emo">${k.e}</span>${k.t}`, f.emoji === k.e, true);
  }
  const L = layerPrefs();
  html += '<div class="fm-sep"></div><div class="fm-title">На карте</div>';
  html += row('layer:poi', '<span class="emo">🏪</span>Заведения и магазины', L.poi, false);
  html += row('layer:labels', '<span class="emo">🔤</span>Названия улиц и районов', L.labels, false);
  html += row('layer:metro', '<span class="emo">Ⓜ️</span>Метро', L.metro, false);
  m.innerHTML = html;
  if (fresh || m.hidden) enter(m, [{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'none' }], 220);
}
function toggleFilterMenu(on = !S.filterOpen) {
  S.filterOpen = on;
  if (!on) closeFilterMenu();
  renderChips();
  syncBack();
}
function closeFilterMenu() {
  S.filterOpen = false;
  const m = $('#filter-menu');
  if (m && !m.hidden) leave(m, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.94)' }], 160);
}
const chip = (key, label, on) => `<button class="chip${on ? ' on' : ''}" data-chip="${esc(key)}" aria-pressed="${on}">${on ? icon('check', 'chk') : ''}${label}</button>`;

function onChip(key) {
  if (key === 'pick') return pickPlace();
  if (key === 'menu') return toggleFilterMenu();
  if (key.startsWith('layer:')) {
    toggleLayer(key.slice(6));
    return renderChips();
  }
  const f = S.filter;
  if (key.startsWith('kind:')) {
    f.kind = key.slice(5);
    if (f.kind === 'want') f.special = false;
  } else if (key === 'special') f.special = !f.special;
  else if (key.startsWith('emoji:')) {
    const e = key.slice(6);
    f.emoji = !e || f.emoji === e ? null : e;
  }
  renderChips();
  renderMarkers();
  if (S.view === 'list') renderList();
}

/* ───────────── список ───────────── */

const TABS = ['map', 'list', 'me'];
function setView(v, card = false) {
  const was = S.view;
  S.view = v;
  $('.bar-pill').dataset.on = TABS.indexOf(v);
  $$('.bar-item[data-view]').forEach((b) => {
    const on = b.dataset.view === v;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on);
  });
  $('#chips').hidden = v === 'me';
  if (v !== 'map' && S.filterOpen) closeFilterMenu();
  $('#locate-btn').hidden = v !== 'map';
  $('#pick-btn').hidden = v !== 'map';
  $('#search-btn').hidden = v !== 'map';
  if (v !== 'map' && S.searchOpen) closeSearch();
  if (v === 'me') {
    $('#hint').hidden = true;
    closeSheet();
    openMe();
    $('#me-page').scrollTop = 0;
  }
  if (v === 'list') {
    $('#hint').hidden = true;
    closeSheet();
    renderList();
  }
  if (was !== v) slideTabs(was, v, card);
  renderChips();
  syncBack();
}
// соседние вкладки едут вбок вместе с отметкой на полосе; к карточке места страница просто гаснет
function slideTabs(from, to, card) {
  const dir = TABS.indexOf(to) > TABS.indexOf(from) ? 1 : -1;
  const page = { list: $('#list'), me: $('#me-page') };
  const off = (d) => `translateX(${d * 100}%)`;
  if (page[from]) leave(page[from], card ? FADE_OUT : [{ transform: 'none' }, { transform: off(-dir) }], card ? 180 : 260);
  if (page[to]) enter(page[to], [{ transform: off(dir) }, { transform: 'none' }], 260);
}

// первые миниатюры списка — заранее, чтобы вкладка открылась уже с фото
function warmList() {
  if (S.view !== 'map' || navigator.connection?.saveData) return;
  renderList();
}

async function renderList() {
  const items = S.places
    .filter((p) => passes(p, true))
    .sort((a, b) => (lastVisit(b)?.visited_on || '').localeCompare(lastVisit(a)?.visited_on || ''));
  $('#list-count').textContent = !S.loaded ? '' : plural(items.length, 'место', 'места', 'мест');
  const box = $('#list-items');
  clearTimeout(renderList.t);
  if (!S.loaded) {
    renderList.html = '';
    const bad = reload.fails > 0;
    const html = bad
      ? `<div class="empty"><span class="empty-ic">${icon('history')}</span><b>${navigator.onLine ? 'Места не загрузились' : 'Нет интернета'}</b><button type="button" class="btn tonal" data-empty="retry">Повторить</button></div>`
      : `<div class="skel" role="status" aria-label="Загружаю места">${'<div class="row"><span class="row-thumb"></span><span class="row-main"><i></i><i></i></span></div>'.repeat(5)}</div>`;
    if (bad) box.innerHTML = html;
    else {
      box.innerHTML = '';
      renderList.t = setTimeout(() => !S.loaded && (box.innerHTML = html), 400);
    }
    return;
  }
  if (!items.length) {
    renderList.html = '';
    const any = S.places.some((p) => p.kind === 'were');
    box.innerHTML = any
      ? `<div class="empty"><span class="empty-ic">${icon('filter')}</span><b>Таких мест нет</b><button type="button" class="btn tonal" data-empty="all">Показать все</button></div>`
      : `<div class="empty"><span class="empty-ic">${icon('map')}</span><b>Здесь будут наши места</b><button type="button" class="btn tonal" data-empty="add">Добавить место</button></div>`;
    return;
  }
  const html = items
    .map((p) => {
      const v = lastVisit(p);
      const avg = avgHearts(p);
      return `<button class="row" data-id="${p.id}">
        <span class="row-thumb" data-photo="${esc(v?.photos[0]?.path || '')}">${esc(p.emoji)}</span>
        <span class="row-main">
          <span class="row-title">${esc(p.title)}</span>
          <span class="row-meta">${plural(p.visits.length, 'визит', 'визита', 'визитов')}${v ? ' · ' + fmtDate(v.visited_on, true) : ''}</span>
        </span>
        <span class="row-side">
          ${p.special ? `<span class="row-star" role="img" aria-label="Особый момент">${icon('star')}</span>` : ''}
          ${avg ? `<span class="mini-hearts">${icon('heart')}${avg}</span>` : ''}
        </span>
      </button>`;
    })
    .join('');
  if (html === renderList.html) return; // те же места: фото уже на экране, не мигаем
  renderList.html = html;
  box.innerHTML = html;
  // все сразу, а не по очереди; фото ложится поверх значка, когда загрузилось
  for (const el of $$('.row-thumb[data-photo]')) {
    const path = el.dataset.photo;
    if (!path) continue;
    store.getPhotoUrl(path).then((url) => {
      if (!url || !el.isConnected) return;
      const img = new Image();
      img.alt = '';
      const badge = document.createElement('span');
      badge.className = 'emo-badge';
      badge.textContent = el.textContent;
      el.append(img);
      showImg(img, url);
      img.addEventListener('load', () => el.append(badge), { once: true });
    }).catch(() => {});
  }
}

function avgHearts(p) {
  const vals = PEOPLE.map((w) => p.ratings[w]).filter(Boolean);
  if (!vals.length) return '';
  const a = vals.reduce((s, x) => s + x, 0) / vals.length;
  return a.toFixed(1).replace('.0', '').replace('.', ',');
}

/* ───────────── нижний лист ───────────── */

function openSheet(kind, html, foot = '', { modal = false } = {}) {
  S.sheetKind = kind;
  const body = $('#sheet-body');
  body.innerHTML = html;
  // заголовок (у карточки — вместе со значком и метками) — в шапку листа, в один ряд с ✕
  const title = body.querySelector(':scope > .sheet-title, :scope > .place-head, .otd-kicker');
  $('#sheet-head').replaceChildren(...(title ? [title] : []));
  body.scrollTop = 0;
  $('#sheet-foot').innerHTML = foot;
  $('#sheet-foot').hidden = !foot;
  if (modal && $('#scrim').hidden) enter($('#scrim'), FADE_IN, 220);
  else if (!modal && !$('#scrim').hidden) leave($('#scrim'), FADE_OUT, 200);
  $('#hint').hidden = true;
  const sheet = $('#sheet');
  sheet.classList.toggle('card', kind === 'card');
  sheet.classList.toggle('form', kind === 'form');
  if (kind !== 'card') {
    $('#sheet-hero').hidden = true;
    sheet.classList.remove('has-hero', 'half', 'exp');
  }
  sheet.style.transform = '';
  requestAnimationFrame(() => sheet.classList.add('open'));
  syncBack();
}

function closeSheet() {
  const was = S.sheetKind;
  S.sheetKind = null;
  $('#sheet').classList.remove('open');
  C.exp = false;
  if (S.poiMarker) {
    S.poiMarker.remove();
    S.poiMarker = null;
  }
  if (!$('#scrim').hidden) leave($('#scrim'), [{ opacity: getComputedStyle($('#scrim')).opacity }, { opacity: 0 }], 200);
  $('#scrim').style.opacity = '';
  if (was && S.draft && !S.move) dropDraft();
  if (S.selected) selectPin(null);
  revokeFormUrls();
  syncBack();
}

/* ───────────── жест «назад» Android ─────────────
   Пока открыто что-то поверх карты (фото, диалог, лист, список, перенос булавки), в истории лежит одна
   «защитная» запись. «Назад» снимает её — закрываем верхний слой и, если ещё что-то открыто, кладём снова.
   Когда всё закрыли кнопкой, сами убираем запись, чтобы следующий «назад» не пропал впустую. */
let backPending = false;
const anyOpen = () => !!(S.searchOpen || S.filterOpen || ($('#viewer') && !$('#viewer').hidden) || !$('#dialog').hidden || S.move || S.sheetKind || S.view !== 'map');
function syncBack() {
  queueMicrotask(() => {
    syncBars();
    if (backPending) return;
    const guard = history.state && history.state.nm;
    if (anyOpen() && !guard) history.pushState({ nm: 1 }, '');
    else if (!anyOpen() && guard) {
      backPending = true;
      history.back();
    }
  });
}
function closeTopLayer() {
  if (S.searchOpen) return closeSearch();
  if (S.filterOpen) return toggleFilterMenu(false);
  if ($('#viewer') && !$('#viewer').hidden) return closeViewer();
  if (!$('#dialog').hidden) return $('#dialog-cancel').click();
  if (S.move) return endMove(false);
  if (S.sheetKind) return closeSheet();
  if (S.view !== 'map') return setView('map');
}
window.addEventListener('popstate', () => {
  if (backPending) {
    backPending = false;
    syncBack(); // пока ждали, могло открыться новое
    return;
  }
  closeTopLayer();
  syncBack();
});

/* ───────────── карточка как в Яндекс Картах ─────────────
   Фото — полосой над листом. Лист открывается наполовину; тянешь вверх — раскрывается на весь экран,
   а фото растёт до большой шапки; тянешь вниз — обратно, ещё ниже — закрывается. */
const OV = 52; // насколько лист заходит на фото (не меньше скругления листа)
const HERO_HALF = 162;
const HERO_FULL = 312;
const C = { exp: false, off: 0, canExp: false, hero: false, cover: 0 };

function setHero(p, photos) {
  const hero = $('#sheet-hero');
  const sheet = $('#sheet');
  C.hero = photos.length > 0;
  hero.hidden = !C.hero;
  sheet.classList.toggle('has-hero', C.hero);
  if (!C.hero) return (hero.innerHTML = '');
  const n = photos.length;
  hero.innerHTML = `<div class="hero-strip" id="hero-strip">${photos.map((ph, i) => `<img data-ph="${i}" alt="Фото ${i + 1} из ${n}" draggable="false">`).join('')}</div>
    <div class="hero-shade"></div>
    ${n > 1 && n <= 12 ? `<div class="hero-segs" aria-hidden="true">${photos.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('')}</div>` : ''}
    <button type="button" class="hero-count" data-grid="1" aria-label="Все фото, ${n}">${icon('camera', 's')}<span id="hero-num">${n > 12 ? `1 / ${n}` : n}</span></button>`;
  const imgs = $$('#hero-strip img');
  photos.forEach(async (ph, i) => {
    const url = await store.getPhotoUrl(ph.path).catch(() => '');
    if (imgs[i] && imgs[i].isConnected) showImg(imgs[i], url);
  });
  const strip = $('#hero-strip');
  strip.addEventListener('scroll', () => {
    const i = Math.round(strip.scrollLeft / strip.clientWidth);
    $$('.hero-segs i').forEach((el, k) => el.classList.toggle('on', k === i));
    if (n > 12) $('#hero-num').textContent = `${i + 1} / ${n}`;
  }, { passive: true });
}

// высоты: лист целиком (раскрыт) и видимая половина
function cardLayout(keepExp = false) {
  const sheet = $('#sheet');
  const body = $('#sheet-body');
  const H = sheet.parentElement.clientHeight;
  const sheetH = sheet.offsetHeight;
  const gripH = $('#sheet-grip').offsetHeight;
  const contentH = gripH + body.scrollHeight;
  const halfMax = H * (C.hero ? 0.5 : 0.62);
  const acts = body.querySelector('.actions');
  const target = acts ? acts.offsetTop + acts.offsetHeight + 24 : halfMax; // offsetTop — уже от верха листа
  let half;
  if (contentH <= Math.max(halfMax, target)) {
    half = Math.min(contentH, sheetH);
    C.canExp = false;
  } else {
    half = Math.min(Math.max(target, H * 0.36), halfMax);
    C.canExp = true;
  }
  C.off = Math.max(0, sheetH - half);
  C.exp = keepExp && C.canExp;
  sheet.style.setProperty('--off', C.off + 'px');
  sheet.classList.toggle('exp', C.exp);
  sheet.classList.toggle('half', !C.exp);
  C.cover = half + (C.hero ? HERO_HALF - OV : 0);
}
function setCardExp(on) {
  C.exp = on && C.canExp;
  const sheet = $('#sheet');
  sheet.classList.toggle('exp', C.exp);
  sheet.classList.toggle('half', !C.exp);
  if (!C.exp) $('#sheet-body').scrollTo({ top: 0, behavior: 'smooth' });
  syncBars();
}
const desktopSheet = () => matchMedia('(min-width: 720px)').matches;
function setSheetY(y) {
  if (S.sheetKind !== 'card') $('#scrim').style.opacity = 1 - Math.min(1, y / $('#sheet').offsetHeight); // фон светлеет вместе с листом
  $('#sheet').style.transform = desktopSheet() ? `translate(-50%, ${y}px)` : `translateY(${y}px)`;
}

function setupCardGestures() {
  const sheet = $('#sheet');
  const body = $('#sheet-body');
  const hero = $('#sheet-hero');
  let y0 = null, x0 = 0, base = 0, dy = 0, dragging = false, inBody = false;
  sheet.addEventListener('touchstart', (e) => {
    y0 = null;
    if (S.sheetKind !== 'card' || e.touches.length > 1 || S.saving) return;
    if (e.target.closest('#sheet-close')) return;
    inBody = body.contains(e.target);
    if (C.exp && inBody && body.scrollTop > 0) return; // обычная прокрутка
    y0 = e.touches[0].clientY;
    x0 = e.touches[0].clientX;
    base = C.exp ? 0 : C.off;
    dy = 0;
    dragging = false;
  }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    const ddy = e.touches[0].clientY - y0;
    const ddx = e.touches[0].clientX - x0;
    if (!dragging) {
      if (Math.abs(ddx) > 8 && Math.abs(ddx) > Math.abs(ddy)) return (y0 = null); // листают фото вбок
      if (Math.abs(ddy) < 6) return;
      if (ddy < 0 && (C.exp || !C.canExp)) return (y0 = null); // вверх: прокрутка, а не лист
      dragging = true;
      sheet.classList.add('dragging');
    }
    e.preventDefault();
    dy = ddy;
    const y = Math.max(0, base + dy);
    setSheetY(y);
    if (C.hero && C.canExp) {
      const k = Math.min(1, Math.max(0, 1 - y / C.off));
      hero.style.height = HERO_HALF + (HERO_FULL - HERO_HALF) * k + 'px';
    }
  }, { passive: false });
  const end = () => {
    if (y0 == null) return;
    y0 = null;
    if (!dragging) return;
    dragging = false;
    sheet.classList.remove('dragging');
    sheet.style.transform = '';
    hero.style.height = '';
    const y = base + dy;
    if (C.exp) {
      if (dy > 80) (y > C.off + 110 ? closeSheet() : setCardExp(false));
    } else if (dy < -50) setCardExp(true);
    else if (dy > 90) closeSheet();
  };
  sheet.addEventListener('touchend', end);
  sheet.addEventListener('touchcancel', end);
  // мышь: колесо вниз в половине — раскрыть, вверх у края — свернуть
  body.addEventListener('wheel', (e) => {
    if (S.sheetKind !== 'card' || !C.canExp) return;
    if (!C.exp && e.deltaY > 0) { e.preventDefault(); setCardExp(true); }
    else if (C.exp && e.deltaY < 0 && body.scrollTop <= 0) setCardExp(false);
  }, { passive: false });
  hero.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ph], [data-grid]');
    const p = placeById(sheet.dataset.place);
    if (!b || !p) return;
    if (b.dataset.grid) return openViewer(p, 0, true, b);
    openViewer(p, +b.dataset.ph, false, b);
  });
  window.addEventListener('resize', () => {
    if (S.sheetKind === 'card') cardLayout(C.exp);
  });
}

function setupSheetSwipe() {
  const body = $('#sheet-body');
  const sheet = $('#sheet');
  let y0 = null;
  let x0 = 0;
  let dy = 0;
  let dragging = false;
  body.addEventListener('touchstart', (e) => {
    if (S.sheetKind === 'form' || S.sheetKind === 'card' || e.touches.length > 1 || body.scrollTop > 0) return (y0 = null);
    y0 = e.touches[0].clientY;
    x0 = e.touches[0].clientX;
    dy = 0;
    dragging = false;
  }, { passive: true });
  body.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    const ddy = e.touches[0].clientY - y0;
    const ddx = e.touches[0].clientX - x0;
    if (!dragging) {
      if (Math.abs(ddx) > Math.abs(ddy) || ddy < 6 || body.scrollTop > 0) {
        if (Math.abs(ddx) > 8 || ddy < -6) y0 = null; // листают фото вбок или прокручивают вверх
        return;
      }
      dragging = true;
      sheet.classList.add('dragging');
    }
    e.preventDefault();
    dy = Math.max(0, ddy);
    setSheetY(dy);
  }, { passive: false });
  const end = () => {
    if (y0 == null && !dragging) return;
    y0 = null;
    if (!dragging) return;
    dragging = false;
    sheet.classList.remove('dragging');
    sheet.style.transform = '';
    if (dy > 90) closeSheet();
    else $('#scrim').style.opacity = '';
  };
  body.addEventListener('touchend', end);
  body.addEventListener('touchcancel', end);
}

function setupSheetDrag() {
  const grip = $('#sheet-grip');
  const sheet = $('#sheet');
  let y0 = null;
  let dy = 0;
  let moved = false;
  grip.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    if (S.sheetKind === 'card' && e.pointerType === 'touch') return; // палец — setupCardGestures
    moved = false;
    y0 = e.clientY;
    dy = 0;
    sheet.classList.add('dragging');
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener('pointermove', (e) => {
    if (y0 == null) return;
    dy = Math.max(0, e.clientY - y0);
    if (dy > 4) moved = true;
    setSheetY(dy + (S.sheetKind === 'card' && !C.exp ? C.off : 0));
  });
  const end = () => {
    if (y0 == null) return;
    y0 = null;
    sheet.classList.remove('dragging');
    sheet.style.transform = '';
    if (S.sheetKind === 'card' && !moved && C.canExp) return setCardExp(!C.exp); // щелчок по ручке
    if (dy > 90) closeSheet();
    else $('#scrim').style.opacity = '';
  };
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
}

/* ───────────── карточка места ───────────── */

async function openCard(id, { pick = false } = {}) {
  const p = placeById(id);
  if (!p || S.saving) return;
  if (S.draft) dropDraft();
  selectPin(id);
  if (S.view !== 'map') setView('map', true);
  else renderChips();
  const v = lastVisit(p);
  const were = p.kind === 'were';
  const photos = were ? placePhotos(p) : [];
  const tags = [
    were
      ? `<span class="tag were"><span class="dot were"></span>Были · ${plural(p.visits.length, 'раз', 'раза', 'раз')}</span>`
      : `<span class="tag want"><span class="dot want"></span>Хотим</span>`,
    p.special ? `<span class="tag gold">${icon('star')}Особый момент</span>` : '',
  ].join('');

  let html = '';
  if (pick) {
    html += `<div class="pick-bar"><span>🎲 Может, сюда?</span><button type="button" class="btn tonal" data-act="repick">${icon('shuffle', 's')}Другое</button></div>`;
  }
  html += `<div class="place-head">
      <span class="place-emoji ${p.special ? 'special' : p.kind}">${esc(p.emoji)}</span>
      <div class="place-head-main">
        <h2 class="place-title" id="sheet-title">${esc(p.title)}</h2>
        <div class="tags">${tags}</div>
      </div>
      <button type="button" class="round-btn" data-act="edit" aria-label="Изменить место">${icon('edit')}</button>
    </div>`;
  if (were) html += heartsCard(p);
  html += '<div class="actions">';
  if (were) html += `<button class="btn filled wide" data-act="add-visit">${icon('add')}Добавить визит</button>`;
  else html += `<button class="btn filled wide" data-act="went">${icon('check')}Мы сходили!</button>`;
  html += `<div class="btn-row">
      <button class="btn tonal" data-act="route">${icon('route', 's')}Маршрут</button>
      <button class="btn tonal" data-act="taxi">${icon('taxi', 's')}Такси</button>
    </div></div>`;
  if (were && p.visits.length) {
    html += `<div class="section"><div class="section-title">Визиты<span>${plural(p.visits.length, 'запись', 'записи', 'записей')}</span></div>`;
    html += p.visits.map(visitHtml).join('');
    html += '</div>';
  }
  if (!were) html += `<p class="note card-tip">Когда сходите — нажмите «Мы сходили!», и место станет вашим</p>`;
  html += `<button class="btn danger-text delete-place" data-act="delete">${icon('delete', 's')}Удалить место</button>`;
  const keepExp = S.sheetKind === 'card' && $('#sheet').dataset.place === p.id && C.exp;
  setHero(p, photos);
  openSheet('card', html);
  $('#sheet').dataset.place = p.id;
  cardLayout(keepExp);
  flyToPlace(p, { cover: C.cover });

  // фото визитов подгружаем после открытия
  for (const img of $$('.thumbs img[data-path]')) store.getPhotoUrl(img.dataset.path).then((u) => showImg(img, u)).catch(() => {});
}

/* ───────────── все фото места: сетка и листание на весь экран ───────────── */

// фото всех визитов, новые визиты первыми; у каждого — дата визита
function placePhotos(p) {
  return (p.visits || []).flatMap((v) => (v.photos || []).map((ph) => ({ ...ph, visited_on: v.visited_on })));
}
function viewerEl() {
  let el = $('#viewer');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'viewer';
  el.className = 'viewer';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Фото места');
  document.body.append(el);
  el.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-vclose]')) return closeViewer();
    if (t.closest('[data-vgrid]')) return showGrid();
    const cell = t.closest('[data-cell]');
    if (cell) return showStrip(+cell.dataset.cell);
    const nav = t.closest('[data-vnav]');
    if (nav) {
      const strip = $('#v-strip');
      strip.scrollBy({ left: +nav.dataset.vnav * strip.clientWidth, behavior: 'smooth' });
    }
  });
  return el;
}
let V = null;
function openViewer(p, i = 0, grid = false, from = null) {
  const photos = placePhotos(p);
  if (!photos.length) return;
  V = { p, photos, urls: [], from };
  if (from?.tagName === 'IMG' && from.src) V.urls[i] = from.src; // миниатюра уже загружена: растём сразу с ней
  const el = viewerEl();
  document.body.classList.add('viewing');
  syncBack();
  const cur = V;
  photos.forEach(async (ph, k) => {
    const url = await store.getPhotoUrl(ph.path).catch(() => '');
    if (V !== cur) return; // уже закрыли или открыли другое место
    V.urls[k] = url;
    for (const img of $$(`#viewer img[data-k="${k}"]`)) img.src = V.urls[k];
  });
  el.getAnimations().forEach((a) => a.cancel());
  delete el.dataset.leaving;
  el.hidden = false;
  if (grid) showGrid();
  else showStrip(i);
  growViewer(el, from, i);
}
// фото вырастает из миниатюры и уходит туда же; темнеет фон, слова проявляются следом
function fitRect(img) {
  const b = img.getBoundingClientRect();
  return b.width && img.naturalWidth ? b : null;
}
function flight(img, r) {
  const b = fitRect(img);
  if (!b) return null;
  const k = Math.max(r.width / b.width, r.height / b.height);
  const x = r.left + r.width / 2 - (b.left + b.width / 2);
  const y = r.top + r.height / 2 - (b.top + b.height / 2);
  const cx = Math.max(0, (b.width - r.width / k) / 2);
  const cy = Math.max(0, (b.height - r.height / k) / 2);
  return { transform: `translate(${x}px, ${y}px) scale(${k})`, clipPath: `inset(${cy}px ${cx}px round ${14 / k}px)` };
}
const REST = { transform: 'none', clipPath: 'inset(0px 0px round 0px)' };
async function growViewer(el, from, i) {
  if (calm.matches) return;
  const r = from?.getBoundingClientRect();
  if (!seen(r)) return el.animate(FADE_IN, { duration: 220, easing: EASE });
  if (el.classList.contains('grid-mode')) {
    el.animate([{ clipPath: clipTo(r, el, 16) }, { clipPath: FULL }], { duration: GROW, easing: EASE });
    return;
  }
  const img = $(`#viewer img[data-k="${i}"]`);
  el.animate([{ backgroundColor: 'rgba(17, 17, 17, 0)' }, { backgroundColor: 'rgb(17, 17, 17)' }], { duration: GROW, easing: EASE });
  $('.v-top', el)?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.15 }, { opacity: 1, offset: 0.5 }, { opacity: 1 }], { duration: GROW });
  if (img && !fitRect(img)) {
    img.style.visibility = 'hidden';
    await Promise.race([img.decode().catch(() => {}), new Promise((ok) => setTimeout(ok, 150))]);
    img.style.visibility = '';
  }
  const f = img?.isConnected && flight(img, r);
  if (f) img.animate([f, REST], { duration: GROW, easing: EASE });
  else img?.animate(FADE_IN, { duration: 220 });
}
function closeViewer() {
  const el = $('#viewer');
  if (!el || el.hidden) return;
  const { from } = V || {};
  const strip = $('#v-strip');
  const i = strip ? Math.round(strip.scrollLeft / strip.clientWidth) : -1;
  V = null;
  const done = () => { if (!V) el.innerHTML = ''; };
  // миниатюра этого же фото, если она видна в карточке
  let back = from?.isConnected ? from : null;
  if (i >= 0 && from) {
    const hero = from.closest('#hero-strip');
    if (hero) {
      hero.scrollTo({ left: i * hero.clientWidth, behavior: 'instant' });
      back = hero.children[i];
    } else if (from.dataset.path) back = [...document.querySelectorAll('.thumbs img[data-path]')].find((x) => x.dataset.path === from.dataset.path && +from.dataset.k0 === i) || null;
  }
  const r = back?.getBoundingClientRect();
  const img = i >= 0 && $(`#viewer img[data-k="${i}"]`);
  const f = img && seen(r) && !calm.matches && flight(img, r);
  if (f) {
    $('.v-top', el)?.animate(FADE_OUT, { duration: 120, fill: 'forwards' });
    img.animate([REST, f], { duration: SHRINK, easing: EASE, fill: 'forwards' });
    leave(el, [{ backgroundColor: 'rgb(17, 17, 17)' }, { backgroundColor: 'rgba(17, 17, 17, 0)' }], SHRINK, done);
  } else if (i < 0 && seen(r)) leave(el, [{ clipPath: FULL }, { clipPath: clipTo(r, el, 16) }], SHRINK, done);
  else leave(el, FADE_OUT, 180, done);
  document.body.classList.remove('viewing');
  syncBack();
}
const vTop = (mid, right = '') => `<div class="v-top"><button type="button" class="v-btn" data-vclose="1" aria-label="Закрыть">${icon('close')}</button>
  <span class="v-title">${mid}</span>${right || '<span class="v-btn-gap"></span>'}</div>`;
function showGrid() {
  queueMicrotask(syncBars);
  const { p, photos, urls } = V;
  $('#viewer').className = 'viewer grid-mode';
  let html = vTop(`${esc(p.title)}<small>${plural(photos.length, 'фото', 'фото', 'фото')}</small>`);
  html += '<div class="v-grid">';
  let day = null;
  photos.forEach((ph, k) => {
    if (ph.visited_on !== day) {
      day = ph.visited_on;
      html += `<div class="v-day">${esc(fmtDate(day))}</div>`;
    }
    html += `<button type="button" class="v-cell" data-cell="${k}" aria-label="Фото ${k + 1}"><img data-k="${k}" alt="" src="${esc(urls[k] || '')}"></button>`;
  });
  $('#viewer').innerHTML = html + '</div>';
}
function showStrip(i) {
  queueMicrotask(syncBars);
  const { photos, urls } = V;
  const n = photos.length;
  $('#viewer').className = 'viewer strip-mode';
  $('#viewer').innerHTML =
    vTop(`<span id="v-count">${i + 1} из ${n}</span><small id="v-day">${esc(fmtDate(photos[i].visited_on))}</small>`,
      n > 1 ? `<button type="button" class="v-btn" data-vgrid="1" aria-label="Все фото">${icon('grid')}</button>` : '') +
    `<div class="v-strip" id="v-strip">${photos.map((ph, k) => `<div class="v-slide"><img data-k="${k}" alt="Фото ${k + 1} из ${n}" src="${esc(urls[k] || '')}"></div>`).join('')}</div>` +
    (n > 1 ? `<button type="button" class="v-nav prev" data-vnav="-1" aria-label="Предыдущее">${icon('prev')}</button><button type="button" class="v-nav next" data-vnav="1" aria-label="Следующее">${icon('next')}</button>` : '');
  const strip = $('#v-strip');
  strip.scrollLeft = i * strip.clientWidth;
  strip.addEventListener('scroll', () => {
    const k = Math.min(n - 1, Math.max(0, Math.round(strip.scrollLeft / strip.clientWidth)));
    $('#v-count').textContent = `${k + 1} из ${n}`;
    $('#v-day').textContent = fmtDate(photos[k].visited_on);
  }, { passive: true });
}

function heartsCard(p) {
  const row = (who) => {
    const mine = who === S.who;
    const n = p.ratings[who] || 0;
    const hearts = [1, 2, 3, 4, 5]
      .map((i) => `<${mine ? 'button' : 'span'} class="heart${i <= n ? ' on' : ''}" ${mine ? `data-heart="${i}" aria-label="${i} из 5"` : ''}>${icon(i <= n ? 'heart' : 'heart-o')}</${mine ? 'button' : 'span'}>`)
      .join('');
    return `<div class="hearts-row">
      <span class="avatar mini ${who === 'Шохида' ? 'h' : 's'}">${face(who)}</span>
      <span class="hearts-name">${who}${mine ? '<small>ты</small>' : ''}</span>
      <span class="hearts${mine ? '' : ' ro'}" ${mine ? '' : `aria-label="${n ? n + ' из 5' : 'ещё не оценил' + (who === 'Шохида' ? 'а' : '')}"`}>${hearts}</span>
    </div>`;
  };
  // сначала ты, потом второй
  const order = [S.who, ...PEOPLE.filter((w) => w !== S.who)];
  return `<div class="hearts-card" id="hearts-card">${order.map(row).join('')}</div>`;
}

// фото визита мозаикой: 1 — широкое, 2 — пополам, 3 — большое и два сбоку, 4+ — 2×2 с «+N»
function mosaicHtml(photos) {
  const n = photos.length;
  const shown = photos.slice(0, 4);
  return `<div class="thumbs mosaic n${Math.min(n, 4)}">${shown.map((ph, i) => {
    const more = i === 3 && n > 4 ? `<span class="m-more" aria-hidden="true">+${n - 4}</span>` : '';
    return `<div class="m-tile"><img data-path="${esc(ph.path)}" alt="Фото ${i + 1} из ${n}">${more}</div>`;
  }).join('')}</div>`;
}

function visitHtml(v) {
  return `<div class="visit" data-visit="${v.id}">
    <div class="visit-head">
      <div class="visit-when"><span class="visit-date">${fmtDate(v.visited_on)}</span><span class="visit-by">${addedBy(v.created_by)}</span></div>
      <button class="btn visit-edit" data-act="edit-visit" data-id="${v.id}" aria-label="Изменить визит">${icon('edit', 's')}Изменить</button>
    </div>
    ${v.photos.length ? mosaicHtml(v.photos) : ''}
    ${v.note ? `<p class="visit-note">${esc(v.note)}</p>` : ''}
    ${isSafeUrl(v.album_url) ? `<div class="visit-links"><a class="btn text" href="${esc(v.album_url)}" target="_blank" rel="noopener">${icon('open', 's')}Все фото</a></div>` : ''}
  </div>`;
}

async function onCardAction(act, btn) {
  const p = placeById($('#sheet').dataset.place);
  if (!p) return;
  if (act === 'add-visit') return openVisitForm(p, null);
  if (act === 'route') return openExt(`https://yandex.ru/maps/?rtext=~${p.lat},${p.lng}&rtt=auto`);
  if (act === 'taxi') return openExt(`https://3.redirect.appmetrica.yandex.com/route?end-lat=${p.lat}&end-lon=${p.lng}&appmetrica_tracking_id=1178268795219780156&ref=nashimesta`);
  if (act === 'repick') return pickPlace(p.id);
  if (act === 'went') return openVisitForm(p, null, { convert: true });
  if (act === 'edit') return openPlaceForm({ place: p });
  if (act === 'edit-visit') return openVisitForm(p, p.visits.find((v) => v.id === btn.dataset.id));
  if (act === 'delete') {
    const ok = await confirmDialog(`Удалить «${p.title}»?`, p.kind === 'were' ? 'Визиты и фото удалятся вместе с ним. Вернуть можно из корзины 30 дней.' : 'Булавка исчезнет с карты.');
    if (!ok) return;
    try {
      await store.deletePlace(p.id);
    } catch (e) {
      return toast('Не удалилось. Проверь интернет');
    }
    closeSheet();
    await reload();
    toast('Место удалено');
  }
}

async function onHeart(n) {
  const p = placeById($('#sheet').dataset.place);
  if (!p) return;
  const cur = p.ratings[S.who] || 0;
  const next = cur === n ? 0 : n; // повторный тап по тому же сердечку — снять оценку
  p.ratings[S.who] = next || undefined;
  if (!next) delete p.ratings[S.who];
  $('#hearts-card').outerHTML = heartsCard(p);
  vibrate(10);
  try {
    await store.setRating(p.id, S.who, next);
  } catch (e) {
    toast(navigator.onLine ? 'Не сохранилось. Попробуй ещё раз' : 'Не сохранилось: нет интернета');
  }
  if (S.view === 'list') renderList();
}

/* ───────────── формы ───────────── */

let form = null; // состояние открытой формы

function revokeFormUrls() {
  if (!form) return;
  for (const ph of form.photos || []) if (ph.blob && ph.url) URL.revokeObjectURL(ph.url);
  form = null;
}

function startCreate(lngLat, prefill = null) {
  if (S.saving) return toast('Подожди, ещё сохраняю');
  closeSheet();
  dropDraft();
  setView('map');
  const draft = { kind: prefill?.kind || 'were', emoji: prefill?.emoji || '✨', title: prefill?.title || '' };
  const el = pinEl(draft, true);
  el.classList.add('is-draft');
  const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(lngLat).addTo(S.map);
  S.draft = { marker, lngLat };
  flyToPlace({ lng: lngLat.lng, lat: lngLat.lat }, { zoom: S.map.getZoom() });
  openPlaceForm({ lngLat, prefill });
}

function dropDraft() {
  if (S.draft) S.draft.marker.remove();
  S.draft = null;
}

function emojiGrid(sel) {
  return `<div class="emoji-grid" role="radiogroup" aria-label="Вид места">${KINDS.map(
    (k) => `<button type="button" class="emoji-opt${k.e === sel ? ' on' : ''}" data-emoji="${k.e}" role="radio" aria-checked="${k.e === sel}"><span class="emo">${k.e}</span>${k.t}</button>`,
  ).join('')}</div>`;
}

function visitFields(v) {
  return `<div class="stack">
    <label class="field"><span class="field-label">Когда</span>
      <span class="field-row"><input type="date" name="visited_on" value="${esc(v.visited_on || today())}" max="${today()}" required></span></label>
    <div class="field"><span class="field-label">Фото · лучше 3–5 кадров</span>
      <div class="photos-grid" id="photos-grid"></div></div>
    <label class="field"><span class="field-label">Что было</span>
      <span class="field-row"><textarea name="note" rows="3" maxlength="1000" placeholder="Пара тёплых слов об этом дне">${esc(v.note || '')}</textarea></span></label>
    <label class="field"><span class="field-label">Все фото</span>
      <span class="field-row"><input type="url" name="album_url" inputmode="url" value="${esc(v.album_url || '')}" placeholder="Ссылка на альбом Google Фото"></span>
      <span class="field-help">Откроется в новой вкладке</span></label>
  </div>`;
}

function ratingField(n) {
  return `<div class="field"><span class="field-label">Твои сердечки</span>
    <div class="hearts" id="form-hearts">${[1, 2, 3, 4, 5]
      .map((i) => `<button type="button" class="heart${i <= n ? ' on' : ''}" data-fheart="${i}" aria-label="${i} из 5">${icon(i <= n ? 'heart' : 'heart-o')}</button>`)
      .join('')}</div></div>`;
}

const formFoot = (saveLabel = 'Сохранить') =>
  `<div class="save-prog" id="save-prog" hidden><div class="save-step" id="save-step" role="status"></div><div class="save-track"><i id="save-bar"></i></div></div>` +
  `<div class="btn-row"><button class="btn tonal" data-form="cancel">Отмена</button><button class="btn filled" data-form="save" id="save-btn">${saveLabel}</button></div>`;

/* Место: создать или изменить */
function openPlaceForm({ place = null, lngLat = null, prefill = null }) {
  const isNew = !place;
  revokeFormUrls();
  form = {
    type: 'place',
    place,
    lngLat,
    kind: place?.kind || prefill?.kind || 'were',
    emoji: place?.emoji || prefill?.emoji || '☕',
    special: !!place?.special,
    hearts: place ? place.ratings[S.who] || 0 : 0,
    photos: [],
  };
  if (S.draft) setDraftLook();
  const html = `
    <h2 class="sheet-title" id="sheet-title">${isNew ? 'Новое место' : 'Изменить место'}</h2>
    <form id="the-form" class="stack" novalidate>
      ${isNew ? `<div class="seg" role="radiogroup" aria-label="Что это">
        <button type="button" data-kind="were" class="${form.kind === 'were' ? 'on' : ''}" role="radio" aria-checked="${form.kind === 'were'}"><span class="dot were"></span>Были</button>
        <button type="button" data-kind="want" class="${form.kind === 'want' ? 'on' : ''}" role="radio" aria-checked="${form.kind === 'want'}"><span class="dot want"></span>Хотим</button>
      </div>` : ''}
      <label class="field"><span class="field-label">Название</span>
        <span class="field-row"><input name="title" maxlength="60" value="${esc(place?.title || prefill?.title || '')}" placeholder="Например, «Наше кафе»" autocomplete="off" required></span></label>
      <div class="field"><span class="field-label">Вид места</span>${emojiGrid(form.emoji)}</div>
      <button type="button" class="switch-row" id="special-row" aria-pressed="${form.special}">
        ${icon('star')}<span class="switch-main"><b>Особый момент</b><span>Булавка станет золотой</span></span>
        <span class="switch${form.special ? ' on' : ''}"></span>
      </button>
      ${!isNew ? `<button type="button" class="btn tonal wide" id="move-pin">${icon('move', 's')}Передвинуть булавку</button>` : ''}
      ${isNew ? `<div id="first-visit" ${form.kind === 'were' ? '' : 'hidden'}>
        <div class="section-title" style="margin-top:8px">Первый визит</div>
        ${visitFields({})}
        ${ratingField(0)}
      </div>` : ''}
    </form>`;
  form.saveLabel = 'Сохранить';
  openSheet('form', html, formFoot('Сохранить'), { modal: false });
  if (isNew) renderPhotos();
}

function setDraftLook() {
  if (!S.draft || !form) return;
  const el = S.draft.marker.getElement().firstElementChild;
  el.className = 'pin ' + (form.special ? 'special' : form.kind);
  $('.pin-face', el).textContent = form.emoji;
}

/* Визит: добавить, изменить, или «Мы сходили!» */
function openVisitForm(place, visit, { convert = false } = {}) {
  revokeFormUrls();
  form = {
    type: 'visit',
    place,
    visit,
    convert,
    hearts: place.ratings[S.who] || 0,
    photos: (visit?.photos || []).map((ph) => ({ photo: ph, url: '' })),
    removed: [],
  };
  const title = convert ? 'Как всё прошло?' : visit ? 'Изменить визит' : 'Новый визит';
  const html = `
    <h2 class="sheet-title" id="sheet-title">${title}</h2>
    <p class="note">${esc(place.emoji)} ${esc(place.title)}</p>
    <form id="the-form" novalidate>
      ${visitFields(visit || {})}
      <div style="margin-top:14px">${ratingField(form.hearts)}</div>
      ${visit ? `<button type="button" class="btn danger-text wide" style="margin-top:16px" id="del-visit">${icon('delete', 's')}Удалить визит</button>` : ''}
    </form>`;
  form.saveLabel = convert ? 'Сохранить визит' : 'Сохранить';
  openSheet('form', html, formFoot(form.saveLabel));
  renderPhotos();
  form.photos.forEach(async (ph) => {
    ph.url = await store.getPhotoUrl(ph.photo.path);
    renderPhotos();
  });
}

function renderPhotos() {
  const grid = $('#photos-grid');
  if (!grid || !form) return;
  const tiles = form.photos.map(
    (ph, i) => `<div class="ph ${ph.state || ''}">${ph.url ? `<img src="${esc(ph.url)}" alt="">` : '<span class="ph-busy">Сжимаем…</span>'}
      ${ph.state === 'up' ? '<span class="ph-state up"><i class="spin"></i>Загружаю</span>'
        : ph.state === 'ok' ? `<span class="ph-state ok">${icon('check', 'xs')}Загружено</span>`
        : ph.state === 'err' ? '<span class="ph-state err">Не загрузилось</span>'
        : ph.url && !S.saving ? `<button type="button" class="ph-remove" data-rm="${i}">Убрать</button>` : ''}</div>`,
  );
  if (form.photos.length < MAX_PHOTOS) {
    tiles.push(`<button type="button" class="ph-add" id="ph-add">${icon('photo')}${form.photos.length ? 'Ещё фото' : 'Добавить'}</button>`);
  }
  grid.innerHTML = tiles.join('');
  const btn = $('#save-btn');
  if (btn && !S.saving) {
    const wait = form.photos.filter((p) => !p.url).length;
    btn.disabled = wait > 0;
    btn.textContent = wait ? `Сжимаю фото (${wait})…` : form.saveLabel || 'Сохранить';
  }
}

async function addFiles(files) {
  if (!form) return;
  const room = MAX_PHOTOS - form.photos.length;
  const list = [...files].slice(0, room);
  if (files.length > room) toast(`Влезет ещё ${plural(room, 'фото', 'фото', 'фото')}, лишние не взяли`);
  const slots = list.map(() => ({ blob: null, url: '' }));
  form.photos.push(...slots);
  renderPhotos();
  const f0 = form;
  await Promise.all(
    list.map(async (file, i) => {
      try {
        const blob = await compressImage(file);
        slots[i].blob = blob;
        slots[i].url = URL.createObjectURL(blob);
      } catch {
        f0.photos = f0.photos.filter((x) => x !== slots[i]);
        toast('Это фото не открылось. Попробуй другое');
      }
      if (form === f0) renderPhotos();
    }),
  );
}

function readForm() {
  const fd = new FormData($('#the-form'));
  const o = {};
  for (const [k, v] of fd.entries()) o[k] = String(v).trim();
  return o;
}

function validateVisit(o) {
  if (o.album_url && !isSafeUrl(o.album_url)) return 'Ссылка на альбом должна начинаться с https://';
  if (!o.visited_on) return 'Укажи дату';
  return '';
}

async function saveForm() {
  if (!form || S.saving) return;
  if (form.photos.some((p) => !p.url)) return toast('Подожди, фото ещё сжимаются');
  const o = readForm();
  const f = form;
  // проверки до начала
  if (f.type === 'place') {
    if (!o.title) {
      $('[name=title]').focus();
      return toast('Дай месту название');
    }
    if (!f.place && f.kind === 'were') {
      const err = validateVisit(o);
      if (err) return toast(err);
    }
  } else {
    const err = validateVisit(o);
    if (err) return toast(err);
  }
  const newPhotos = f.photos.filter((p) => p.blob && !p.uploaded).length;
  const withVisit = f.type === 'visit' || (!f.place && f.kind === 'were');
  const total = 1 + (withVisit ? 1 : 0) + newPhotos;
  let done = 0;
  const step = (text) => {
    const prog = $('#save-prog');
    if (!prog) return;
    prog.hidden = false;
    prog.classList.remove('err'); // «Повторить» после сбоя: полоса снова обычная
    $('#save-step').textContent = text;
    $('#save-bar').style.width = `${Math.max(6, Math.round((done / total) * 100))}%`;
    $('#save-btn').textContent = 'Сохраняю…';
  };
  S.saving = true;
  $('#save-btn').disabled = true;
  $('#sheet').classList.add('saving');
  renderPhotos();
  try {
    let placeId = f.place?.id || f.savedPlaceId;
    if (f.type === 'place') {
      step(f.place ? 'Сохраняю место…' : 'Ставлю булавку…');
      const ll = f.lngLat || { lng: f.place.lng, lat: f.place.lat };
      if (!f.savedPlaceId) {
        const saved = await store.savePlace({
          id: f.place?.id, kind: f.kind, title: o.title, emoji: f.emoji, special: f.special, lat: ll.lat, lng: ll.lng, created_by: S.who,
        });
        placeId = f.savedPlaceId = saved.id;
      }
    } else {
      step('Сохраняю визит…');
      if (f.convert && !f.converted) {
        await store.savePlace({ id: f.place.id, kind: 'were' });
        f.converted = true;
      }
    }
    done++;
    if (withVisit) {
      if (f.type === 'place') step('Сохраняю визит…');
      await saveVisitData(placeId, f.visit, o, f, (i, n) => {
        step(`Загружаю фото ${i} из ${n}…`);
        if (i === 1) $('#photos-grid')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }, () => { done++; step('Загружаю фото…'); });
      done++;
    }
    const kindWere = f.kind === 'were' || f.place?.kind === 'were' || f.type === 'visit';
    if (kindWere && f.hearts !== (f.place?.ratings[S.who] || 0)) await store.setRating(placeId, S.who, f.hearts);
    done = total;
    step('Готово');
    if (f.type === 'place') dropDraft();
    await reload();
    const title = f.type === 'place' ? (f.place ? 'Место сохранено' : 'Булавка на карте') : f.convert ? 'Теперь это наше место' : 'Визит сохранён';
    showSaved(title, placeId);
  } catch (e) {
    S.saving = false;
    $('#sheet').classList.remove('saving');
    for (const p of f.photos) if (p.state === 'up') p.state = 'err';
    renderPhotos();
    if ($('#save-step')) {
      $('#save-step').textContent = 'Не всё сохранилось. Проверь интернет и нажми «Повторить»';
      $('#save-prog').classList.add('err');
      const btn = $('#save-btn');
      btn.disabled = false;
      btn.textContent = 'Повторить';
    } else toast('Не всё сохранилось. Проверь интернет');
    console.warn("save", e);
  }
}
// «Сохранено» — в самой кнопке, без отдельного окна; следом форма становится карточкой места
function showSaved(title, placeId) {
  $('#save-step').textContent = title;
  $('#save-prog').classList.add('ok');
  const btn = $('#save-btn');
  btn.classList.add('done');
  btn.innerHTML = `${icon('check')}Готово`;
  vibrate(20);
  setTimeout(() => {
    S.saving = false;
    $('#sheet').classList.remove('saving');
    openCard(placeId);
    const m = S.markers.get(placeId);
    const el = m && m.getElement().firstElementChild;
    if (el) {
      el.classList.remove('pop');
      void el.offsetWidth;
      el.classList.add('pop');
    }
  }, 700);
}
async function saveVisitData(placeId, visit, o, f, onPhoto = () => {}, onPhotoDone = () => {}) {
  const data = { visited_on: o.visited_on, note: o.note || '', album_url: o.album_url || '', created_by: S.who };
  let vid = visit ? visit.id : f.savedVisitId;
  if (visit && !f.visitSaved) {
    await store.updateVisit({ id: visit.id, ...data, created_by: undefined });
    f.visitSaved = true;
  } else if (!vid) {
    const v = await store.addVisit(placeId, data);
    vid = f.savedVisitId = v.id;
  }
  for (const ph of f.removed || []) await store.removePhoto(ph);
  f.removed = [];
  const todo = f.photos.filter((p) => p.blob && !p.uploaded);
  let i = 0;
  for (const [pos, ph] of f.photos.entries()) {
    if (!ph.blob || ph.uploaded) continue;
    i++;
    onPhoto(i, todo.length);
    ph.state = 'up';
    renderPhotos();
    await store.uploadPhoto(vid, ph.blob, pos);
    ph.uploaded = true;
    ph.state = 'ok';
    renderPhotos();
    onPhotoDone();
  }
}

/* ───────────── перенос булавки ───────────── */

function startMove(place) {
  const m = S.markers.get(place.id);
  if (!m) return;
  closeSheet();
  S.move = { place, marker: m, orig: m.getLngLat() };
  S.selected = place.id; // выбранная булавка не уходит в группу
  updateClusters();
  syncBack();
  m.setDraggable(true);
  const inner = m.getElement().firstElementChild;
  inner.classList.add('selected');
  const onStart = () => inner.classList.add('dragging');
  const onEnd = () => {
    inner.classList.remove('dragging');
    vibrate(15);
  };
  m.on('dragstart', onStart);
  m.on('dragend', onEnd);
  S.move.off = () => {
    m.off('dragstart', onStart);
    m.off('dragend', onEnd);
  };
  $('#chips').hidden = true;
  $('#movebar').hidden = false;
  $('#hint').hidden = true;
}

async function endMove(save) {
  const mv = S.move;
  if (!mv) return;
  S.move = null;
  mv.off?.();
  mv.marker.setDraggable(false);
  syncBack();
  $('#chips').hidden = false;
  $('#movebar').hidden = true;
  if (save) {
    const ll = mv.marker.getLngLat();
    try {
      await store.savePlace({ id: mv.place.id, lat: ll.lat, lng: ll.lng });
      await reload();
      toast('Булавка передвинута');
    } catch (e) {
      mv.marker.setLngLat(mv.orig);
      toast('Не сохранилось, булавка вернулась на место. Проверь интернет');
    }
  } else mv.marker.setLngLat(mv.orig);
  openCard(mv.place.id);
}

/* ───────────── «Добавить» ───────────── */

function openAddMenu() {
  setView('map');
  const html = `
    <h2 class="sheet-title" id="sheet-title">Поставить булавку</h2>
    <div class="menu">
      <button class="menu-item" data-add="here"><span class="menu-ic">${icon('here')}</span>
        <span class="menu-main"><b>Я здесь</b><span>Булавка там, где ты сейчас</span></span></button>
      <button class="menu-item" data-add="link"><span class="menu-ic">${icon('link')}</span>
        <span class="menu-main"><b>Вставить ссылку</b><span>Из Google Карт или Яндекс Карт</span></span></button>
    </div>
    <p class="menu-foot">${icon('touch', 's')}Или зажми точку на карте</p>`;
  openSheet('add-menu', html);
}

function addHere() {
  if (!navigator.geolocation) return toast('Телефон не даёт узнать место');
  toast('Ищем, где ты…', 8000);
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      $('#toast').classList.remove('on');
      startCreate({ lng: pos.coords.longitude, lat: pos.coords.latitude });
    },
    (err) => toast(err.code === 1 ? 'Разреши доступ к месту в настройках браузера' : 'Не получилось узнать место. Попробуй ещё раз'),
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
  );
}

function openLinkForm() {
  const html = `
    <h2 class="sheet-title" id="sheet-title">Вставить ссылку</h2>
    <p class="note">Поделись местом из карт и вставь сюда</p>
    <form id="link-form" class="stack" novalidate>
      <label class="field"><span class="field-label">Ссылка или координаты</span>
        <span class="field-row"><textarea name="link" rows="3" placeholder="https://maps.google.com/… или 41.31, 69.28"></textarea></span></label>
      <p class="form-error" id="link-error" role="alert"></p>
      ${navigator.clipboard?.readText ? `<button type="button" class="btn tonal wide" id="paste-btn">${icon('link', 's')}Вставить из буфера</button>` : ''}
    </form>`;
  openSheet('link', html, `<div class="btn-row"><button class="btn tonal" data-link="cancel">Отмена</button><button class="btn filled" data-link="go">Найти точку</button></div>`);
}

function goLink() {
  const val = $('#link-form [name=link]').value;
  const r = parseLocation(val);
  if (r.error) {
    $('#link-error').textContent = r.error;
    return;
  }
  startCreate({ lng: r.lng, lat: r.lat });
  S.map.jumpTo({ center: [r.lng, r.lat], zoom: Math.max(S.map.getZoom(), 15) });
}

/* ───────────── «Я» ───────────── */

function openMe() {
  const other = PEOPLE.find((w) => w !== S.who);
  const v = variant();
  const html = `
    <div class="place-head">
      <span class="avatar big ${S.who === 'Шохида' ? 'h' : 's'}">${face(S.who)}</span>
      <div class="place-head-main"><h2 class="place-title">${S.who}</h2>
        <p class="note">Сердечки ставятся от тебя</p></div>
    </div>
    <div class="paper"><div class="menu">
      <button class="menu-item" data-me="swap"><span class="menu-ic">${icon('swap')}</span>
        <span class="menu-main"><b>Я — ${other}</b><span>Сменить, кто держит телефон</span></span></button>
    </div>
    <div class="section"><div class="section-title">Тема</div>
      <div class="seg" role="radiogroup" aria-label="Тема">
        ${[['auto', 'Авто'], ['light', 'Светлая'], ['dark', 'Тёмная']].map(([k, t]) => `<button type="button" data-theme-set="${k}" class="${k === themePref() ? 'on' : ''}" role="radio" aria-checked="${k === themePref()}">${t}</button>`).join('')}
      </div></div>
    <div class="section"><div class="section-title">Вид карты</div>
      <div class="seg" role="radiogroup" aria-label="Вид карты">
        <button type="button" data-mapv="a" class="${v === 'a' ? 'on' : ''}" role="radio" aria-checked="${v === 'a'}">Чистая</button>
        <button type="button" data-mapv="b" class="${v === 'b' ? 'on' : ''}" role="radio" aria-checked="${v === 'b'}">Объёмная</button>
      </div></div>
    <div class="section menu">
      ${store.mode === 'demo' ? `<button class="menu-item" data-me="reset"><span class="menu-ic">${icon('restore')}</span>
        <span class="menu-main"><b>Сбросить демо</b><span>Вернуть примеры мест</span></span></button>` : ''}
      ${store.mode !== 'demo' ? `<button class="menu-item" data-me="history"><span class="menu-ic">${icon('history')}</span>
        <span class="menu-main"><b>История изменений</b><span>Кто что добавил и поменял</span></span></button>` : ''}
      ${store.mode !== 'demo' ? `<button class="menu-item" data-me="trash"><span class="menu-ic">${icon('delete')}</span>
        <span class="menu-main"><b>Корзина</b><span>Удалённое за 30 дней можно вернуть</span></span></button>` : ''}
      <button class="menu-item" data-me="logout"><span class="menu-ic">${icon('logout')}</span>
        <span class="menu-main"><b>Выйти</b><span>Понадобится общий пароль</span></span></button>
    </div>
    <p class="note credits">Карта: <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a>, данные © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">участники OpenStreetMap</a></p></div>`;
  $('#me-body').innerHTML = html;
}

/* Тема: выбор хранится на телефоне; «Авто» идёт за системой. Карта перекрашивается на месте. */
async function applyTheme() {
  const t = themePref() === 'auto' ? (sysDark() ? 'dark' : 'light') : themePref();
  if (document.documentElement.dataset.theme === t) return;
  document.documentElement.dataset.theme = t;
  $('meta[name=theme-color]').content = t === 'dark' ? '#100e0d' : '#ece8e0';
  syncBars();
  if (!S.map) return;
  try {
    S.map.setStyle(await buildStyle(variant(), layerPrefs(), isDark()));
  } catch {
    toast('Карта перекрасится, когда появится интернет');
  }
}
darkMq.addEventListener('change', applyTheme);
addEventListener('nm-theme', applyTheme); // приложение: телефон сменил тему
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && applyTheme());

async function onMe(act) {
  if (act === 'swap') {
    S.who = PEOPLE.find((w) => w !== S.who);
    localStorage.setItem('nm.who', S.who);
    updateMe();
    openMe();
    toast(`Теперь ты — ${S.who}`);
  } else if (act === 'reset') {
    resetDemo();
    location.reload();
  } else if (act === 'history') {
    openHistory();
  } else if (act === 'trash') {
    openTrash();
  } else if (act === 'logout') {
    await store.signOut();
    localStorage.removeItem('nm.auth');
    forgetPlaces();
    location.reload();
  }
}

/* ───────────── диалог ───────────── */

function confirmDialog(title, text) {
  return new Promise((resolve) => {
    $('#dialog-title').textContent = title;
    $('#dialog-text').textContent = text;
    enter($('#dialog'), FADE_IN, 220);
    syncBack();
    const done = (v) => {
      if (!$('#dialog').hidden) leave($('#dialog'), FADE_OUT, 160);
      syncBack();
      resolve(v);
    };
    $('#dialog-ok').onclick = () => done(true);
    $('#dialog-cancel').onclick = () => done(false);
    $('#dialog').onclick = (e) => e.target.id === 'dialog' && done(false);
    $('#dialog-cancel').focus();
  });
}

/* ───────────── слои карты, заведения и поиск (20.12.2026) ───────────── */

const LAYER_DEF = { poi: true, labels: true, metro: true };
function layerPrefs() {
  try {
    return { ...LAYER_DEF, ...JSON.parse(localStorage.getItem('nm.layers') || '{}') };
  } catch {
    return { ...LAYER_DEF };
  }
}
function toggleLayer(g) {
  const L = layerPrefs();
  L[g] = !L[g];
  localStorage.setItem('nm.layers', JSON.stringify(L));
  if (!S.map) return;
  for (const l of S.map.getStyle().layers) {
    if (l.metadata?.['nm:group'] === g) S.map.setLayoutProperty(l.id, 'visibility', L[g] ? 'visible' : 'none');
  }
}

// что это за место — по классу OpenStreetMap
const POI_KIND = {
  cafe: ['Кафе', '☕'], ice_cream: ['Мороженое', '☕'], bakery: ['Пекарня', '☕'], coffee: ['Кофейня', '☕'],
  restaurant: ['Ресторан', '🍽'], fast_food: ['Фастфуд', '🍽'], food_court: ['Фудкорт', '🍽'], bar: ['Бар', '🍽'], pub: ['Паб', '🍽'], beer: ['Бар', '🍽'],
  cinema: ['Кинотеатр', '🎬'], park: ['Парк', '🌳'], garden: ['Сад', '🌳'],
  shop: ['Магазин', '🛍'], grocery: ['Продукты', '🛍'], supermarket: ['Супермаркет', '🛍'], convenience: ['Магазин', '🛍'], mall: ['Торговый центр', '🛍'],
  clothing_store: ['Одежда', '🛍'], clothes: ['Одежда', '🛍'], department_store: ['Универмаг', '🛍'],
  museum: ['Музей', '🏛'], theatre: ['Театр', '🎡'], attraction: ['Достопримечательность', '🎡'], zoo: ['Зоопарк', '🎡'],
  theme_park: ['Парк развлечений', '🎡'], amusement_park: ['Парк развлечений', '🎡'], bowling_alley: ['Боулинг', '🎡'], stadium: ['Стадион', '🎡'],
  peak: ['Вершина', '⛰'], mountain: ['Горы', '⛰'],
  pharmacy: ['Аптека', '✨'], hospital: ['Больница', '✨'], bank: ['Банк', '✨'], hotel: ['Гостиница', '✨'], lodging: ['Гостиница', '✨'],
  fuel: ['Заправка', '✨'], school: ['Школа', '✨'], college: ['Учёба', '✨'], university: ['Университет', '✨'], place_of_worship: ['Храм', '✨'],
  subway: ['Станция метро', '✨'], railway: ['Станция', '✨'], bus: ['Остановка', '✨'],
};
const poiKind = (...keys) => keys.map((k) => POI_KIND[k]).find(Boolean) || [null, '✨'];

function poiAt(pt) {
  if (!S.map) return null;
  const layers = S.map.getStyle().layers
    .filter((l) => ['poi', 'metro'].includes(l.metadata?.['nm:group']) && S.map.getLayoutProperty(l.id, 'visibility') !== 'none')
    .map((l) => l.id);
  if (!layers.length) return null;
  const r = 14;
  const f = S.map.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]], { layers })[0];
  if (!f || f.geometry.type !== 'Point') return null;
  const pr = f.properties || {};
  const title = pr['name:ru'] || pr.name || pr.name_int;
  if (!title) return null;
  const [label, emoji] = poiKind(pr.subclass, pr.class);
  const [lng, lat] = f.geometry.coordinates;
  return { name: title, sub: label || '', emoji, lngLat: { lng, lat } };
}

function openPoi(o) {
  if (S.saving) return;
  closeSheet();
  S.poi = o;
  const el = document.createElement('div');
  el.className = 'poi-dot';
  S.poiMarker = new maplibregl.Marker({ element: el }).setLngLat(o.lngLat).addTo(S.map);
  const html = `<div class="place-head">
      <span class="place-emoji want">${esc(o.emoji)}</span>
      <div class="place-head-main"><h2 class="place-title" id="sheet-title">${esc(o.name)}</h2>${o.sub ? `<div class="poi-sub">${esc(o.sub)}</div>` : ''}</div>
    </div>
    <div class="actions">
      <button class="btn filled wide" data-poi="want">${icon('add')}Хотим сюда</button>
      <div class="btn-row">
        <button class="btn tonal" data-poi="were">${icon('check', 's')}Уже были</button>
        <button class="btn tonal" data-poi="route">${icon('route', 's')}Маршрут</button>
      </div>
    </div>`;
  openSheet('poi', html);
  flyToPlace(o.lngLat, { zoom: 16, cover: 300 });
}
function onPoiAct(a) {
  const o = S.poi;
  if (!o) return;
  if (a === 'route') return openExt(`https://yandex.ru/maps/?rtext=~${o.lngLat.lat},${o.lngLat.lng}&rtt=auto`);
  startCreate(new maplibregl.LngLat(o.lngLat.lng, o.lngLat.lat), { title: o.name.slice(0, 60), emoji: o.emoji, kind: a === 'want' ? 'want' : 'were' });
}

/* поиск: наши места сразу, места на карте — Photon (OpenStreetMap), в округе Ташкента до Чимгана */
const SX = { q: '', geo: [], state: 'idle', timer: 0, ctl: null };
function openSearch() {
  let el = $('#search');
  if (!el) {
    el = document.createElement('div');
    el.id = 'search';
    el.className = 'search';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Поиск');
    el.innerHTML = `<div class="search-top">
        <button type="button" class="round-btn" data-sx="close" aria-label="Закрыть поиск">${icon('prev')}</button>
        <div class="search-field"><input id="search-input" type="search" placeholder="Кафе, адрес или наше место" autocomplete="off" enterkeyhint="search" aria-label="Что найти">
        <button type="button" class="search-clear" data-sx="clear" aria-label="Очистить" hidden>${icon('close', 's')}</button></div>
      </div>
      <div class="search-res" id="search-res"></div>`;
    $('#app').append(el);
    const input = $('#search-input');
    input.addEventListener('input', () => onSearchInput(input.value));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        input.blur();
      }
    });
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sx], [data-sx-place], [data-sx-geo]');
      if (!b) return;
      if (b.dataset.sx === 'close') return closeSearch();
      if (b.dataset.sx === 'retry') return onSearchInput(SX.q);
      if (b.dataset.sx === 'clear') {
        input.value = '';
        onSearchInput('');
        return input.focus();
      }
      if (b.dataset.sxPlace) {
        closeSearch();
        return openCard(b.dataset.sxPlace);
      }
      const g = SX.geo[+b.dataset.sxGeo];
      if (g) {
        closeSearch();
        openPoi(g);
      }
    });
  }
  const r = $('#search-btn').getBoundingClientRect();
  enter(el, () => (seen(r) ? [{ clipPath: clipTo(r, el, 18) }, { clipPath: FULL }] : FADE_IN), seen(r) ? GROW : 220);
  S.searchOpen = true;
  loadPlaceIndex();
  closeSheet();
  if (S.filterOpen) toggleFilterMenu(false);
  syncBack();
  renderSearch();
  if (seen(r) && !calm.matches) {
    enter($('#scrim'), FADE_IN, GROW);
    for (const x of [$('.search-top', el), $('#search-res')]) x.animate([{ opacity: 0 }, { opacity: 0, offset: 0.15 }, { opacity: 1, offset: 0.5 }, { opacity: 1 }], { duration: GROW });
  }
  setTimeout(() => $('#search-input').focus(), 60);
}
function closeSearch() {
  S.searchOpen = false;
  const el = $('#search');
  if (el && !el.hidden) {
    const r = $('#search-btn').getBoundingClientRect();
    if (!$('#scrim').hidden) leave($('#scrim'), FADE_OUT, SHRINK);
    leave(el, seen(r) ? [{ clipPath: FULL }, { clipPath: clipTo(r, el, 18) }] : FADE_OUT, seen(r) ? SHRINK : 180);
  }
  $('#search-input')?.blur();
  syncBack();
}
function onSearchInput(q) {
  SX.q = q;
  $('.search-clear').hidden = !q;
  clearTimeout(SX.timer);
  if (q.trim().length < 2) {
    SX.ctl?.abort();
    SX.geo = [];
    SX.state = 'idle';
    return renderSearch();
  }
  SX.ctl?.abort();
  SX.geo = localSearch(q);
  SX.state = 'loading';
  SX.slow = false;
  clearTimeout(SX.wait);
  SX.wait = setTimeout(() => {
    SX.slow = true;
    if (SX.q === q && SX.state === 'loading' && !SX.geo.length) renderSearch();
  }, 400);
  renderSearch();
  loadPlaceIndex().then(() => {
    if (SX.q !== q || SX.state === 'ok') return;
    SX.geo = localSearch(q);
    renderSearch();
  });
  SX.timer = setTimeout(() => searchOnline(q), 320);
}
// Свой список заведений Ташкента (scripts/places.mjs): ищет сразу и без чужого сервера.
let placeIndex = null;
let placeLoad = null;
function loadPlaceIndex() {
  placeLoad ||= fetch('data/places.json')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
    .then((rows) => { placeIndex = rows.map((r) => ({ r, words: ' ' + norm(r[0] + ' ' + r[1]), first: norm(r[0]) })); })
    .catch(() => { placeLoad = null; }); // в следующий раз попробуем снова
  return placeLoad;
}
const TR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 's', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'k', ғ: 'g', ҳ: 'h' };
// «Сафия», «Safia» и «Safiya» — одно и то же
const norm = (s) => s.toLowerCase().replace(/[а-яёўқғҳ]/g, (c) => TR[c] ?? c).replace(/['’‘ʻʼ`"«»]/g, '').replace(/iya/g, 'ia').replace(/x/g, 'h').replace(/q|c(?!h)/g, 'k').replace(/[^a-z0-9]+/g, ' ').trim();
const far = (a, c) => Math.hypot(a.lat - c.lat, (a.lng - c.lng) * 0.75);
const mapCenter = () => (S.map ? S.map.getCenter() : { lat: CENTER[1], lng: CENTER[0] });
function localSearch(q) {
  const parts = norm(q).split(' ').filter(Boolean);
  if (!placeIndex || !parts.length) return [];
  const c = mapCenter();
  const full = parts.join(' ');
  return placeIndex
    .filter((x) => parts.every((w) => x.words.includes(' ' + w)))
    .map((x) => ({ x, s: (x.first.startsWith(full) ? 0 : 1) + far({ lat: x.r[5], lng: x.r[6] }, c) }))
    .sort((a, b) => a.s - b.s)
    .slice(0, 8)
    .map(({ x: { r } }) => {
      const [label, emoji] = poiKind(r[2], r[3]);
      return { name: r[0], sub: [label, r[4]].filter(Boolean).join(' · '), emoji, lngLat: { lat: r[5], lng: r[6] } };
    });
}
// Адреса и места вне Ташкента — Photon. На слабой сети запрос часто срывается, поэтому три попытки.
async function searchOnline(q) {
  const ctl = (SX.ctl = new AbortController());
  const c = mapCenter();
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q.trim())}&lat=${c.lat}&lon=${c.lng}&limit=8&bbox=68.5,40.6,70.7,42.0`;
  for (let i = 0; i < 3; i++) {
    const one = new AbortController();
    const stop = () => one.abort();
    ctl.signal.addEventListener('abort', stop);
    const t = setTimeout(stop, 6000);
    try {
      const r = await fetch(url, { signal: one.signal });
      if (!r.ok) throw new Error('photon ' + r.status);
      const d = await r.json();
      if (ctl.signal.aborted) return;
      const found = (d.features || []).map((f) => {
        const pr = f.properties || {};
        const street = [pr.street, pr.housenumber].filter(Boolean).join(', ');
        const [label, emoji] = poiKind(pr.osm_value, pr.osm_key);
        const name = pr.name || street || pr.district || pr.city || 'Место';
        const [lng, lat] = f.geometry.coordinates;
        return { name, sub: [label, pr.name ? street : '', pr.district || pr.city].filter(Boolean).join(' · '), emoji, lngLat: { lng, lat } };
      });
      const mine = localSearch(q);
      SX.geo = [...mine, ...found.filter((g) => !mine.some((m) => far(m.lngLat, g.lngLat) < 0.002 && norm(m.name).split(' ')[0] === norm(g.name).split(' ')[0]))].slice(0, 12);
      SX.state = 'ok';
      return renderSearch();
    } catch {
      if (ctl.signal.aborted) return;
    } finally {
      clearTimeout(t);
      ctl.signal.removeEventListener('abort', stop);
    }
    await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    if (ctl.signal.aborted) return;
  }
  SX.state = 'error';
  renderSearch();
}
function renderSearch() {
  const q = SX.q.trim().toLowerCase();
  const res = $('#search-res');
  if (!res) return;
  let html = '';
  const own = q ? S.places.filter((p) => p.title.toLowerCase().includes(q)).slice(0, 6) : [];
  if (own.length) {
    html += '<div class="sx-title">Наши места</div>';
    html += own.map((p) => `<button type="button" class="sx-row" data-sx-place="${p.id}"><span class="sx-emo ${p.special ? 'special' : p.kind}">${esc(p.emoji)}</span><span class="sx-text"><b>${esc(p.title)}</b><small>${p.kind === 'were' ? 'Были' : 'Хотим'} · ${esc(kindLabel(p.emoji))}</small></span></button>`).join('');
  }
  const quiet = SX.state === 'loading' && !SX.geo.length && !SX.slow; // первые 0,4 с молчим: иначе «Ищу…» мигает
  if (q.length >= 2 && !quiet) {
    html += '<div class="sx-title">На карте</div>';
    if (SX.state === 'loading' && !SX.geo.length) html += '<p class="sx-note">Ищу…</p>';
    else if (SX.state === 'error' && !SX.geo.length) html += '';
    else if (!SX.geo.length) html += '<p class="sx-note">Ничего не нашлось</p>';
    else html += SX.geo.map((g, i) => `<button type="button" class="sx-row" data-sx-geo="${i}"><span class="sx-emo">${esc(g.emoji)}</span><span class="sx-text"><b>${esc(g.name)}</b>${g.sub ? `<small>${esc(g.sub)}</small>` : ''}</span></button>`).join('');
  }
  if (q.length >= 2 && SX.state === 'error') {
    html += `<p class="sx-note">${SX.geo.length ? 'Показал не всё: поиск адресов не ответил.' : 'Поиск по карте не ответил.'}</p><button type="button" class="btn tonal" data-sx="retry">Повторить</button>`;
  }
  if (!q) html = '<p class="sx-note">Найди кафе, адрес или одно из наших мест. Нажми на найденное — карта покажет, а добавить себе можно в один шаг.</p>';
  res.innerHTML = html;
}

/* ───────────── события ───────────── */

function bindUi() {
  setupSheetDrag();
  $('#chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-chip]');
    if (b) onChip(b.dataset.chip);
  });
  document.addEventListener('pointerdown', (e) => {
    if (S.filterOpen && !e.target.closest('#filter-menu, .filter-btn')) toggleFilterMenu(false);
  }, true);
  $$('.bar-item[data-view]').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  $('#add-btn').onclick = openAddMenu;
  $('#search-btn').onclick = openSearch;
  $('#sheet-close').onclick = closeSheet;
  $('#scrim').onclick = closeSheet;
  $('#move-cancel').onclick = () => endMove(false);
  $('#move-done').onclick = () => endMove(true);
  $('#map-retry').onclick = async () => {
    reload();
    await initMap();
    renderMarkers();
  };
  $('#list-items').addEventListener('click', (e) => {
    const act = e.target.closest('[data-empty]')?.dataset.empty;
    if (act === 'retry') {
      reload.fails = 0;
      reload();
      return renderList();
    }
    if (act === 'add') return openAddMenu();
    if (act === 'all') {
      S.filter = { kind: S.filter.kind, emoji: null, special: false };
      renderMarkers();
      renderChips();
      return renderList();
    }
    const row = e.target.closest('.row[data-id]');
    if (row) openCard(row.dataset.id);
  });
  $('#file-input').addEventListener('change', (e) => {
    addFiles(e.target.files);
    e.target.value = '';
  });

  const body = $('#sheet-body');
  const foot = $('#sheet-foot');
  $('#me-body').addEventListener('click', (e) => {
    const t = e.target;
    let b;
    if ((b = t.closest('[data-me]'))) return onMe(b.dataset.me);
    if ((b = t.closest('[data-theme-set]'))) {
      localStorage.setItem('nm.theme', b.dataset.themeSet);
      applyTheme();
      return openMe();
    }
    if ((b = t.closest('[data-mapv]'))) {
      localStorage.setItem('nm.map', b.dataset.mapv);
      const u = new URL(location.href);
      u.searchParams.delete('map');
      location.href = u.toString();
    }
  });
  setupSheetSwipe();
  setupCardGestures();
  const onSheetClick = (e) => {
    const t = e.target;
    let b;
    if ((b = t.closest('[data-ph], [data-grid], .thumbs img[data-path]'))) {
      const p = placeById($('#sheet').dataset.place);
      if (!p) return;
      if (b.dataset.grid) return openViewer(p, 0, true, b);
      const i = b.dataset.ph != null ? +b.dataset.ph : placePhotos(p).findIndex((x) => x.path === b.dataset.path);
      b.dataset.k0 = Math.max(0, i);
      return openViewer(p, Math.max(0, i), false, b);
    }
    if ((b = t.closest('[data-poi]'))) return onPoiAct(b.dataset.poi);
    if ((b = t.closest('[data-act]'))) return onCardAction(b.dataset.act, b);
    if ((b = t.closest('[data-heart]'))) return onHeart(Number(b.dataset.heart));
    if ((b = t.closest('[data-add]'))) return b.dataset.add === 'here' ? addHere() : openLinkForm();
    if ((b = t.closest('[data-me]'))) return onMe(b.dataset.me);
    if ((b = t.closest('[data-open]'))) return openCard(b.dataset.open);
    if ((b = t.closest('[data-mapv]'))) {
      localStorage.setItem('nm.map', b.dataset.mapv);
      const u = new URL(location.href);
      u.searchParams.delete('map');
      location.href = u.toString();
      return;
    }
    if (t.closest('#paste-btn')) {
      navigator.clipboard.readText().then((txt) => ($('#link-form [name=link]').value = txt)).catch(() => toast('Буфер недоступен, вставь вручную'));
      return;
    }
    if (!form) return;
    if ((b = t.closest('[data-kind]'))) {
      form.kind = b.dataset.kind;
      $$('[data-kind]').forEach((x) => {
        x.classList.toggle('on', x === b);
        x.setAttribute('aria-checked', x === b);
      });
      $('#first-visit').hidden = form.kind !== 'were';
      setDraftLook();
      return;
    }
    if ((b = t.closest('[data-emoji]'))) {
      form.emoji = b.dataset.emoji;
      $$('[data-emoji]').forEach((x) => {
        x.classList.toggle('on', x === b);
        x.setAttribute('aria-checked', x === b);
      });
      setDraftLook();
      return;
    }
    if (t.closest('#special-row')) {
      form.special = !form.special;
      $('#special-row .switch').classList.toggle('on', form.special);
      $('#special-row').setAttribute('aria-pressed', form.special);
      setDraftLook();
      return;
    }
    if (t.closest('#move-pin')) return startMove(form.place);
    if (t.closest('#ph-add')) return $('#file-input').click();
    if ((b = t.closest('[data-rm]'))) {
      const [ph] = form.photos.splice(Number(b.dataset.rm), 1);
      if (ph.photo) form.removed.push(ph.photo);
      if (ph.blob) URL.revokeObjectURL(ph.url);
      renderPhotos();
      return;
    }
    if ((b = t.closest('[data-fheart]'))) {
      const n = Number(b.dataset.fheart);
      form.hearts = form.hearts === n ? 0 : n;
      $$('[data-fheart]').forEach((x) => {
        const on = Number(x.dataset.fheart) <= form.hearts;
        x.classList.toggle('on', on);
        x.innerHTML = icon(on ? 'heart' : 'heart-o');
      });
      vibrate(10);
      return;
    }
    if (t.closest('#del-visit')) {
      const f = form;
      confirmDialog('Удалить визит?', 'Фото этого дня тоже удалятся. Вернуть можно из корзины 30 дней.').then(async (ok) => {
        if (!ok) return;
        await store.deleteVisit(f.visit.id);
        await reload();
        toast('Визит удалён');
        openCard(f.place.id);
      });
    }
  };
  body.addEventListener('click', onSheetClick);
  $('#sheet-head').addEventListener('click', onSheetClick);
  body.addEventListener('submit', (e) => {
    e.preventDefault();
    if (e.target.id === 'link-form') goLink();
    else saveForm();
  });
  foot.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.form === 'save') saveForm();
    else if (b.dataset.form === 'cancel') {
      const f = form;
      if (f?.type === 'visit' || (f?.type === 'place' && f.place)) openCard(f.place.id);
      else closeSheet();
    } else if (b.dataset.link === 'go') goLink();
    else if (b.dataset.link === 'cancel') closeSheet();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeTopLayer();
  });
}

boot();


/* ───────────── история и корзина (решение 19.12.2026: видят оба) ───────────── */

const ENT = { place: 'место', visit: 'визит', photo: 'фото', rating: 'сердечки' };
const FIELD = { title: 'название', emoji: 'вид', special: 'особый момент', kind: 'были/хотим', lat: 'место на карте', lng: 'место на карте', visited_on: 'дату', note: 'текст', album_url: 'ссылку на альбом', hearts: 'сердечки', position: 'порядок фото' };
const verb = (who, m, f) => (who === 'Шохида' ? f : m);
const vday = (h) => (h.entity === 'visit' && h.data && h.data.visited_on ? ' ' + new Date(h.data.visited_on + 'T12:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) : '');
function historyLine(h) {
  const who = h.who || 'Кто-то';
  let what = '';
  if (h.action === 'insert') what = h.entity === 'rating' ? `${verb(who, 'поставил', 'поставила')} ${h.data.hearts} ♥` : `${verb(who, 'добавил', 'добавила')} ${ENT[h.entity]}${vday(h)}`;
  else if (h.action === 'delete') what = h.entity === 'rating' ? `${verb(who, 'снял', 'сняла')} сердечки` : `${verb(who, 'удалил', 'удалила')} ${ENT[h.entity]}${vday(h)}`;
  else if (h.action === 'restore') what = `${verb(who, 'вернул', 'вернула')} ${ENT[h.entity]}`;
  else {
    const ch = [...new Set(Object.keys(h.data || {}).filter((k) => k !== 'updated_at' && JSON.stringify(h.data[k]) !== JSON.stringify((h.old || {})[k])).map((k) => FIELD[k]).filter(Boolean))];
    what = h.entity === 'rating' ? `${verb(who, 'поставил', 'поставила')} ${h.data.hearts} ♥` : `${verb(who, 'изменил', 'изменила')} ${ENT[h.entity]}${vday(h)}${ch.length ? ': ' + ch.join(', ') : ''}`;
  }
  const at = new Date(h.at);
  const when = at.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `<div class="hist-row"><span class="avatar mini ${who === 'Шохида' ? 'h' : 's'}">${face(who)}</span>
    <span class="hist-main"><b>${esc(who)}</b> ${esc(what)}<span class="hist-at">${esc(placeName(h))}${esc(when)}</span></span></div>`;
}
const histTitles = new Map();
function placeName(h) {
  const p = S.places.find((x) => x.id === h.place_id);
  const t = p ? p.title : histTitles.get(h.place_id) || '';
  return t ? t + ' · ' : '';
}
async function openHistory() {
  openSheet('me', `<h2 class="sheet-title" id="sheet-title">История изменений</h2><p class="note">Последние 100 изменений по всем местам</p><div id="hist-list"></div>`);
  const stop = later($('#hist-list'), '<p class="note">Загружаю…</p>');
  try {
    const rows = await store.listHistory();
    for (const r of rows) if (r.entity === 'place' && (r.data || r.old)?.title) histTitles.set(r.place_id, (r.data || r.old).title);
    $('#hist-list').innerHTML = rows.length ? `<div class="hist">${rows.map(historyLine).join('')}</div>` : '<p class="note">Пока изменений нет</p>';
  } catch {
    if ($('#hist-list')) $('#hist-list').innerHTML = `<p class="note">${humanErr()}</p>`;
  }
  stop();
}
async function openTrash() {
  openSheet('me', `<h2 class="sheet-title" id="sheet-title">Корзина</h2><p class="note">Удалённое хранится 30 дней</p><div id="trash-list"></div>`);
  const stop = later($('#trash-list'), '<p class="note">Загружаю…</p>');
  const draw = async () => {
    const rows = await store.listTrash();
    $('#trash-list').innerHTML = rows.length
      ? `<div class="hist">${rows.map((r) => {
          const what = r.entity === 'place' ? `Место «${r.title || ''}»` : r.entity === 'visit' ? `Визит ${r.data && r.data.visited_on ? fmtDate(r.data.visited_on, true) : ''} · ${r.title || ''}` : `Фото · ${r.title || ''}`;
          const when = new Date(r.at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
          return `<div class="hist-row trash-row"><span class="hist-main"><b>${esc(what)}</b><span class="hist-at">${esc(verb(r.who, 'удалил', 'удалила'))} ${esc(r.who || '')} · ${esc(when)}</span></span>
            <button class="btn tonal trash-back" data-restore="${r.id}">${icon('restore', 's')}Вернуть</button></div>`;
        }).join('')}</div>`
      : '<p class="note">Корзина пуста</p>';
  };
  try { await draw(); } catch { if ($('#trash-list')) $('#trash-list').innerHTML = `<p class="note">${humanErr()}</p>`; return; } finally { stop(); }
  if (!$('#trash-list')) return;
  $('#trash-list').onclick = async (e) => {
    const b = e.target.closest('[data-restore]');
    if (!b) return;
    b.disabled = true;
    try {
      await store.restore(Number(b.dataset.restore));
      await reload();
      toast('Вернул');
      await draw();
    } catch (err) {
      b.disabled = false;
      toast(humanErr());
    }
  };
}


/* ───────────── новая версия: кнопка «Обновить» ─────────────
   Раз в 5 минут и при возврате на вкладку сверяем version.json; вышла новая — показываем полоску. */
async function checkUpdate() {
  if (APP_V === 'dev' || !$('#update-bar').hidden) return;
  try {
    const r = await fetch('version.json', { cache: 'no-store' });
    const { v } = await r.json();
    if (v && v !== APP_V) $('#update-bar').hidden = false;
  } catch {}
}
$('#update-btn').onclick = () => location.reload();
$('#pick-btn').onclick = () => pickPlace();
setInterval(checkUpdate, 5 * 60 * 1000);
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && checkUpdate());
setTimeout(checkUpdate, 15000);


/* ───────────── «Куда пойдём?»: случайное место из «Хотим» ───────────── */
function pickPlace(notId = null) {
  const wants = S.places.filter((p) => p.kind === 'want');
  if (!wants.length) return toast('Сначала добавьте места в «Хотим»');
  const pool = wants.length > 1 ? wants.filter((p) => p.id !== notId) : wants;
  const p = pool[Math.floor(Math.random() * pool.length)];
  const f = S.filter;
  if (f.kind === 'were' || f.emoji || f.special) {
    f.kind = 'all';
    f.emoji = null;
    f.special = false;
    renderChips();
    renderMarkers();
  }
  vibrate(15);
  openCard(p.id, { pick: true });
}

/* ───────────── «В этот день»: раз в день — визит ровно месяц(ы) или год(ы) назад ───────────── */
function memoryOfDay() {
  const now = new Date();
  const day = today();
  if (localStorage.getItem('nm.otd') === day) return;
  const d = now.getDate();
  const m = now.getMonth();
  const y = now.getFullYear();
  let best = null;
  for (const p of S.places) {
    for (const v of p.visits || []) {
      if (!v.visited_on) continue;
      const [vy, vm, vd] = v.visited_on.split('-').map(Number);
      if (vd !== d) continue;
      const months = (y - vy) * 12 + (m - (vm - 1));
      if (months < 1) continue;
      if (!best || months < best.months || (months === best.months && v.photos?.length > best.v.photos?.length)) best = { p, v, months };
    }
  }
  if (!best) return;
  localStorage.setItem('nm.otd', day);
  const { p, v, months } = best;
  const ago = months % 12 === 0 ? (months === 12 ? 'Год назад' : `${plural(months / 12, 'год', 'года', 'лет')} назад`) : `${plural(months, 'месяц', 'месяца', 'месяцев')} назад`;
  const ph = (v.photos || [])[0];
  const html = `<div class="otd">
      <div class="otd-kicker">${icon('history', 's')}В этот день · ${esc(ago)}</div>
      ${ph ? '<img class="otd-img" id="otd-img" alt="">' : `<div class="otd-emoji">${esc(p.emoji)}</div>`}
      <h2 class="sheet-title" id="sheet-title">${esc(p.title)}</h2>
      <p class="note">${esc(fmtDate(v.visited_on))}${v.note ? ' · ' + esc(v.note) : ''}</p>
      <button class="btn filled wide" data-open="${p.id}" style="margin-top:16px">Открыть место</button>
    </div>`;
  openSheet('otd', html);
  if (ph) store.getPhotoUrl(ph.path).then((u) => { const img = $('#otd-img'); if (img) showImg(img, u); }).catch(() => {});
}
