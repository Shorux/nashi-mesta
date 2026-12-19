// Сжатие фото в браузере: длинная сторона до 1600 px, JPEG ~0.8, не больше ~350 КБ.
// Поворот по EXIF: createImageBitmap(..., {imageOrientation:'from-image'}) и <img>
// в Chrome 81+ и Safari 13.4+ уже учитывают ориентацию, канвас получает «правильные» пиксели.

const MAX_SIDE = 1600;
const MAX_BYTES = 350 * 1024;

async function decode(file) {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* Safari без опций или HEIC — пробуем через <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function toBlob(canvas, q) {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', q));
}

export async function compressImage(file) {
  const src = await decode(file);
  const w0 = src.width;
  const h0 = src.height;
  let scale = Math.min(1, MAX_SIDE / Math.max(w0, h0));
  let blob = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const w = Math.round(w0 * scale);
    const h = Math.round(h0 * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(src, 0, 0, w, h);
    for (const q of [0.8, 0.72, 0.64]) {
      blob = await toBlob(canvas, q);
      if (blob && blob.size <= MAX_BYTES) return blob;
    }
    scale *= 0.82;
  }
  if (src.close) src.close();
  return blob;
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

// Картинки-заглушки для демо: мягкий градиент, крупный эмодзи.
export function placeholderPhoto(seed, emoji) {
  const pal = [
    ['#f6d5b8', '#c98b5e'],
    ['#d9e8c4', '#7fae6a'],
    ['#cfe3f4', '#6fa3cf'],
    ['#f3d1dc', '#c77a95'],
    ['#e6dcf5', '#8b72c2'],
    ['#fbe5b0', '#d39a2c'],
  ];
  const [a, b] = pal[seed % pal.length];
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 600;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 800, 600);
  grad.addColorStop(0, a);
  grad.addColorStop(1, b);
  g.fillStyle = grad;
  g.fillRect(0, 0, 800, 600);
  g.globalAlpha = 0.18;
  g.fillStyle = '#fff';
  for (let i = 0; i < 5; i++) {
    const x = ((seed * 97 + i * 173) % 800);
    const y = ((seed * 61 + i * 131) % 600);
    g.beginPath();
    g.arc(x, y, 60 + ((seed + i) % 4) * 30, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  g.font = '160px "Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(emoji, 400, 310);
  return c.toDataURL('image/jpeg', 0.78);
}
