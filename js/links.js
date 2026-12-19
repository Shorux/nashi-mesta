// Координаты из ссылки Google Карт, Яндекс Карт или из текста «41.31, 69.28».
// Возвращает { lat, lng } или { error: 'текст для человека' }.

const NUM = '(-?\\d{1,3}(?:\\.\\d+)?)';
const SHORT = /(goo\.gl|maps\.app\.goo\.gl|g\.co\/kgs|yandex\.[a-z]+\/maps\/-\/|ya\.cc|2gis\.[a-z]+\/[a-z]+\/[A-Za-z0-9]{6,}$)/i;

function ok(lat, lng) {
  lat = Number(lat);
  lng = Number(lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

function decode(s) {
  let out = s;
  for (let i = 0; i < 3; i++) {
    try {
      const d = decodeURIComponent(out);
      if (d === out) break;
      out = d;
    } catch {
      break;
    }
  }
  return out.replace(/\+/g, ' ');
}

export function parseLocation(input) {
  const raw = String(input || '').trim();
  if (!raw) return { error: 'Вставь ссылку или координаты' };
  const text = decode(raw);
  const isYandex = /yandex\.|ya\.ru/i.test(text);
  const isUrl = /^https?:\/\/|^[a-z0-9.-]+\.[a-z]{2,}\//i.test(text) || /https?:\/\//i.test(text);
  let m;

  if (isYandex) {
    // Яндекс пишет долготу первой: pt=lng,lat, whatshere[point]=lng,lat, ll=lng,lat
    for (const key of ['pt', 'whatshere\\[point\\]', 'll']) {
      m = text.match(new RegExp('[?&]' + key + '=' + NUM + '\\s*,\\s*' + NUM));
      if (m) {
        const r = ok(m[2], m[1]);
        if (r) return r;
      }
    }
  } else {
    // Google: точка места !3d!4d точнее, чем центр экрана @lat,lng
    m = text.match(new RegExp('!3d' + NUM + '!4d' + NUM));
    if (m && ok(m[1], m[2])) return ok(m[1], m[2]);
    for (const key of ['q', 'query', 'destination', 'daddr', 'll', 'center', 'sll']) {
      m = text.match(new RegExp('[?&]' + key + '=(?:loc:)?' + NUM + '\\s*,\\s*' + NUM));
      if (m && ok(m[1], m[2])) return ok(m[1], m[2]);
    }
    m = text.match(new RegExp('@' + NUM + ',' + NUM));
    if (m && ok(m[1], m[2])) return ok(m[1], m[2]);
    m = text.match(new RegExp('/place/' + NUM + ',\\s*' + NUM));
    if (m && ok(m[1], m[2])) return ok(m[1], m[2]);
  }

  if (SHORT.test(text)) {
    return { error: 'Короткую ссылку не раскрыть. Открой её в браузере и скопируй полную' };
  }

  // Просто координаты в тексте: «41.311, 69.279» или «41.311 69.279»
  m = text.match(/(-?\d{1,3}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)/);
  if (m) {
    let a = Number(m[1]);
    let b = Number(m[2]);
    if (Math.abs(a) > 90 && Math.abs(b) <= 90) [a, b] = [b, a];
    const r = ok(a, b);
    if (r) return r;
  }

  if (isUrl) return { error: 'В ссылке нет координат. Открой место в картах и скопируй ссылку ещё раз' };
  return { error: 'Координат не видно. Нужна ссылка из карт или «41.31, 69.28»' };
}
