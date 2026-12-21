// Собирает data/places.json — заведения Ташкента из OpenStreetMap для поиска без чужого сервера.
// Обновлять раз в пару месяцев: node scripts/places.mjs, потом scripts/deploy.sh
import fs from 'fs';
const root = new URL('..', import.meta.url).pathname;
const B = '(41.15,69.10,41.45,69.50)';
const KEYS = ['amenity', 'shop', 'leisure', 'tourism'];
// у leisure и tourism берём только нужное: общий запрос сервер часто не успевает
const ONLY = { leisure: '~"^(park|garden|sports_centre|fitness_centre|stadium|water_park|amusement_arcade|bowling_alley|ice_rink)$"', tourism: '~"^(hotel|hostel|museum|gallery|attraction|theme_park|zoo|viewpoint)$"' };
const query = (k) => `[out:json][timeout:40];nwr${B}[${k}${ONLY[k] || ''}][name];out center tags;`;
const SKIP = new Set(['parking', 'parking_space', 'bench', 'waste_basket', 'toilets', 'atm', 'pitch', 'vending_machine', 'grave_yard', 'kindergarten', 'taxi', 'recycling', 'drinking_water', 'shelter', 'payment_terminal']);
const parts = [];
const missing = [];
for (const k of KEYS) {
  // удачные части лежат в .tools/osm-*.json: при сбое второй запуск докачает только недостающее
  const cache = root + `.tools/osm-${k}.json`;
  if (fs.existsSync(cache) && Date.now() - fs.statSync(cache).mtimeMs < 864e5) { parts.push(...JSON.parse(fs.readFileSync(cache))); continue; }
  let got;
  for (let i = 0; i < 4 && !got; i++) {
    try {
      const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', headers: { 'User-Agent': 'places-index/1.0', 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(query(k)), signal: AbortSignal.timeout(50000) });
      if (!r.ok) throw new Error('ответ ' + r.status);
      const d = await r.json();
      if (d.remark || !d.elements?.length) throw new Error('неполный ответ ' + (d.remark || ''));
      got = d.elements;
    } catch (e) {
      console.log(k, e.message);
      await new Promise((r) => setTimeout(r, 5000 * 2 ** i));
    }
  }
  if (!got) { console.log('НЕ СКАЧАЛОСЬ:', k, '— запусти ещё раз позже'); missing.push(k); continue; }
  console.log(k, got.length);
  fs.writeFileSync(cache, JSON.stringify(got));
  parts.push(...got);
}
const els = parts;
const seen = new Set();
const out = [];
for (const e of els) {
  const t = e.tags;
  const key = KEYS.find((k) => t[k]);
  const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon;
  if (!lat || SKIP.has(t[key])) continue;
  const name = t['name:ru'] || t.name;
  const alt = [...new Set([t.name, t['name:uz'], t['name:en'], t.brand, t.alt_name])].filter((x) => x && x !== name).join(' ');
  const id = name + lat.toFixed(3) + lng.toFixed(3);
  if (seen.has(id)) continue;
  seen.add(id);
  // имя, прочие имена, вид, ключ, улица, широта, долгота
  out.push([name, alt, t[key], key, [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(', '), +lat.toFixed(5), +lng.toFixed(5)]);
}
// неполный список не должен затереть полный
if (missing.length && (fs.existsSync(root + 'data/places.json') || missing.includes('amenity') || missing.includes('shop'))) { console.log('старый файл не тронут'); process.exit(1); }
fs.mkdirSync(root + 'data', { recursive: true });
fs.writeFileSync(root + 'data/places.json', JSON.stringify(out));
console.log('мест:', out.length, 'КБ:', Math.round(fs.statSync(root + 'data/places.json').size / 1024));
