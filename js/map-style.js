// Стиль карты: берём OpenFreeMap Liberty, убираем все подписи и значки (слои symbol),
// и перекрашиваем под два вида: A «чистая, как Яндекс» и B «объёмная, как Blink».

const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

const PALETTES = {
  a: {
    bg: '#f3f1ec',
    park: '#cfe8b4',
    green: '#d9ecc4',
    water: '#a9d3f0',
    sand: '#efe8d6',
    special: '#ebe7df', // школы, больницы, кладбища — почти фон
    pitch: '#d6eac2',
    caseMinor: '#dedad2',
    caseMajor: '#d6d0c4',
    roadMinor: '#ffffff',
    roadMid: '#ffffff',
    roadMajor: '#fffbef',
    roadMotor: '#fdf1cf',
    rail: '#d3cec5',
    building: '#eae6de',
    buildingLine: '#e0dbd1',
  },
  b: {
    bg: '#f4eee4',
    park: '#c3e2a2',
    green: '#d3e9b9',
    water: '#86c4ef',
    sand: '#f0e5cc',
    special: '#ece5d8',
    pitch: '#cfe6b6',
    caseMinor: '#e2d9c9',
    caseMajor: '#d9ccb4',
    roadMinor: '#ffffff',
    roadMid: '#fffdf8',
    roadMajor: '#fff6e0',
    roadMotor: '#ffecbf',
    rail: '#d2c9ba',
    building: '#e6ddcd',
    buildingLine: '#dbd0bd',
    extrusion: '#ebe3d5',
  },
};

// тёмная тема: те же роли, земля темнее дорог, вода и парки — приглушённые
PALETTES['a-dark'] = {
  bg: '#1a1816', park: '#22301f', green: '#1f2a1c', water: '#1c3446', sand: '#2a261d', special: '#201d1a', pitch: '#24331f',
  caseMinor: '#151311', caseMajor: '#141210', roadMinor: '#322e2a', roadMid: '#3b3631', roadMajor: '#4a4238', roadMotor: '#5b4c38',
  rail: '#38332e', building: '#24211e', buildingLine: '#2d2925', path: '#2b2724', runway: '#38332e',
};
PALETTES['b-dark'] = { ...PALETTES['a-dark'], extrusion: '#2e2a26' };
const TEXT = {
  light: { metro: '#2a62c9', halo: 'rgba(255,255,255,0.95)' },
  dark: { name: '#c9beb4', water: '#86b2d4', metro: '#8ab6ff', halo: 'rgba(20,17,15,0.92)' },
};

const MAJOR = /(motorway|trunk_primary|secondary_tertiary|link)/;

function setPaint(layer, key, value) {
  layer.paint = layer.paint || {};
  layer.paint[key] = value;
}

// Стиль нужен раньше всего остального: на слабой сети пробуем трижды, удачный помним до закрытия.
let styleP = null;
async function loadStyle() {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(STYLE_URL, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error('style ' + res.status);
      return await res.json();
    } catch (e) {
      if (i === 2) { styleP = null; throw e; }
      await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
}

export async function buildStyle(variant = 'a', groups = {}, dark = false) {
  const p = PALETTES[variant + (dark ? '-dark' : '')] || PALETTES.a;
  const ink = dark ? TEXT.dark : TEXT.light;
  const style = structuredClone(await (styleP ||= loadStyle()));

  // Подписи и значки — группами, каждую можно выключить (просьба 20.12.2026): заведения, названия, метро.
  const name = ['coalesce', ['get', 'name:ru'], ['get', 'name'], ['get', 'name_int']];
  const vis = (g) => (groups[g] === false ? 'none' : 'visible');
  const keep = [];
  for (const layer of style.layers) {
    const id = layer.id;
    const t = layer.type;
    if (t === 'symbol') {
      let g = null;
      if (/^poi_/.test(id) || id === 'airport') g = 'poi';
      else if (/^(highway-name|label_|water_name|waterway_line_label)/.test(id)) g = 'labels';
      if (!g) continue; // стрелки одностороннего движения, номера трасс
      layer.metadata = { ...(layer.metadata || {}), 'nm:group': g };
      layer.layout = { ...(layer.layout || {}), visibility: vis(g) };
      if (layer.layout['text-field']) layer.layout['text-field'] = name;
      if (dark) {
        setPaint(layer, 'text-color', /water/.test(id) ? ink.water : ink.name);
        setPaint(layer, 'text-halo-color', ink.halo);
      }
      keep.push(layer);
      continue;
    }
    if (t === 'raster') continue; // рельеф Natural Earth
    if (id.startsWith('boundary')) continue;
    if (id === 'park_outline' || id === 'landuse_residential') continue;
    if (layer.paint && layer.paint['fill-pattern']) continue; // штриховки из спрайта
    if (id.includes('hatching')) continue;

    if (id === 'background') setPaint(layer, 'background-color', p.bg);
    else if (id === 'park') {
      setPaint(layer, 'fill-color', p.park);
      setPaint(layer, 'fill-opacity', 1);
      delete layer.paint['fill-outline-color'];
    } else if (id === 'landcover_wood' || id === 'landcover_grass') {
      setPaint(layer, 'fill-color', p.green);
      setPaint(layer, 'fill-opacity', 0.75);
    } else if (id === 'landcover_ice') setPaint(layer, 'fill-color', p.bg);
    else if (id === 'landcover_sand') setPaint(layer, 'fill-color', p.sand);
    else if (id === 'landuse_pitch' || id === 'landuse_track') setPaint(layer, 'fill-color', p.pitch);
    else if (id.startsWith('landuse_')) setPaint(layer, 'fill-color', p.special);
    else if (id === 'water') setPaint(layer, 'fill-color', p.water);
    else if (id.startsWith('waterway')) setPaint(layer, 'line-color', p.water);
    else if (id.startsWith('aeroway')) {
      if (t === 'fill') setPaint(layer, 'fill-color', p.special);
      else setPaint(layer, 'line-color', p.runway || '#ffffff');
    } else if (t === 'line' && layer['source-layer'] === 'transportation') {
      const casing = id.endsWith('_casing');
      const tunnel = id.startsWith('tunnel');
      if (id.includes('rail')) setPaint(layer, 'line-color', p.rail);
      else if (id.includes('path_pedestrian')) {
        setPaint(layer, 'line-color', casing ? p.caseMinor : p.path || '#fbfaf6');
      } else if (casing) {
        setPaint(layer, 'line-color', MAJOR.test(id) ? p.caseMajor : p.caseMinor);
        delete layer.paint['line-dasharray'];
      } else if (id.includes('motorway') && !id.includes('link')) setPaint(layer, 'line-color', p.roadMotor);
      else if (id.includes('trunk_primary')) setPaint(layer, 'line-color', p.roadMajor);
      else if (id.includes('secondary_tertiary')) setPaint(layer, 'line-color', p.roadMid);
      else setPaint(layer, 'line-color', p.roadMinor);
      if (tunnel) setPaint(layer, 'line-opacity', 0.55);

      // Мелкие улицы видны уже с 13-го масштаба, как у Яндекса.
      if (id === 'road_minor' || id === 'bridge_street') {
        setPaint(layer, 'line-width', ['interpolate', ['exponential', 1.2], ['zoom'], 12, 0.4, 13, 1.4, 14, 3, 16, 7, 20, 18]);
      }
      if (id === 'road_minor_casing' || id === 'bridge_street_casing') {
        setPaint(layer, 'line-width', ['interpolate', ['exponential', 1.2], ['zoom'], 12, 0.6, 13, 2.2, 14, 4.4, 16, 9, 20, 21]);
        setPaint(layer, 'line-opacity', ['interpolate', ['linear'], ['zoom'], 11.5, 0, 12.5, 1]);
      }
    } else if (id === 'building') {
      layer.minzoom = 13;
      if (variant === 'b') layer.maxzoom = 15;
      else delete layer.maxzoom;
      setPaint(layer, 'fill-color', p.building);
      setPaint(layer, 'fill-outline-color', p.buildingLine);
    } else if (id === 'building-3d') {
      if (variant !== 'b') continue;
      layer.minzoom = 15;
      setPaint(layer, 'fill-extrusion-color', p.extrusion);
      setPaint(layer, 'fill-extrusion-opacity', 0.92);
      setPaint(layer, 'fill-extrusion-height', ['interpolate', ['linear'], ['zoom'], 15, 0, 15.6, ['coalesce', ['get', 'render_height'], 6]]);
      setPaint(layer, 'fill-extrusion-base', ['interpolate', ['linear'], ['zoom'], 15, 0, 15.6, ['coalesce', ['get', 'render_min_height'], 0]]);
    }
    keep.push(layer);
  }
  // Для ориентира — только станции метро (просьба 19.12.2026). Вид 20.12.2026: синий скруглённый квадрат «M»,
  // название под ним; проявляются плавно при приближении. Значок «metro-m» рисует app.js (metroIcon).
  const metro = ['all', ['==', ['get', 'class'], 'railway'], ['==', ['get', 'subclass'], 'subway']];
  keep.push({
    id: 'metro', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 11, filter: metro,
    metadata: { 'nm:group': 'metro' },
    layout: {
      visibility: vis('metro'),
      'icon-image': 'metro-m',
      'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 13, 0.92, 16, 1.1],
      'icon-padding': 2,
      'text-field': name,
      'text-font': ['Noto Sans Bold'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 12, 11, 15, 13.5],
      'text-anchor': 'top',
      'text-offset': [0, 0.95],
      'text-max-width': 8,
      'text-padding': 3,
      'text-optional': true,
    },
    paint: {
      'icon-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0, 11.7, 1],
      'text-opacity': ['interpolate', ['linear'], ['zoom'], 11.9, 0, 12.6, 1],
      'text-color': ink.metro,
      'text-halo-color': ink.halo,
      'text-halo-width': 1.6,
      'text-halo-blur': 0.4,
    },
  });
  style.layers = keep;
  // Земля шаром (просьба 20.12.2026): виден при отдалении, на масштабе города карта плоская.
  style.projection = { type: 'globe' };
  style.sky = { 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0] };
  delete style.sources.ne2_shaded;
  if (variant === 'b') style.light = { anchor: 'viewport', color: '#ffffff', intensity: 0.32, position: [1.4, 200, 35] };
  return style;
}
