// Ставит номер версии всем файлам сайта, чтобы браузер не смешивал старые и новые,
// и пишет version.json — по нему открытый сайт узнаёт, что вышла новая версия.
// Запускать перед каждой выкладкой: node scripts/stamp.mjs (или scripts/deploy.sh "что сделано").
import fs from 'fs';
const root = new URL('..', import.meta.url).pathname;
const V = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const edit = (f, fn) => {
  const p = root + f;
  const s = fs.readFileSync(p, 'utf8');
  const t = fn(s);
  if (t !== s) fs.writeFileSync(p, t);
};
const ver = (s) => s.replace(/((?:styles|tokens)\.css|js\/[\w-]+\.js)(\?v=\w+)?(?=['"])/g, `$1?v=${V}`);
edit('index.html', ver);
for (const f of fs.readdirSync(root + 'js')) {
  if (f.endsWith('.js')) edit('js/' + f, (s) => s.replace(/(from\s+'\.\/[\w-]+\.js)(\?v=\w+)?'/g, `$1?v=${V}'`));
}
edit('js/app.js', (s) => s.replace(/const APP_V = '[^']*';/, `const APP_V = '${V}';`));
edit('sw.js', (s) => ver(s).replace(/const CACHE = '[^']*';/, `const CACHE = 'nm-shell-${V}';`));
fs.writeFileSync(root + 'version.json', JSON.stringify({ v: V }) + '\n');
console.log('версия', V);
