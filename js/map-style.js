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

const MAJOR = /(motorway|trunk_primary|secondary_tertiary|link)/;

function setPaint(layer, key, value) {
  layer.paint = layer.paint || {};
  layer.paint[key] = value;
}

export async function buildStyle(variant = 'a') {
  const p = PALETTES[variant] || PALETTES.a;
  const res = await fetch(STYLE_URL);
  if (!res.ok) throw new Error('style ' + res.status);
  const style = await res.json();

  const keep = [];
  for (const layer of style.layers) {
    const id = layer.id;
    const t = layer.type;
    // Ни одного готового названия, номера дороги или значка POI.
    if (t === 'symbol') continue;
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
      else setPaint(layer, 'line-color', '#ffffff');
    } else if (t === 'line' && layer['source-layer'] === 'transportation') {
      const casing = id.endsWith('_casing');
      const tunnel = id.startsWith('tunnel');
      if (id.includes('rail')) setPaint(layer, 'line-color', p.rail);
      else if (id.includes('path_pedestrian')) {
        setPaint(layer, 'line-color', casing ? p.caseMinor : '#fbfaf6');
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
  // Для ориентира — только станции метро (просьба 19.12.2026): синий кружок «M» и название.
  const metro = ['all', ['==', ['get', 'class'], 'railway'], ['==', ['get', 'subclass'], 'subway']];
  const name = ['coalesce', ['get', 'name:ru'], ['get', 'name'], ['get', 'name_int']];
  keep.push({
    id: 'metro-dot', type: 'circle', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 11, filter: metro,
    paint: {
      'circle-color': '#1f6fc5',
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 3, 13, 6, 16, 9],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 11, 1, 14, 2],
    },
  });
  keep.push({
    id: 'metro-m', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 13, filter: metro,
    layout: { 'text-field': 'M', 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 13, 8, 16, 11], 'text-allow-overlap': true, 'text-ignore-placement': true },
    paint: { 'text-color': '#ffffff' },
  });
  keep.push({
    id: 'metro-name', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 13, filter: metro,
    layout: {
      'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': 12,
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.9, 'text-justify': 'auto',
      'text-max-width': 8, 'text-padding': 4,
    },
    paint: { 'text-color': '#1f5fa8', 'text-halo-color': 'rgba(255,255,255,0.9)', 'text-halo-width': 1.4 },
  });
  style.layers = keep;
  // Значков нет — спрайт не нужен; шрифты остаются только для подписей метро.
  delete style.sprite;
  delete style.sources.ne2_shaded;
  if (variant === 'b') style.light = { anchor: 'viewport', color: '#ffffff', intensity: 0.32, position: [1.4, 200, 35] };
  return style;
}
