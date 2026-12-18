/**
 * แผนที่ภูมิประเทศ (terrain) ของหน้าติดตามการขนส่ง ใช้ MapLibre GL JS
 * https://maplibre.org/maplibre-gl-js/docs/API/
 *
 * - โหลดไลบรารีจาก CDN ตอนเปิดแผนที่ครั้งแรก โปรเจกต์จึงยังไม่มี dependency และไม่มี build step
 * - ความสูงภูมิประเทศใช้ Terrain Tiles (Terrarium) บน AWS Open Data ไม่ต้องใช้ API key
 *   นำมาทำทั้งสีตามระดับความสูง (color-relief) เงาภูเขา (hillshade) และพื้นผิวสามมิติ (terrain)
 * - แผ่นแผนที่ถนนและชื่อสถานที่ใช้ OpenStreetMap
 * - ถ้าโหลดไลบรารีไม่ได้ เครื่องไม่รองรับ WebGL หรือโหลดข้อมูลความสูงไม่ได้ จะเรียก onFail
 *   ให้หน้าจอกลับไปใช้แผนผัง SVG เดิม (เช่นหน้าออนไลน์ที่โหลดของจากภายนอกไม่ได้)
 *
 * ฟังก์ชันที่ export แบบ pure (lngLatOf truckLngLat shipGeoJSON shipBounds) ไม่แตะ DOM เขียนเทสต์ได้
 */

import { PROV, xyToLatLon } from './data.js';
import { esc, fmt } from './format.js';

export const MAPLIBRE_VERSION = '6.22.0';
const LIB_URL = `https://unpkg.com/maplibre-gl@${MAPLIBRE_VERSION}/dist/maplibre-gl.mjs`;
const CSS_URL = `https://unpkg.com/maplibre-gl@${MAPLIBRE_VERSION}/dist/maplibre-gl.css`;
const DEM_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const LOAD_TIMEOUT = 10000;

/** ความสูงที่ขยายให้เห็นชัด ที่ราบลุ่มน้ำน่าน-ยมแบนมาก ถ้าไม่ขยาย ภูเขาฝั่งตะวันออกและตะวันตกจะดูเรียบ */
export const TERRAIN_EXAGGERATION = 2.5;

/** ข้อความของปุ่มควบคุมเป็นภาษาไทย */
const LOCALE = {
  'NavigationControl.ZoomIn': 'ซูมเข้า',
  'NavigationControl.ZoomOut': 'ซูมออก',
  'NavigationControl.ResetBearing': 'หันทิศเหนือขึ้นและวางแผนที่ราบ',
  'FullscreenControl.Enter': 'เต็มจอ',
  'FullscreenControl.Exit': 'ออกจากเต็มจอ',
  'TerrainControl.Enable': 'เปิดภูมิประเทศสามมิติ',
  'TerrainControl.Disable': 'ปิดภูมิประเทศสามมิติ',
  'ScaleControl.Kilometers': 'กม.',
  'ScaleControl.Meters': 'ม.',
  'AttributionControl.ToggleAttribution': 'ที่มาของข้อมูลแผนที่',
  'CooperativeGesturesHandler.WindowsHelpText': 'กด Ctrl ค้างไว้แล้วเลื่อนเพื่อซูมแผนที่',
  'CooperativeGesturesHandler.MacHelpText': 'กด ⌘ ค้างไว้แล้วเลื่อนเพื่อซูมแผนที่',
  'CooperativeGesturesHandler.MobileHelpText': 'ใช้สองนิ้วเพื่อเลื่อนแผนที่'
};

/** เส้นทางแต่ละสถานะ สีเป็นชื่อโทเคนใน styles.css ส่วน dash นับเป็นเท่าของความกว้างเส้น */
const ROUTES = {
  planned:   { color: '--ink-3', width: 2, dash: [0.1, 2.2] },
  ready:     { color: '--ink-2', width: 2.4, dash: [3, 2] },
  transit:   { color: '--warn', width: 4 },
  delivered: { color: '--accent', width: 4 },
  problem:   { color: '--crit', width: 4 }
};

/* ---------- ส่วน pure ---------- */

/** [ลองจิจูด, ละติจูด] ของแปลงหรือผู้ซื้อ ใช้พิกัด GPS ถ้ามี ไม่อย่างนั้นแปลงกลับจากพิกัดระนาบ */
export function lngLatOf(p) {
  if (Number.isFinite(p.lat) && Number.isFinite(p.lon)) return [p.lon, p.lat];
  const { lat, lon } = xyToLatLon(p.x, p.y);
  return [lon, lat];
}

/** ตำแหน่งรถบนเส้นตรงจากแปลงถึงผู้ซื้อ progress 0..1 */
export function truckLngLat(farm, buyer, progress) {
  const [x0, y0] = lngLatOf(farm), [x1, y1] = lngLatOf(buyer);
  const t = Math.max(0, Math.min(1, progress));
  return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
}

/**
 * ตำแหน่งและท่าทางของรถหนึ่งคัน หรือ null ถ้ายังไม่มีรถ (รอเกษตรกรยืนยัน หรือส่งครบแล้ว)
 *   ready    จอดรอที่แปลง
 *   transit  อยู่บนเส้นทางตามสัดส่วนเวลาที่วิ่งไปแล้ว
 *   problem  หยุดอยู่ที่จุดล่าสุด (ถ้ายังไม่ออกรถก็อยู่ที่แปลง)
 * west = true เมื่อรถวิ่งไปทางตะวันตก ใช้กลับด้านไอคอนให้หันหน้าไปทางปลายทาง
 */
export function truckPlacement(farm, buyer, s) {
  if (!['ready', 'transit', 'problem'].includes(s.status)) return null;
  const progress = s.status === 'ready' ? 0 : s.progress ?? 0;
  return {
    at: truckLngLat(farm, buyer, progress),
    parked: progress === 0,
    west: lngLatOf(buyer)[0] < lngLatOf(farm)[0]
  };
}

/**
 * รถบรรทุกแบบสามมิติ (มุมมองเฉียง) หันหน้าไปทางขวา เงาแต่ละด้านคิดจากสี --tc ของ marker
 * ตำแหน่งรถอยู่ที่กลางเงาใต้ล้อ (ด้านล่างของภาพ)
 */
export const TRUCK_SVG = '<svg class="t3d" viewBox="0 0 50 36" width="50" height="36" aria-hidden="true">' +
  '<ellipse class="sh" cx="25" cy="31.5" rx="21" ry="3.2"/>' +
  // กระบะบรรทุก ด้านบน ด้านข้าง และด้านท้ายที่ติดหัวรถ
  '<path class="top" d="M4 12h24l6-6H10z"/>' +
  '<path class="side" d="M4 12h24v14H4z"/>' +
  '<path class="dark" d="M28 12l6-6v14l-6 6z"/>' +
  '<path class="line" d="M10 15v8M16 15v8M22 15v8"/>' +
  // หัวรถ หลังคา กระจกหน้า และหน้ารถ
  '<path class="top" d="M29 15h7l6-6h-7z"/>' +
  '<path class="side" d="M29 15h7l4 4v7H29z"/>' +
  '<path class="glass" d="M31 16.5h4.2l2.6 2.6H31z"/>' +
  '<path class="glass" d="M36 15l6-6 4 4-6 6z"/>' +
  '<path class="dark" d="M40 19l6-6v7l-6 6z"/>' +
  '<path class="lamp" d="M42.5 21.2l2.5-2.5v1.6l-2.5 2.5z"/>' +
  // ล้อ
  '<ellipse class="wheel" cx="10" cy="27" rx="3.4" ry="3.4"/><ellipse class="hub" cx="10" cy="27" rx="1.3" ry="1.3"/>' +
  '<ellipse class="wheel" cx="21" cy="27" rx="3.4" ry="3.4"/><ellipse class="hub" cx="21" cy="27" rx="1.3" ry="1.3"/>' +
  '<ellipse class="wheel" cx="35" cy="27" rx="3.4" ry="3.4"/><ellipse class="hub" cx="35" cy="27" rx="1.3" ry="1.3"/>' +
  '</svg>';

/** เส้นทางทั้งหมดเป็น GeoJSON ships = [{ r, s }] จาก shipmentOf */
export function shipGeoJSON(b, ships, sel = null) {
  const to = lngLatOf(b);
  return {
    type: 'FeatureCollection',
    features: ships.map(({ r, s }) => ({
      type: 'Feature',
      properties: { key: s.key, status: s.status, sel: s.key === sel },
      geometry: { type: 'LineString', coordinates: [lngLatOf(r.f), to] }
    }))
  };
}

/** กรอบที่ครอบผู้ซื้อและทุกแปลง [[ตะวันตก, ใต้], [ตะวันออก, เหนือ]] */
export function shipBounds(b, ships) {
  const pts = [lngLatOf(b), ...ships.map(({ r }) => lngLatOf(r.f))];
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  // อย่างน้อยราว 0.25 องศา (ประมาณ 27 กม.) กันซูมลึกเกินเมื่อมีจุดเดียว
  const pad = (lo, hi) => { const m = (lo + hi) / 2, h = Math.max((hi - lo) / 2, 0.125); return [m - h, m + h]; };
  const [w, e] = pad(Math.min(...xs), Math.max(...xs));
  const [s, n] = pad(Math.min(...ys), Math.max(...ys));
  return [[w, s], [e, n]];
}

/* ---------- ส่วนที่แตะ DOM และ WebGL ---------- */

let libPromise = null;

/** โหลด MapLibre ครั้งเดียว ถ้าล้มเหลวจะจำผลไว้ ไม่ลองซ้ำทุกครั้งที่วาด */
function loadLib() {
  if (libPromise) return libPromise;
  if (!document.querySelector('link[data-maplibre]')) {
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: CSS_URL });
    link.dataset.maplibre = '';
    document.head.append(link);
  }
  const timeout = new Promise((_, no) => setTimeout(() => no(new Error('โหลด MapLibre ไม่ทันเวลา')), LOAD_TIMEOUT));
  libPromise = Promise.race([import(/* @vite-ignore */ LIB_URL), timeout]);
  return libPromise;
}

const token = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
const isDark = () => {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};

function relief() {
  return ['interpolate', ['linear'], ['elevation'],
    0, token('--relief-0'), 120, token('--relief-1'), 350, token('--relief-2'),
    800, token('--relief-3'), 1500, token('--relief-4')];
}

function buildStyle() {
  const dark = isDark();
  const routeLayers = Object.entries(ROUTES).map(([status, st]) => ({
    id: `route-${status}`, type: 'line', source: 'routes',
    filter: ['==', ['get', 'status'], status],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': token(st.color),
      'line-width': ['case', ['get', 'sel'], st.width + 2.5, st.width],
      ...(st.dash ? { 'line-dasharray': st.dash } : {})
    }
  }));
  return {
    version: 8,
    sources: {
      osm: {
        type: 'raster', tiles: [OSM_TILES], tileSize: 256, maxzoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
      },
      // แยกแหล่งข้อมูลความสูงของ terrain กับ hillshade ตามที่ MapLibre แนะนำ เพื่อให้ความละเอียดของแต่ละอย่างไม่ตีกัน
      dem: {
        type: 'raster-dem', tiles: [DEM_TILES], tileSize: 256, maxzoom: 14, encoding: 'terrarium',
        attribution: 'ความสูง: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">Terrain Tiles (AWS Open Data)</a>'
      },
      'dem-3d': { type: 'raster-dem', tiles: [DEM_TILES], tileSize: 256, maxzoom: 14, encoding: 'terrarium' },
      routes: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }
    },
    terrain: { source: 'dem-3d', exaggeration: TERRAIN_EXAGGERATION },
    sky: {
      'sky-color': token('--surface'), 'horizon-color': token('--sunk'), 'fog-color': token('--sunk'),
      'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.4, 'fog-ground-blend': 0.85
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': token('--sunk') } },
      { id: 'relief', type: 'color-relief', source: 'dem', paint: { 'color-relief-color': relief(), 'color-relief-opacity': 1 } },
      { id: 'osm', type: 'raster', source: 'osm',
        paint: { 'raster-opacity': dark ? 0.32 : 0.5, 'raster-saturation': -0.55, 'raster-brightness-max': dark ? 0.55 : 1, 'raster-fade-duration': 150 } },
      { id: 'hillshade', type: 'hillshade', source: 'dem',
        paint: {
          'hillshade-exaggeration': 0.65, 'hillshade-illumination-direction': 315,
          'hillshade-shadow-color': token('--relief-shadow'), 'hillshade-highlight-color': token('--relief-light'),
          'hillshade-accent-color': token('--relief-shadow')
        } },
      ...routeLayers
    ]
  };
}

/** ปรับสีตามโทเคนใหม่ เช่นเมื่อผู้ใช้สลับโหมดมืด */
function restyle(map) {
  const dark = isDark();
  map.setPaintProperty('bg', 'background-color', token('--sunk'));
  map.setPaintProperty('relief', 'color-relief-color', relief());
  map.setPaintProperty('osm', 'raster-opacity', dark ? 0.32 : 0.5);
  map.setPaintProperty('osm', 'raster-brightness-max', dark ? 0.55 : 1);
  map.setPaintProperty('hillshade', 'hillshade-shadow-color', token('--relief-shadow'));
  map.setPaintProperty('hillshade', 'hillshade-highlight-color', token('--relief-light'));
  map.setPaintProperty('hillshade', 'hillshade-accent-color', token('--relief-shadow'));
  for (const [status, st] of Object.entries(ROUTES)) map.setPaintProperty(`route-${status}`, 'line-color', token(st.color));
  map.setSky({
    'sky-color': token('--surface'), 'horizon-color': token('--sunk'), 'fog-color': token('--sunk'),
    'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.4, 'fog-ground-blend': 0.85
  });
}

function el(cls, html, attrs = {}) {
  const d = document.createElement('div');
  d.className = cls;
  d.innerHTML = html;
  for (const [k, v] of Object.entries(attrs)) d.setAttribute(k, v);
  return d;
}

/**
 * สร้างตัวควบคุมแผนที่บน container
 * update(b, ships, sel, statusLabel) วาดใหม่ได้บ่อย แผนที่ถูกสร้างครั้งเดียวและซูมให้พอดีเฉพาะเมื่อชุดเส้นทางเปลี่ยน
 * onFail(err) ถูกเรียกครั้งเดียวเมื่อแผนที่ใช้ไม่ได้
 */
export function createTerrainMap(container, { onFail } = {}) {
  let lib = null, map = null, ready = false, failed = false;
  let pending = null, fitSig = '', markers = [];

  const fail = err => {
    if (failed) return;
    failed = true;
    console.warn('แผนที่ภูมิประเทศใช้ไม่ได้ ใช้แผนผังแทน:', err?.message ?? err);
    try { map?.remove(); } catch { /* ไม่ต้องทำอะไร */ }
    map = null;
    onFail?.(err);
  };

  const create = () => {
    if (map || failed || !lib || container.clientWidth === 0) return;
    try {
      map = new lib.Map({
        container, style: buildStyle(), locale: LOCALE,
        center: lngLatOf({ x: 0, y: 0 }), zoom: 8, pitch: 45, bearing: -12, maxPitch: 75,
        cooperativeGestures: true, attributionControl: { compact: true }
      });
    } catch (e) { fail(e); return; }   // ไม่มี WebGL จะ throw ที่นี่

    map.addControl(new lib.NavigationControl({ visualizePitch: true }), 'top-right');
    map.addControl(new lib.TerrainControl({ source: 'dem-3d', exaggeration: TERRAIN_EXAGGERATION }), 'top-right');
    map.addControl(new lib.FullscreenControl(), 'top-right');
    map.addControl(new lib.ScaleControl({ unit: 'metric' }), 'bottom-left');

    // ถ้าข้อมูลความสูงโหลดไม่ได้เลยสักแผ่น ถือว่าโหลดของจากภายนอกไม่ได้ กลับไปใช้แผนผัง
    let demOk = false;
    map.on('sourcedata', e => { if (e.sourceId === 'dem' && e.tile) demOk = true; });
    map.on('error', e => {
      const src = e.sourceId ?? e.source?.id;
      if ((src === 'dem' || src === 'dem-3d') && !demOk) fail(e.error ?? new Error('โหลดข้อมูลความสูงไม่ได้'));
    });
    map.on('load', () => {
      ready = true;
      if (pending) draw(...pending);
    });
  };

  // แผนที่ที่สร้างตอนแท็บซ่อนอยู่จะมีขนาดศูนย์ ต้องสร้างหรือปรับขนาดเมื่อแท็บแสดง
  new ResizeObserver(() => { if (map) map.resize(); else create(); }).observe(container);

  // สลับโหมดมืดหรือสว่าง
  const onTheme = () => { if (map && ready) restyle(map); };
  new MutationObserver(onTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', onTheme);

  loadLib().then(m => { lib = m; create(); }, fail);

  function draw(b, ships, sel, label) {
    map.getSource('routes').setData(shipGeoJSON(b, ships, sel));

    for (const m of markers) m.remove();
    markers = [];
    const add = (node, at, opts = {}) => markers.push(new lib.Marker({ element: node, ...opts }).setLngLat(at).addTo(map));

    for (const [name, [x, y]] of Object.entries(PROV)) {
      add(el('tm-prov', esc(name)), lngLatOf({ x, y }));
    }
    const bAt = lngLatOf(b);
    for (const { r, s } of ships) {
      const at = lngLatOf(r.f);
      const left = at[0] >= bAt[0];
      const pin = el(`tm-farm tm-${s.status}${s.key === sel ? ' sel' : ''}${left ? '' : ' flip'}`,
        `<i></i><span>${esc(r.f.name)}</span>`,
        { 'data-ship': s.key, title: `${r.f.name} · ${label(s.status)} · ${fmt(r.km)} กม.`, role: 'button', tabindex: '0' });
      pin.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pin.click(); } });
      add(pin, at);
    }
    add(el('tm-buyer', `<i></i><span>${esc(b.name)}</span>`, { title: b.name }), bAt);
    for (const { r, s } of ships) {
      const t = truckPlacement(r.f, b, s);
      if (!t) continue;
      const pct = `${fmt(s.progress * 100)}%`;
      const text = s.status === 'transit' ? `กำลังส่ง ${pct}` : s.status === 'ready' ? 'รอออกรถ' : 'มีปัญหา';
      const where = s.status === 'transit' ? `วิ่งไปแล้ว ${pct} ของเส้นทาง` : t.parked ? 'จอดอยู่ที่แปลง' : `หยุดที่ ${pct} ของเส้นทาง`;
      // รถที่รอออกรถเป็นไอคอนเล็กไม่มีป้าย ส่วนรถที่วิ่งอยู่หรือมีปัญหาอยู่บนสุดเสมอ ไม่ให้ถูกบัง
      const truck = el(`tm-truck tm-${s.status}${t.west ? ' west' : ''}${s.key === sel ? ' sel' : ''}`,
        `${TRUCK_SVG}${s.status === 'ready' ? '' : `<span>${esc(text)}</span>`}`,
        { 'data-ship': s.key, title: `รถของ ${r.f.name} เที่ยวที่ ${s.done + 1}/${s.trips} · ${where}` });
      // จอดที่แปลงให้ลอยเหนือหมุดแปลง ไม่บังกัน ส่วนรถบนถนนให้ปลายหมุดชี้ที่ตำแหน่งรถพอดี
      add(truck, t.at, { anchor: 'bottom', offset: t.parked ? [0, -6] : [0, 0] });
      truck.style.zIndex = s.status === 'transit' ? 3 : s.status === 'problem' ? 2 : 1;
    }

    const sig = `${b.id}|${ships.map(x => x.s.key).join(',')}`;
    if (sig !== fitSig) {
      fitSig = sig;
      map.fitBounds(shipBounds(b, ships), { padding: { top: 70, bottom: 50, left: 60, right: 90 }, pitch: 45, bearing: -12, duration: 0 });
    }
  }

  return {
    get failed() { return failed; },
    update(b, ships, sel, label = s => s) {
      if (failed) return;
      pending = [b, ships, sel, label];
      if (map && ready) draw(b, ships, sel, label);
    }
  };
}
