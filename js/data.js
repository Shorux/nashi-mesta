// Слой данных. Один интерфейс, две реализации:
//   demo     — в памяти + localStorage, фото как dataURL (включается ?demo=1 или пустым config.js)
//   supabase — supabase-js v2 по схеме schema.sql
//
// Интерфейс:
//   signIn(password), signOut()
//   listPlaces() → [place]
//   savePlace(place) → place            (создать или изменить: kind, title, emoji, special, lat, lng)
//   deletePlace(id)
//   addVisit(placeId, visit) → visit    (visited_on, note, album_url, created_by)
//   updateVisit(visit) → visit
//   deleteVisit(visitId)
//   setRating(placeId, who, hearts)     (hearts 1..5, 0 — убрать)
//   uploadPhoto(visitId, blob, position) → photo {id, path, position}
//   getPhotoUrl(path) → url
//   removePhoto(photo)
//
// place = { id, kind:'were'|'want', title, emoji, special, lat, lng, created_by, created_at, updated_at,
//           visits:[{ id, place_id, visited_on, note, album_url, created_by, created_at,
//                     photos:[{ id, visit_id, path, position }] }],
//           ratings:{ 'Шохрух': 1..5, 'Шохида': 1..5 } }

import config from './config.js?v=20261223113240';
import { blobToDataUrl, placeholderPhoto } from './image.js?v=20261223113240';

const uuid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36));
const nowIso = () => new Date().toISOString();

function sortPlace(p) {
  p.visits = (p.visits || []).sort((a, b) => (b.visited_on || '').localeCompare(a.visited_on || '') || (b.created_at || '').localeCompare(a.created_at || ''));
  for (const v of p.visits) v.photos = (v.photos || []).sort((a, b) => a.position - b.position);
  p.ratings = p.ratings || {};
  return p;
}

/* ───────────── demo ───────────── */

const DEMO_KEY = 'nm.demo.v1';

function seedPlaces() {
  const S = 'Шохрух';
  const H = 'Шохида';
  let n = 0;
  const ph = (emoji, count) => Array.from({ length: count }, (_, i) => ({ id: uuid(), path: `seed:${n++}:${emoji}`, position: i }));
  const visit = (date, note, by, emoji, count, album = '') => ({
    id: uuid(), visited_on: date, note, album_url: album, created_by: by, created_at: date + 'T18:00:00Z', photos: ph(emoji, count),
  });
  const place = (o) => ({ id: uuid(), created_at: '2025-01-01T10:00:00Z', updated_at: nowIso(), special: false, visits: [], ratings: {}, ...o });
  const list = [
    place({
      kind: 'were', title: 'Первое свидание', emoji: '☕', special: true, lat: 41.3168, lng: 69.2772, created_by: S,
      ratings: { [S]: 5, [H]: 5 },
      visits: [
        visit('2026-03-08', 'Вернулись сюда ровно через год. Тот же столик у окна.', H, '☕', 3, 'https://photos.app.goo.gl/demo'),
        visit('2025-03-08', 'Первое свидание. Я опоздал на десять минут, а ты сделала вид, что не заметила.', S, '☕', 6),
      ],
    }),
    place({
      kind: 'were', title: 'Наше кафе', emoji: '🍽', lat: 41.3046, lng: 69.2702, created_by: H,
      ratings: { [S]: 4, [H]: 5 },
      visits: [
        visit('2026-12-06', 'Суп дня и тот самый чизкейк.', S, '🍽', 3),
        visit('2026-10-14', 'Сидели до закрытия.', H, '🍽', 4),
        visit('2026-07-21', 'Летняя веранда, жара и лимонад.', H, '🍽', 3),
      ],
    }),
    place({
      kind: 'were', title: 'Каток', emoji: '🎡', lat: 41.2985, lng: 69.2872, created_by: S,
      ratings: { [S]: 4, [H]: 3 },
      visits: [visit('2026-12-13', 'Упали всего два раза. Каждый — вместе.', H, '⛸', 3)],
    }),
    place({
      kind: 'were', title: 'Прогулка у озера', emoji: '🌳', lat: 41.3098, lng: 69.2908, created_by: H,
      ratings: { [S]: 5, [H]: 4 },
      visits: [
        visit('2026-09-27', 'Кормили уток, считали лодки.', S, '🌳', 4),
        visit('2026-05-02', 'Первый тёплый вечер в году.', H, '🌸', 3),
      ],
    }),
    place({
      kind: 'were', title: 'Кино по пятницам', emoji: '🎬', lat: 41.3262, lng: 69.2866, created_by: S,
      ratings: { [S]: 3, [H]: 4 },
      visits: [visit('2026-11-28', 'Фильм так себе, попкорн отличный.', S, '🍿', 3)],
    }),
    place({
      kind: 'want', title: 'Ужин на крыше', emoji: '🍽', lat: 41.3282, lng: 69.2694, created_by: H,
    }),
    place({
      kind: 'want', title: 'Колесо обозрения', emoji: '🎡', lat: 41.2992, lng: 69.2712, created_by: S,
    }),
    place({
      kind: 'want', title: 'Горы зимой', emoji: '⛰', lat: 41.5486, lng: 70.0154, created_by: H,
    }),
  ];
  for (const p of list) for (const v of p.visits) v.place_id = p.id;
  return list;
}

class DemoStore {
  constructor() {
    this.mode = 'demo';
    this.photoCache = new Map();
    try {
      this.places = JSON.parse(localStorage.getItem(DEMO_KEY) || 'null');
    } catch {
      this.places = null;
    }
    if (!Array.isArray(this.places)) {
      this.places = seedPlaces();
      this.persist();
    }
  }
  persist() {
    try {
      localStorage.setItem(DEMO_KEY, JSON.stringify(this.places));
    } catch {
      /* место кончилось — живём в памяти */
    }
  }
  async signIn() {
    return true;
  }
  async signOut() {}
  async listPlaces() {
    return structuredClone(this.places).map(sortPlace);
  }
  findVisit(visitId) {
    for (const p of this.places) for (const v of p.visits) if (v.id === visitId) return { p, v };
    return {};
  }
  async savePlace(place) {
    const fields = ['kind', 'title', 'emoji', 'special', 'lat', 'lng'];
    let p = this.places.find((x) => x.id === place.id);
    if (!p) {
      p = { id: uuid(), created_at: nowIso(), created_by: place.created_by, visits: [], ratings: {} };
      this.places.push(p);
    }
    for (const f of fields) if (f in place) p[f] = place[f];
    p.updated_at = nowIso();
    this.persist();
    return sortPlace(structuredClone(p));
  }
  async deletePlace(id) {
    const p = this.places.find((x) => x.id === id);
    if (p) for (const v of p.visits) for (const ph of v.photos) this.dropLocal(ph.path);
    this.places = this.places.filter((x) => x.id !== id);
    this.persist();
  }
  async addVisit(placeId, visit) {
    const p = this.places.find((x) => x.id === placeId);
    const v = {
      id: uuid(), place_id: placeId, visited_on: visit.visited_on, note: visit.note || '', album_url: visit.album_url || '',
      created_by: visit.created_by, created_at: nowIso(), photos: [],
    };
    p.visits.push(v);
    p.updated_at = nowIso();
    this.persist();
    return structuredClone(v);
  }
  async updateVisit(visit) {
    const { v } = this.findVisit(visit.id);
    if (!v) return null;
    for (const f of ['visited_on', 'note', 'album_url']) if (f in visit) v[f] = visit[f];
    this.persist();
    return structuredClone(v);
  }
  async deleteVisit(visitId) {
    for (const p of this.places) {
      const v = p.visits.find((x) => x.id === visitId);
      if (v) for (const ph of v.photos) this.dropLocal(ph.path);
      p.visits = p.visits.filter((x) => x.id !== visitId);
    }
    this.persist();
  }
  async setRating(placeId, who, hearts) {
    const p = this.places.find((x) => x.id === placeId);
    if (!p) return;
    if (hearts) p.ratings[who] = hearts;
    else delete p.ratings[who];
    this.persist();
  }
  async uploadPhoto(visitId, blob, position) {
    const { v } = this.findVisit(visitId);
    const id = uuid();
    const path = 'local:' + id;
    const url = await blobToDataUrl(blob);
    this.photoCache.set(path, url);
    try {
      localStorage.setItem('nm.photo.' + id, url);
    } catch {
      /* только в памяти до перезагрузки */
    }
    const photo = { id, visit_id: visitId, path, position };
    v.photos.push(photo);
    this.persist();
    return photo;
  }
  dropLocal(path) {
    if (path.startsWith('local:')) localStorage.removeItem('nm.photo.' + path.slice(6));
    this.photoCache.delete(path);
  }
  async getPhotoUrl(path) {
    if (this.photoCache.has(path)) return this.photoCache.get(path);
    let url = '';
    if (path.startsWith('seed:')) {
      const [, n, emoji] = path.split(':');
      url = placeholderPhoto(Number(n), emoji);
    } else if (path.startsWith('local:')) {
      url = localStorage.getItem('nm.photo.' + path.slice(6)) || '';
    }
    this.photoCache.set(path, url);
    return url;
  }
  async listHistory() {
    return [];
  }
  async listTrash() {
    return [];
  }
  async restore() {}
  async removePhoto(photo) {
    for (const p of this.places) for (const v of p.visits) v.photos = v.photos.filter((x) => x.id !== photo.id);
    this.dropLocal(photo.path);
    this.persist();
  }
}

/* ───────────── supabase ───────────── */

// Библиотека входа лежит рядом с сайтом (vendor/): с чужого сервера она на слабой сети грузилась цепочкой запросов.
let libP = null;
function supabaseLib() {
  if (window.supabase) return Promise.resolve(window.supabase);
  return (libP ||= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = 'vendor/supabase-2.121.0.js';
    s.onload = () => ok(window.supabase);
    s.onerror = () => { libP = null; s.remove(); no(new Error('Нет связи, попробуй ещё раз')); };
    document.head.append(s);
  }));
}

class SupabaseStore {
  constructor(cfg) {
    this.mode = 'supabase';
    this.cfg = cfg;
    this.urlCache = new Map();
  }
  async client() {
    if (!this.sb) {
      const { createClient } = await supabaseLib();
      this.sb = createClient(this.cfg.supabaseUrl, this.cfg.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true },
        global: {
          fetch: (url, opts = {}) => {
            const who = localStorage.getItem('nm.who');
            const h = new Headers(opts.headers || {});
            h.set('x-who', who === 'Шохида' ? 'shohida' : who === 'Шохрух' ? 'shohruh' : '');
            return fetch(url, { ...opts, headers: h });
          },
        },
      });
    }
    return this.sb;
  }
  async isSignedIn() {
    const sb = await this.client();
    const { data } = await sb.auth.getSession();
    return !!data.session;
  }
  async signIn(password) {
    const sb = await this.client();
    const { error } = await sb.auth.signInWithPassword({ email: this.cfg.sharedEmail, password });
    if (error) throw new Error('Пароль не подошёл');
    return true;
  }
  async signOut() {
    const sb = await this.client();
    await sb.auth.signOut();
  }
  check({ data, error }) {
    if (error) throw new Error(error.message);
    return data;
  }
  async listPlaces() {
    const sb = await this.client();
    const rows = this.check(await sb.from('places').select('*, visits(*, photos(*)), ratings(*)'));
    return rows.map((r) => {
      const ratings = {};
      for (const x of r.ratings || []) ratings[x.who] = x.hearts;
      return sortPlace({ ...r, ratings });
    });
  }
  async savePlace(place) {
    const sb = await this.client();
    const row = {};
    for (const f of ['kind', 'title', 'emoji', 'special', 'lat', 'lng']) if (f in place) row[f] = place[f];
    row.updated_at = nowIso();
    let data;
    if (place.id) data = this.check(await sb.from('places').update(row).eq('id', place.id).select().single());
    else data = this.check(await sb.from('places').insert({ ...row, created_by: place.created_by }).select().single());
    return sortPlace({ ...data, visits: [], ratings: {} });
  }
  async deletePlace(id) {
    const sb = await this.client();
    // файлы фото не удаляем: место можно вернуть из корзины 30 дней
    this.check(await sb.from('places').delete().eq('id', id));
  }
  async addVisit(placeId, visit) {
    const sb = await this.client();
    const row = { place_id: placeId, visited_on: visit.visited_on, note: visit.note || '', album_url: visit.album_url || '', created_by: visit.created_by };
    const data = this.check(await sb.from('visits').insert(row).select().single());
    await sb.from('places').update({ updated_at: nowIso() }).eq('id', placeId);
    return { ...data, photos: [] };
  }
  async updateVisit(visit) {
    const sb = await this.client();
    const row = {};
    for (const f of ['visited_on', 'note', 'album_url']) if (f in visit) row[f] = visit[f];
    return this.check(await sb.from('visits').update(row).eq('id', visit.id).select().single());
  }
  async deleteVisit(visitId) {
    const sb = await this.client();
    this.check(await sb.from('visits').delete().eq('id', visitId));
  }
  async setRating(placeId, who, hearts) {
    const sb = await this.client();
    if (hearts) this.check(await sb.from('ratings').upsert({ place_id: placeId, who, hearts }));
    else this.check(await sb.from('ratings').delete().eq('place_id', placeId).eq('who', who));
  }
  async uploadPhoto(visitId, blob, position) {
    const sb = await this.client();
    const path = `${visitId}/${uuid()}.jpg`;
    this.check(await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', upsert: false }));
    return this.check(await sb.from('photos').insert({ visit_id: visitId, path, position }).select().single());
  }
  async getPhotoUrl(path) {
    const hit = this.urlCache.get(path);
    if (hit && hit.until > Date.now()) return hit.url;
    const sb = await this.client();
    const data = this.check(await sb.storage.from('photos').createSignedUrl(path, 3600));
    this.urlCache.set(path, { url: data.signedUrl, until: Date.now() + 50 * 60 * 1000 });
    return data.signedUrl;
  }
  async removePhoto(photo) {
    const sb = await this.client();
    this.check(await sb.from('photos').delete().eq('id', photo.id));
  }
  async listHistory() {
    const sb = await this.client();
    return this.check(await sb.from('history').select('id, at, who, action, entity, place_id, data, old').order('at', { ascending: false }).limit(100));
  }
  async listTrash() {
    const sb = await this.client();
    return this.check(await sb.rpc('nm_trash'));
  }
  async restore(id) {
    const sb = await this.client();
    this.check(await sb.rpc('nm_restore', { hid: id }));
  }
}

export function createStore() {
  const params = new URLSearchParams(location.search);
  const ready = config.supabaseUrl && config.supabaseAnonKey && config.sharedEmail;
  if (params.get('demo') === '1' || !ready) return new DemoStore();
  return new SupabaseStore(config);
}

export function resetDemo() {
  localStorage.removeItem(DEMO_KEY);
  for (const k of Object.keys(localStorage)) if (k.startsWith('nm.photo.')) localStorage.removeItem(k);
}
