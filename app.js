'use strict';

/* ------------------------------------------------------------------ *
 * Viewshed Viewer
 *   - one viewpoint; tap it to change location (address / current location /
 *     pick on map / lat,lng) and to save a default
 *   - sectors: two rays each; the shaded wedge between them is "blocked"
 *   - rays: a single ray from the viewpoint through one marked point
 *   - every ray/sector is defined by draggable point(s); all pivot on the viewpoint
 *   - auto-scaled hypsometric elevation ramp over the visible frame
 *   - tilt to 3D + tap a building for its height
 *   - state persists to state.json (via server.py) and to localStorage
 *   - the saved default viewpoint lives in localStorage and, locally, in
 *     default-location.json (gitignored, never deployed)
 * ------------------------------------------------------------------ */

const $ = (id) => document.getElementById(id);
const TRANSPARENT_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAoMBgDTD2qgAAAAASUVORK5CYII=';
const WEDGE_RADIUS_M = 16 * 1609.344; // 16 miles
const GRID = 96;
const ELEV_OPACITY = 0.4;
const STORE_KEY = 'viewshed_state_v1';

/* ---------- API key ---------- */
// MapTiler keys are client-side by design; lock this one down with
// allowed-origins in the MapTiler dashboard.
const KEY = 'x6j3OGZoAQjqIp6jt0YE';

/* ---------- geo helpers ---------- */
const R = 6371008.8;
const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

function bearing(a, b) {
  const dLng = toRad(b[0] - a[0]);
  const y = Math.sin(dLng) * Math.cos(toRad(b[1]));
  const x =
    Math.cos(toRad(a[1])) * Math.sin(toRad(b[1])) -
    Math.sin(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}
function destination(origin, brng, distM) {
  const d = distM / R;
  const br = toRad(brng);
  const lat1 = toRad(origin[1]);
  const lng1 = toRad(origin[0]);
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br)
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(br) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
    );
  return [((toDeg(lng2) + 540) % 360) - 180, toDeg(lat2)];
}
function distance(a, b) {
  const lat1 = toRad(a[1]),
    lat2 = toRad(b[1]);
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const uid = () => Math.random().toString(36).slice(2, 9);

async function reverseGeocode(lng, lat) {
  const r = await fetch(
    `https://api.maptiler.com/geocoding/${lng},${lat}.json?key=${KEY}&limit=1`
  );
  if (!r.ok) return null;
  const f = (await r.json()).features?.[0];
  return f ? f.place_name || f.text || null : null;
}

/* ---------- state + persistence ---------- */
// Startup, in order: the saved default (localStorage, then the local-only
// default-location.json) — loaded every time if there is one; else the last
// session's state (state.json / localStorage); else the built-in demo below.
// ?fresh = test mode: start from the demo as a first-time visitor and save
// nothing anywhere (no localStorage, no state.json, no default).
// demo for first-time visitors: sector edges sit on real building corners
// (MapTiler building footprints, 40 m+ tall, within 200 m); rays to the
// Empire State Building and One World Trade Center.
const DEMO_STATE = {"pivot": [-73.988, 40.7422], "label": "Madison Square Park, Manhattan", "sectors": [{"id": "demo0", "a": [-73.986091, 40.7408476], "b": [-73.9877701, 40.7409391], "flipped": false}, {"id": "demo1", "a": [-73.9896557, 40.7417296], "b": [-73.990227, 40.7425872], "flipped": false}, {"id": "demo2", "a": [-73.9860561, 40.7431765], "b": [-73.9851469, 40.7423108], "flipped": false}, {"id": "demo3", "a": [-73.9867052, 40.7418434], "b": [-73.9869654, 40.7414715], "flipped": false}, {"id": "demo4", "a": [-73.9879847, 40.7434529], "b": [-73.9871505, 40.7437089], "flipped": false}, {"id": "demo5", "a": [-73.9888215, 40.7441113], "b": [-73.9879578, 40.7440625], "flipped": false}, {"id": "demo6", "a": [-73.9894143, 40.7424551], "b": [-73.9893016, 40.7428473], "flipped": false}, {"id": "demo7", "a": [-73.9885211, 40.7409127], "b": [-73.9890039, 40.7411179], "flipped": false}], "rays": [{"id": "demoesb", "p": [-73.985664, 40.748441]}, {"id": "demowtc", "p": [-74.013382, 40.712742]}], "labels": true, "sky": false, "view": {"orbit": true, "az3d": 210, "travel": 90, "facing": 1, "pitch3d": 62, "zoom3d": 16.3, "center": [-73.988, 40.7422], "zoom": 16.3, "bearing": 30, "pitch": 62}};
const FRESH = new URLSearchParams(location.search).has('fresh');
const DEFAULT_KEY = 'viewshed_default_v1';
const IS_LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
let state = { pivot: null, pivotLabel: null, sectors: [], rays: [], labels: false, sky: false };

let viewReady = false;
function captureView() {
  if (!map || !viewReady) return state.view || null;
  return {
    orbit,
    az3d,
    travel,
    facing,
    pitch3d,
    zoom3d,
    center: map.getCenter().toArray(),
    zoom: map.getZoom(),
    bearing: map.getBearing(),
    pitch: map.getPitch(),
  };
}

const persistable = () => ({
  pivot: state.pivot,
  pivotLabel: state.pivotLabel,
  sectors: state.sectors,
  rays: state.rays,
  labels: state.labels,
  sky: state.sky,
  view: captureView(),
});

let saveTimer = null;
function save() {
  if (FRESH) return; // test mode: never persist
  const body = JSON.stringify(persistable());
  try {
    localStorage.setItem(STORE_KEY, body);
  } catch (e) {}
  clearTimeout(saveTimer);
  if (!IS_LOCAL) return; // POST /state only exists on server.py
  saveTimer = setTimeout(() => {
    fetch('state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    }).catch(() => {});
  }, 300);
}

const validLL = (p) =>
  Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[1]) <= 90;

// saved default viewpoint: {pivot:[lng,lat], label}
async function loadDefault() {
  if (FRESH) return null;
  try {
    const d = JSON.parse(localStorage.getItem(DEFAULT_KEY) || 'null');
    if (d && validLL(d.pivot)) return d;
  } catch (e) {}
  try {
    const r = await fetch('default-location.json', { cache: 'no-store' });
    if (r.ok) {
      const d = await r.json();
      if (d && validLL(d.pivot)) return d;
    }
  } catch (e) {}
  return null;
}
// the default is the whole setup: viewpoint, sectors, rays, toggles, camera
async function saveDefault() {
  if (FRESH) return false;
  const d = { ...persistable(), label: state.pivotLabel || null };
  const body = JSON.stringify(d);
  try {
    localStorage.setItem(DEFAULT_KEY, body);
  } catch (e) {}
  if (IS_LOCAL)
    await fetch('default', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    }).catch(() => {});
  return true;
}
function applySetup(d) {
  state.pivot = d.pivot.slice();
  state.pivotLabel = d.label || d.pivotLabel || null;
  state.sectors = JSON.parse(JSON.stringify(d.sectors || []));
  state.rays = JSON.parse(JSON.stringify(d.rays || []));
  state.labels = !!d.labels;
  state.sky = !!d.sky;
  state.view = d.view || null;
}

async function loadState() {
  const d = await loadDefault();
  if (d) {
    applySetup(d);
  } else if (!FRESH) {
    try {
      const r = await fetch('state.json', { cache: 'no-store' });
      if (r.ok) {
        Object.assign(state, await r.json());
      } else {
        const raw = localStorage.getItem(STORE_KEY);
        if (raw) Object.assign(state, JSON.parse(raw));
      }
    } catch (e) {}
  }
  if (!validLL(state.pivot)) applySetup(DEMO_STATE);
  state.sectors = state.sectors || [];
  state.rays = state.rays || [];
  // one-time seed of the viewpoint: ?at=<lat>,<lng>  (add &default to also save it
  // as this browser's default). The params are stripped from the address bar after.
  const qs = new URLSearchParams(location.search);
  const at = qs.get('at');
  if (at) {
    const [lat, lng] = at.split(',').map(Number);
    if (isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90) {
      state.pivot = [lng, lat];
      state.pivotLabel = null;
      if (qs.has('default') && !FRESH) {
        try {
          localStorage.setItem(DEFAULT_KEY, JSON.stringify({ pivot: state.pivot.slice(), label: null }));
        } catch (e) {}
      }
    }
    try {
      window.history.replaceState(null, '', location.pathname + (FRESH ? '?fresh' : ''));
    } catch (e) {}
  }
}

/* ---------- undo ---------- */
const history = [];
let restoring = false;
function snapshot() {
  if (restoring) return;
  history.push(JSON.stringify(persistable()));
  if (history.length > 120) history.shift();
}
function undo() {
  if (!history.length) return;
  const prev = JSON.parse(history.pop());
  restoring = true;
  state.pivot = prev.pivot;
  state.pivotLabel = prev.pivotLabel || null;
  state.sectors = prev.sectors || [];
  state.rays = prev.rays || [];
  state.labels = !!prev.labels;
  restoring = false;
  deselect();
  $('btn-labels').classList.toggle('on', state.labels);
  if (map.getLayer('ray-label'))
    map.setLayoutProperty('ray-label', 'visibility', state.labels ? 'visible' : 'none');
  render();
  updateSky();
  updateLocPanel();
}

/* ---------- hint bubble ---------- */
function setHint(t) {
  $('hint').textContent = t;
  $('hint').hidden = false;
}
function clearHint() {
  $('hint').hidden = true;
}

/* ---------- elevation ramp ---------- */
const STOPS = [
  [0.0, [43, 122, 61]],
  [0.14, [127, 176, 105]],
  [0.32, [217, 209, 122]],
  [0.5, [201, 162, 74]],
  [0.68, [156, 107, 63]],
  [0.82, [122, 82, 54]],
  [0.92, [138, 90, 60]],
  [1.0, [244, 240, 234]],
];
function ramp(t) {
  t = Math.max(0, Math.min(1, t));
  for (let i = 1; i < STOPS.length; i++) {
    if (t <= STOPS[i][0]) {
      const [t0, c0] = STOPS[i - 1];
      const [t1, c1] = STOPS[i];
      const f = (t - t0) / (t1 - t0 || 1);
      return [0, 1, 2].map((k) => Math.round(c0[k] + (c1[k] - c0[k]) * f));
    }
  }
  return STOPS[STOPS.length - 1][1];
}

/* ---------- map / boot ---------- */
let map;
let BLD_LAYER = 'buildings-3d'; // clickable building layer (see boot)
const ocv = document.createElement('canvas');
ocv.width = GRID;
ocv.height = GRID;
const octx = ocv.getContext('2d');
let overlayAdded = false;
let firstSymbolId;

function boot() {
  map = new maplibregl.Map({
    container: 'map',
    style: `https://api.maptiler.com/maps/streets-v2/style.json?key=${KEY}`,
    center: state.pivot,
    zoom: 14,
    pitch: 0,
    maxPitch: 85,
    attributionControl: { compact: true },
  });
  // compass dial and zoom +/- are our own controls (top right, see index.html)
  map.touchZoomRotate.enable();
  map.dragRotate.enable();

  map.on('error', (e) => {
    const msg = (e && e.error && e.error.message) || '';
    if (/401|403|key/i.test(msg)) setHint('MapTiler request rejected (key / origin)');
  });

  map.on('load', () => {
    // bare-earth DEM (AWS Terrarium, USGS 3DEP in the US). Not MapTiler's
    // terrain-rgb-v2: that one is a surface model with tall buildings baked
    // in (lower Manhattan shows as a ~120 m "hill").
    map.addSource('terrain-dem', {
      type: 'raster-dem',
      tiles: ['https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png'],
      encoding: 'terrarium',
      tileSize: 256,
      maxzoom: 15,
      attribution: '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank">Terrain: Mapzen/AWS (USGS 3DEP, SRTM…)</a>',
    });
    map.setTerrain({ source: 'terrain-dem', exaggeration: 1 });
    // pale bluish-gray sky (seen when tilted in 3D)
    map.setSky({
      'sky-color': '#c3ccd6',
      'horizon-color': '#dfe4ea',
      'fog-color': '#dfe4ea',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.6,
      'fog-ground-blend': 0.9,
    });

    const layers = map.getStyle().layers;
    firstSymbolId = (layers.find((l) => l.type === 'symbol') || {}).id;
    // put the topo wash below roads/labels so the basemap stays legible
    const elevBefore = (layers.find(
      (l) => l.type === 'line' || l.type === 'symbol' || /road|bridge|tunnel/.test(l.id)
    ) || {}).id;

    map.addSource('elev', {
      type: 'image',
      url: TRANSPARENT_PNG,
      coordinates: bboxCoords(map.getBounds()),
    });
    map.addLayer(
      {
        id: 'elev-layer',
        type: 'raster',
        source: 'elev',
        paint: { 'raster-opacity': ELEV_OPACITY, 'raster-resampling': 'linear' },
      },
      elevBefore
    );
    overlayAdded = true;

    // the building source is named differently across MapTiler styles
    // (streets-v2 calls it maptiler_planet); fall back to any vector source
    const styleSrcs = map.getStyle().sources;
    const bsrc =
      ['openmaptiles', 'maptiler_planet'].find((id) => styleSrcs[id]) ||
      Object.keys(styleSrcs).find((id) => styleSrcs[id].type === 'vector');
    // tap-a-building uses the style's own 3D building layer if it has one
    // (keeps its look, and sectors stay visible); else we add our own, 3D only
    const styleBld = layers.find((l) => l.type === 'fill-extrusion');
    if (styleBld) BLD_LAYER = styleBld.id;
    else if (bsrc) {
      map.addLayer(
        {
          id: 'buildings-3d',
          type: 'fill-extrusion',
          source: bsrc,
          'source-layer': 'building',
          minzoom: 14,
          layout: { visibility: 'none' },
          paint: {
            'fill-extrusion-color': [
              'interpolate',
              ['linear'],
              ['coalesce', ['get', 'render_height'], ['get', 'height'], 10],
              0, '#d7d3cc',
              60, '#b8b0a4',
              180, '#8f857a',
            ],
            'fill-extrusion-height': ['coalesce', ['get', 'render_height'], ['get', 'height'], 6],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0],
            'fill-extrusion-opacity': 0.85,
          },
        },
        firstSymbolId
      );
    }

    map.addSource('sectors', { type: 'geojson', data: emptyFC() });
    map.addLayer({
      id: 'sector-fill',
      type: 'fill',
      source: 'sectors',
      filter: ['==', ['get', 'kind'], 'sector'],
      paint: { 'fill-color': '#12131a', 'fill-opacity': 0.55 },
    });
    map.addLayer({
      id: 'sector-outline',
      type: 'line',
      source: 'sectors',
      filter: ['==', ['get', 'kind'], 'sector'],
      paint: { 'line-color': '#000', 'line-opacity': 0.35, 'line-width': 1 },
    });
    map.addLayer({
      id: 'ray-line',
      type: 'line',
      source: 'sectors',
      filter: ['==', ['get', 'kind'], 'edge'],
      paint: { 'line-color': '#1f6feb', 'line-width': 1.5, 'line-dasharray': [2, 2] },
    });
    map.addLayer({
      id: 'soloray-hit',
      type: 'line',
      source: 'sectors',
      filter: ['==', ['get', 'kind'], 'ray'],
      paint: { 'line-color': '#000', 'line-opacity': 0.01, 'line-width': 16 },
    });
    map.addLayer({
      id: 'soloray-line',
      type: 'line',
      source: 'sectors',
      filter: ['==', ['get', 'kind'], 'ray'],
      paint: {
        'line-color': '#1f6feb',
        'line-width': ['case', ['==', ['get', 'sel'], true], 3.5, 1.8],
      },
    });
    map.addLayer({
      id: 'ray-label',
      type: 'symbol',
      source: 'sectors',
      filter: ['match', ['get', 'kind'], ['edge', 'ray'], true, false],
      layout: {
        visibility: state.labels ? 'visible' : 'none',
        'symbol-placement': 'line-center',
        'text-field': ['get', 'label'],
        'text-size': 12,
        'text-offset': [0, -0.8],
      },
      paint: { 'text-color': '#0b3d91', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
    });

    // sun / moon direction rays
    map.addSource('sky', { type: 'geojson', data: emptyFC() });
    map.addLayer({
      id: 'sky-line',
      type: 'line',
      source: 'sky',
      paint: {
        'line-color': ['match', ['get', 'body'], 'sun', '#f59e0b', '#8fb0d8'],
        'line-width': 2.5,
        'line-opacity': ['case', ['get', 'up'], 0.95, 0.3],
      },
    });
    map.addLayer({
      id: 'sky-label',
      type: 'symbol',
      source: 'sky',
      layout: {
        'symbol-placement': 'line-center',
        'text-field': ['get', 'label'],
        'text-size': 12,
        'text-offset': [0, -0.8],
      },
      paint: {
        'text-color': ['match', ['get', 'body'], 'sun', '#b45309', '#3a5f8a'],
        'text-halo-color': '#fff',
        'text-halo-width': 1.5,
      },
    });
    // picked-building highlight (persists across the 3D <-> 2D toggle)
    map.addSource('pick', { type: 'geojson', data: emptyFC() });
    map.addLayer({
      id: 'pick-fill',
      type: 'fill',
      source: 'pick',
      paint: { 'fill-color': '#f59e0b', 'fill-opacity': 0.35 },
    });
    map.addLayer({
      id: 'pick-line',
      type: 'line',
      source: 'pick',
      paint: { 'line-color': '#d97706', 'line-width': 2.5 },
    });

    // live bearing readout shown while dragging a ray/edge tip
    map.addSource('drag-angle', { type: 'geojson', data: emptyFC() });
    map.addLayer({
      id: 'drag-angle-label',
      type: 'symbol',
      source: 'drag-angle',
      layout: {
        'text-field': ['get', 'label'],
        'text-size': 15,
        'text-rotation-alignment': 'viewport', // always horizontal, never follows the line
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: {
        'text-color': '#0b3d91',
        'text-halo-color': '#fff',
        'text-halo-width': 2,
      },
    });

    $('btn-labels').classList.toggle('on', state.labels);
    $('btn-sky').classList.toggle('on', state.sky);

    render();
    scheduleOverlay(60);
    updateSky();
    setInterval(updateSky, 60000);
    restoreView();
  });

  map.on('moveend', () => scheduleOverlay());
  map.on('moveend', () => {
    anchoring = false;
    save();
  });
  map.on('move', updateCompassFace);
  updateCompassFace();
  // drag-rotate orbits the ray bearing around the fixed viewpoint
  map.on('rotateend', () => {
    if (!orbit || anchoring) return;
    const newAz = (map.getBearing() - (facing === 1 ? 180 : 0) + 720) % 360;
    if (Math.abs(((newAz - az3d + 540) % 360) - 180) < 0.5) return; // no real change
    az3d = newAz;
    anchor3d(false);
  });
  // wheel travels along the ray instead of zooming (stay at a constant scale);
  // travel may go negative to fly past the viewpoint. Finely stepped, so
  // forward/back motion stays slow and controllable.
  map.getContainer().addEventListener(
    'wheel',
    (e) => {
      if (!orbit) return;
      e.preventDefault();
      const step = Math.sign(e.deltaY || 1) * Math.max(10, Math.abs(travel) * 0.05);
      travel = clamp(travel + step, -TRAVEL_MAX, TRAVEL_MAX);
      anchor3d(false);
    },
    { passive: false }
  );
  // click-drag to look around while locked in 3D (see sceneDrag* above)
  map.getContainer().addEventListener('mousedown', sceneDragBegin);
  map.getContainer().addEventListener('touchstart', sceneDragBegin, { passive: true });
  window.addEventListener('mousemove', sceneDragMove);
  window.addEventListener('touchmove', sceneDragMove, { passive: false });
  window.addEventListener('mouseup', sceneDragEnd);
  window.addEventListener('touchend', sceneDragEnd);
  map.on('idle', () => {
    if (!overlayReadyOnce) scheduleOverlay(50);
  });

  map.on('click', onMapClick);
  map.on('click', 'sector-fill', (e) => {
    e.originalEvent._hit = true;
    select(e.features[0].properties.id);
  });
  map.on('click', 'soloray-hit', (e) => {
    e.originalEvent._hit = true;
    select(e.features[0].properties.id);
  });
  // BLD_LAYER is only known once the style loads, so resolve it per click
  map.on('click', (e) => {
    if (!map.getLayer(BLD_LAYER)) return;
    const hits = map.queryRenderedFeatures(e.point, { layers: [BLD_LAYER] });
    if (!hits.length) return;
    e.features = hits;
    e.originalEvent._hit = true;
    setPick(e.features[0].geometry, e.lngLat);
    const p = e.features[0].properties;
    const h = p.render_height ?? p.height;
    const lv = p.levels ?? p['building:levels'];
    const base = p.render_min_height ?? p.min_height;
    const meta = [];
    if (h != null) meta.push(`Height <b>${(+h).toFixed(1)} m</b>`);
    if (lv != null) meta.push(`${lv} levels`);
    if (base) meta.push(`base ${base} m`);

    const render = (addr) => {
      const rows = [];
      if (p.name) rows.push(`<b>${p.name}</b>`);
      rows.push(addr);
      if (meta.length) rows.push(`<span style="color:#666">${meta.join(' · ')}</span>`);
      popup.setHTML(rows.join('<br>'));
    };
    const popup = new maplibregl.Popup({ closeButton: true })
      .setLngLat(e.lngLat)
      .setHTML('<i>looking up address…</i>')
      .addTo(map);
    reverseGeocode(e.lngLat.lng, e.lngLat.lat)
      .then((addr) => render(addr || '<i>address unavailable</i>'))
      .catch(() => render('<i>address unavailable</i>'));
  });
  let overBld = false;
  map.on('mousemove', (e) => {
    if (!map.getLayer(BLD_LAYER)) return;
    const over = map.queryRenderedFeatures(e.point, { layers: [BLD_LAYER] }).length > 0;
    if (over === overBld) return;
    overBld = over;
    map.getCanvas().style.cursor = over ? 'pointer' : '';
  });
  for (const lyr of ['sector-fill', 'soloray-hit']) {
    map.on('mouseenter', lyr, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', lyr, () => (map.getCanvas().style.cursor = ''));
  }
}

/* ---------- interaction modes ---------- */
let mode = null; // null | 'add-a' | 'add-b' | 'ray'
let pendingA = null;
let selectedId = null;

$('btn-add').onclick = () => {
  mode = 'add-a';
  pendingA = null;
  setActiveTool('btn-add');
  setHint('Tap the first edge of the sector');
};
$('btn-ray').onclick = () => {
  mode = 'ray';
  setActiveTool('btn-ray');
  setHint('Tap a point to aim the ray');
};
function setActiveTool(id) {
  for (const b of ['btn-add', 'btn-ray']) $(b).classList.toggle('on', b === id);
}
function clearTool() {
  setActiveTool(null);
  mode = null;
  pendingA = null;
  clearHint();
}

function onMapClick(e) {
  const ll = [e.lngLat.lng, e.lngLat.lat];

  if (mode === 'pick-pivot') {
    clearTool();
    setPivot(ll, null);
    openLocPanel();
    reverseGeocode(ll[0], ll[1])
      .then((name) => {
        if (name && state.pivot[0] === ll[0] && state.pivot[1] === ll[1]) {
          state.pivotLabel = name;
          updateLocPanel();
          save();
        }
      })
      .catch(() => {});
    return;
  }

  if (mode === 'ray') {
    snapshot();
    state.rays.push({ id: uid(), p: ll });
    clearTool();
    render();
    return;
  }
  if (mode === 'add-a') {
    pendingA = ll;
    mode = 'add-b';
    setHint('Tap the second edge');
    return;
  }
  if (mode === 'add-b') {
    snapshot();
    state.sectors.push({ id: uid(), a: pendingA, b: ll, flipped: false });
    clearTool();
    render();
    return;
  }
  setTimeout(() => {
    if (!e.originalEvent._hit) {
      deselect();
      clearPick();
    }
  }, 0);
}

// picked-building highlight: footprint fill/outline (visible in 2D) + a marker
// pinned at the click point (visible in both 2D and 3D). Single selection.
let pickMarker = null;
function setPick(geometry, lngLat) {
  if (!map || !map.getSource('pick')) return;
  map.getSource('pick').setData({ type: 'Feature', properties: {}, geometry });
  if (pickMarker) pickMarker.remove();
  pickMarker = new maplibregl.Marker({ color: '#d97706' }).setLngLat(lngLat).addTo(map);
}
function clearPick() {
  if (map && map.getSource('pick')) map.getSource('pick').setData(emptyFC());
  if (pickMarker) {
    pickMarker.remove();
    pickMarker = null;
  }
}

/* ---------- selection ---------- */
function findSel() {
  const si = state.sectors.findIndex((s) => s.id === selectedId);
  if (si >= 0) return { kind: 'sector', obj: state.sectors[si], idx: si };
  const ri = state.rays.findIndex((r) => r.id === selectedId);
  if (ri >= 0) return { kind: 'ray', obj: state.rays[ri], idx: ri };
  return null;
}
function select(id) {
  selectedId = id;
  const sel = findSel();
  if (!sel) return;
  if (sel.kind === 'sector') {
    map.setPaintProperty('sector-fill', 'fill-opacity', [
      'case',
      ['==', ['get', 'id'], ['literal', id]],
      0.72,
      0.5,
    ]);
    $('btn-flip').hidden = false;
    $('sel-info').textContent = `sector ${sel.idx + 1} · ${wedgeWidth(sel.obj).toFixed(2)}°`;
  } else {
    map.setPaintProperty('sector-fill', 'fill-opacity', 0.55);
    $('btn-flip').hidden = true;
    $('sel-info').textContent = `ray ${sel.idx + 1} · ${bearing(state.pivot, sel.obj.p).toFixed(2)}°`;
  }
  $('selbar').hidden = false;
  drawGeom();
  refreshMarkers();
}
function deselect() {
  selectedId = null;
  if (map && map.getLayer('sector-fill'))
    map.setPaintProperty('sector-fill', 'fill-opacity', 0.55);
  $('selbar').hidden = true;
  if (map) {
    drawGeom();
    refreshMarkers();
  }
}
function deleteSelected() {
  if (!selectedId) return;
  snapshot();
  state.sectors = state.sectors.filter((s) => s.id !== selectedId);
  state.rays = state.rays.filter((r) => r.id !== selectedId);
  deselect();
  render();
}
$('btn-del').onclick = deleteSelected;
$('btn-flip').onclick = () => {
  const sel = findSel();
  if (!sel || sel.kind !== 'sector') return;
  snapshot();
  sel.obj.flipped = !sel.obj.flipped;
  render();
  select(sel.obj.id);
};

/* ---------- toolbar ---------- */
$('btn-undo').onclick = undo;

$('btn-labels').onclick = () => {
  snapshot();
  state.labels = !state.labels;
  $('btn-labels').classList.toggle('on', state.labels);
  map.setLayoutProperty('ray-label', 'visibility', state.labels ? 'visible' : 'none');
  save();
};

$('btn-sky').onclick = () => {
  state.sky = !state.sky;
  $('btn-sky').classList.toggle('on', state.sky);
  updateSky();
  save();
};
// rays from the viewpoint toward the sun and moon, for the current time
function updateSky() {
  if (!map || !map.getSource('sky')) return;
  if (!state.sky || typeof SunCalc === 'undefined') {
    map.getSource('sky').setData(emptyFC());
    return;
  }
  const [lng, lat] = state.pivot;
  const now = new Date();
  const bodies = [
    { body: 'sun', glyph: '☀', pos: SunCalc.getPosition(now, lat, lng) },
    { body: 'moon', glyph: '☾', pos: SunCalc.getMoonPosition(now, lat, lng) },
  ];
  const feats = bodies.map(({ body, glyph, pos }) => {
    const brng = (pos.azimuth * 180) / Math.PI + 180; // SunCalc: 0 = south, +west
    const altDeg = (pos.altitude * 180) / Math.PI;
    const up = altDeg > 0;
    return {
      type: 'Feature',
      properties: {
        body,
        up,
        label: `${glyph} ${(((brng % 360) + 360) % 360).toFixed(2)}° · alt ${altDeg.toFixed(2)}°`,
      },
      geometry: {
        type: 'LineString',
        coordinates: [state.pivot.slice(), destination(state.pivot, brng, WEDGE_RADIUS_M)],
      },
    };
  });
  map.getSource('sky').setData({ type: 'FeatureCollection', features: feats });
}

/* 3D flythrough locked to the fixed viewpoint.
   The camera looks at a point that sits `travel` meters out from the viewpoint
   along bearing `az3d`, facing back toward the viewpoint, at a fixed zoom/pitch.
   So the apparent scale of buildings stays constant however far `travel` is
   pulled out — you can still read individual buildings far from the center.
   Drag-rotate / ←→ swing `az3d` around the viewpoint; wheel / ↑↓ change `travel`. */
let orbit = false;
let anchoring = false;
let az3d = 0; // ray bearing out from the viewpoint
let travel = 500; // meters along the ray to the look-at point (may be negative)
let facing = 1; // 1 = look back toward the viewpoint, -1 = look outward (viewpoint at your back)
let pitch3d = 72; // [ / ] keys
let zoom3d = 16.5; // - / = keys
const TRAVEL_MAX = WEDGE_RADIUS_M;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

$('btn-3d').onclick = () => {
  orbit = !orbit;
  $('btn-3d').classList.toggle('on', orbit);
  if (map.getLayer('buildings-3d'))
    map.setLayoutProperty('buildings-3d', 'visibility', orbit ? 'visible' : 'none');
  if (orbit) {
    // keep whatever point is currently centered on screen as the look-at point,
    // so toggling into 3D doesn't jump the view
    const cur = map.getCenter().toArray();
    az3d = ((bearing(state.pivot, cur) % 360) + 360) % 360;
    travel = distance(state.pivot, cur);
    map.dragPan.disable();
    map.dragRotate.disable(); // replaced by our own click-drag look-around
    map.scrollZoom.disable();
    anchor3d(true);
  } else {
    map.dragPan.enable();
    map.dragRotate.enable();
    map.scrollZoom.enable();
    map.easeTo({ pitch: 0, zoom: 15, duration: 400 }); // center point is untouched
  }
};

// click-drag to look around while locked in 3D: horizontal = bearing (az3d),
// vertical = tilt (pitch3d). Forward/back stays on wheel / arrow keys.
let sceneDragging = false;
let sceneDragStart = null;
function scenePointer(e) {
  return e.touches ? e.touches[0] : e;
}
function sceneDragBegin(e) {
  if (!orbit) return;
  if (e.type === 'mousedown' && e.button !== 0) return;
  sceneDragging = true;
  const p = scenePointer(e);
  sceneDragStart = { x: p.clientX, y: p.clientY, az: az3d, pitch: pitch3d };
}
function sceneDragMove(e) {
  if (!sceneDragging) return;
  const p = scenePointer(e);
  const dx = p.clientX - sceneDragStart.x;
  const dy = p.clientY - sceneDragStart.y;
  az3d = (sceneDragStart.az + dx * 0.2 * facing + 720) % 360;
  pitch3d = clamp(sceneDragStart.pitch - dy * 0.15, 0, 85);
  anchor3d(false);
  e.preventDefault();
}
function sceneDragEnd() {
  sceneDragging = false;
}
function anchor3d(animate) {
  if (!orbit || !state.pivot) return;
  const lookAt = destination(state.pivot, az3d, travel);
  anchoring = true;
  map.easeTo({
    center: lookAt,
    bearing: (az3d + (facing === 1 ? 180 : 0)) % 360,
    pitch: pitch3d,
    zoom: zoom3d,
    duration: animate ? 450 : 0,
  });
}

// restore the saved camera position/view on load
function restoreView() {
  viewReady = true;
  const v = state.view;
  if (!v) return;
  if (v.orbit) {
    orbit = true;
    az3d = v.az3d ?? 0;
    travel = v.travel ?? 500;
    facing = v.facing ?? 1;
    pitch3d = v.pitch3d ?? pitch3d;
    zoom3d = v.zoom3d ?? zoom3d;
    $('btn-3d').classList.add('on');
    if (map.getLayer('buildings-3d'))
      map.setLayoutProperty('buildings-3d', 'visibility', 'visible');
    map.dragPan.disable();
    map.dragRotate.disable();
    map.scrollZoom.disable();
    anchor3d(false);
  } else if (Array.isArray(v.center)) {
    map.jumpTo({ center: v.center, zoom: v.zoom, bearing: v.bearing, pitch: v.pitch });
  }
}

window.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea') return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
    e.preventDefault();
    deleteSelected();
  } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    undo();
  } else if (e.key === 'Escape') {
    clearTool();
    deselect();
    closeLocPanel();
  } else if (orbit && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    // step grows with how far out the camera is: (D miles / 1.5) * base
    const miles = Math.abs(travel) / 1609.344;
    const step = clamp(1.6 * (miles / 1.5), 0.05, 30);
    const dir = e.key === 'ArrowLeft' ? -1 : 1;
    az3d = (az3d + dir * step * facing + 360) % 360;
    anchor3d(true);
  } else if (orbit && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    const d = (e.key === 'ArrowUp' ? 1 : -1) * Math.max(10, Math.abs(travel) * 0.06);
    travel = clamp(travel + d, -TRAVEL_MAX, TRAVEL_MAX);
    anchor3d(true);
  } else if (orbit && (e.key === 'f' || e.key === 'F')) {
    e.preventDefault();
    facing = -facing; // spin 180°: toward the viewpoint <-> outward
    anchor3d(true);
  } else if (orbit && (e.key === '[' || e.key === ']')) {
    e.preventDefault();
    pitch3d = clamp(pitch3d + (e.key === '[' ? -0.8 : 0.8), 0, 85);
    anchor3d(true);
  } else if (orbit && (e.key === '-' || e.key === '_' || e.key === '=' || e.key === '+')) {
    e.preventDefault();
    zoom3d = clamp(zoom3d + (e.key === '-' || e.key === '_' ? -0.5 : 0.5), 12, 20);
    anchor3d(true);
  }
});

/* ---------- zoom +/- (in 3D they step the locked camera's zoom) ---------- */
function zoomStep(dir) {
  if (orbit) {
    zoom3d = clamp(zoom3d + dir * 0.5, 12, 20);
    anchor3d(true);
  } else map.zoomTo(map.getZoom() + dir, { duration: 250 });
}
$('btn-zin').onclick = () => zoomStep(1);
$('btn-zout').onclick = () => zoomStep(-1);

/* ---------- compass dial ---------- */
// Drag the ring to set bearing directly (absolute, not relative — pointer angle
// from the dial center becomes the bearing); tap the center button for north.
// Works both in plain 2D and while locked in 3D (routes through az3d there).
const compassRing = $('compass-ring');
const compassFace = $('compass-face');
let compassDragging = false;
function ringBearing(clientX, clientY) {
  const r = compassRing.getBoundingClientRect();
  const dx = clientX - (r.left + r.width / 2);
  const dy = clientY - (r.top + r.height / 2);
  return (((Math.atan2(dx, -dy) * 180) / Math.PI) + 360) % 360;
}
function setViewBearing(brng, animate) {
  if (!map) return;
  if (orbit) {
    az3d = (brng - (facing === 1 ? 180 : 0) + 720) % 360;
    anchor3d(animate);
  } else if (animate) {
    map.easeTo({ bearing: brng, duration: 300 });
  } else {
    map.jumpTo({ bearing: brng });
  }
}
function updateCompassFace() {
  if (map) compassFace.style.transform = `rotate(${-map.getBearing()}deg)`;
}
function compassPointer(e) {
  return e.touches ? e.touches[0] : e;
}
compassRing.addEventListener('mousedown', (e) => {
  if (e.target.closest('#btn-north')) return;
  compassDragging = true;
  setViewBearing(ringBearing(e.clientX, e.clientY), false);
});
compassRing.addEventListener(
  'touchstart',
  (e) => {
    if (e.target.closest('#btn-north')) return;
    compassDragging = true;
    const p = compassPointer(e);
    setViewBearing(ringBearing(p.clientX, p.clientY), false);
  },
  { passive: true }
);
window.addEventListener('mousemove', (e) => {
  if (!compassDragging) return;
  setViewBearing(ringBearing(e.clientX, e.clientY), false);
});
window.addEventListener(
  'touchmove',
  (e) => {
    if (!compassDragging) return;
    const p = compassPointer(e);
    setViewBearing(ringBearing(p.clientX, p.clientY), false);
  },
  { passive: true }
);
window.addEventListener('mouseup', () => (compassDragging = false));
window.addEventListener('touchend', () => (compassDragging = false));
$('btn-north').onclick = (e) => {
  e.stopPropagation();
  setViewBearing(0, true);
};

/* ---------- geometry ---------- */
function emptyFC() {
  return { type: 'FeatureCollection', features: [] };
}
function sweepDelta(s) {
  const b1 = bearing(state.pivot, s.a);
  const b2 = bearing(state.pivot, s.b);
  let delta = ((b2 - b1 + 540) % 360) - 180; // minor arc, signed
  if (s.flipped) delta = delta > 0 ? delta - 360 : delta + 360;
  return { b1, delta };
}
function wedgeWidth(s) {
  return Math.abs(sweepDelta(s).delta);
}
function wedgeFeature(s) {
  const { b1, delta } = sweepDelta(s);
  const steps = Math.max(2, Math.ceil(Math.abs(delta) / 2));
  const coords = [state.pivot.slice()];
  for (let i = 0; i <= steps; i++)
    coords.push(destination(state.pivot, b1 + (delta * i) / steps, WEDGE_RADIUS_M));
  coords.push(state.pivot.slice());
  return {
    type: 'Feature',
    properties: { id: s.id, kind: 'sector' },
    geometry: { type: 'Polygon', coordinates: [coords] },
  };
}
function edgeFeatures(s) {
  return [s.a, s.b].map((tip) => {
    const brng = bearing(state.pivot, tip);
    return {
      type: 'Feature',
      properties: { id: s.id, kind: 'edge', brng, label: `${brng.toFixed(2)}°` },
      geometry: {
        type: 'LineString',
        coordinates: [state.pivot.slice(), destination(state.pivot, brng, WEDGE_RADIUS_M)],
      },
    };
  });
}
function rayFeature(r) {
  const brng = bearing(state.pivot, r.p);
  return {
    type: 'Feature',
    properties: {
      id: r.id,
      kind: 'ray',
      brng,
      label: `${brng.toFixed(2)}°`,
      sel: r.id === selectedId,
    },
    geometry: {
      type: 'LineString',
      coordinates: [state.pivot.slice(), destination(state.pivot, brng, WEDGE_RADIUS_M)],
    },
  };
}
function geomFC() {
  const feats = [];
  if (state.pivot) {
    for (const s of state.sectors) {
      feats.push(wedgeFeature(s));
      feats.push(...edgeFeatures(s));
    }
    for (const r of state.rays) feats.push(rayFeature(r));
  }
  return { type: 'FeatureCollection', features: feats };
}
function drawGeom() {
  if (map && map.getSource('sectors')) map.getSource('sectors').setData(geomFC());
}
function render() {
  drawGeom();
  refreshMarkers();
  save();
}

/* ---------- draggable handles ---------- */
let pivotMarker = null;
let tipMarkers = []; // [{id, markers:[m,m]}]  for sectors
let rayMarkers = []; // [{id, marker}]          for solo rays

function makeEl(cls) {
  const d = document.createElement('div');
  d.className = cls;
  return d;
}
function showDragAngle(tip) {
  if (!map || !map.getSource('drag-angle')) return;
  const brng = ((bearing(state.pivot, tip) % 360) + 360) % 360;
  const mid = [(state.pivot[0] + tip[0]) / 2, (state.pivot[1] + tip[1]) / 2];
  map.getSource('drag-angle').setData({
    type: 'Feature',
    properties: { label: `${brng.toFixed(2)}°` },
    geometry: { type: 'Point', coordinates: mid },
  });
}
function clearDragAngle() {
  if (map && map.getSource('drag-angle')) map.getSource('drag-angle').setData(emptyFC());
}

function refreshMarkers() {
  if (!map) return;

  if (state.pivot && !pivotMarker) {
    // viewpoint — not draggable; tap it for the location panel
    const el = makeEl('pivot-handle');
    el.dataset.tip = 'The viewpoint. Click it to change location or save a default.';
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      ev._hit = true;
      toggleLocPanel();
    });
    pivotMarker = new maplibregl.Marker({ element: el }).setLngLat(state.pivot).addTo(map);
  } else if (pivotMarker) {
    pivotMarker.setLngLat(state.pivot);
  }

  // sector tip handles
  const sids = state.sectors.map((s) => s.id).join(',');
  if (tipMarkers.map((t) => t.id).join(',') !== sids) {
    tipMarkers.forEach((t) => t.markers.forEach((m) => m.remove()));
    tipMarkers = state.sectors.map((s) => ({
      id: s.id,
      markers: ['a', 'b'].map((key) => {
        const m = new maplibregl.Marker({ element: makeEl('tip-handle'), draggable: true })
          .setLngLat(s[key])
          .addTo(map);
        m.on('dragstart', () => snapshot());
        m.on('drag', () => {
          const l = m.getLngLat();
          s[key] = [l.lng, l.lat];
          drawGeom();
          showDragAngle(s[key]);
        });
        m.on('dragend', () => {
          clearDragAngle();
          render();
          if (selectedId === s.id) select(s.id);
        });
        return m;
      }),
    }));
  } else {
    tipMarkers.forEach((t) => {
      const s = state.sectors.find((x) => x.id === t.id);
      t.markers[0].setLngLat(s.a);
      t.markers[1].setLngLat(s.b);
    });
  }

  // solo ray tip handles
  const rids = state.rays.map((r) => r.id).join(',');
  if (rayMarkers.map((t) => t.id).join(',') !== rids) {
    rayMarkers.forEach((t) => t.marker.remove());
    rayMarkers = state.rays.map((r) => {
      const m = new maplibregl.Marker({ element: makeEl('tip-handle'), draggable: true })
        .setLngLat(r.p)
        .addTo(map);
      m.on('dragstart', () => snapshot());
      m.on('drag', () => {
        const l = m.getLngLat();
        r.p = [l.lng, l.lat];
        drawGeom();
        showDragAngle(r.p);
      });
      m.on('dragend', () => {
        clearDragAngle();
        render();
        if (selectedId === r.id) select(r.id);
      });
      return { id: r.id, marker: m };
    });
  } else {
    rayMarkers.forEach((t) => t.marker.setLngLat(state.rays.find((x) => x.id === t.id).p));
  }

  // handles only show for the selected sector/ray, to cut clutter
  tipMarkers.forEach((t) =>
    t.markers.forEach((m) => {
      const el = m.getElement();
      el.classList.toggle('sel', t.id === selectedId);
      el.style.visibility = t.id === selectedId ? 'visible' : 'hidden';
    })
  );
  rayMarkers.forEach((t) => {
    const el = t.marker.getElement();
    el.classList.toggle('sel', t.id === selectedId);
    el.style.visibility = t.id === selectedId ? 'visible' : 'hidden';
  });
}

/* ---------- elevation overlay ---------- */
let ovTimer = null;
let overlayReadyOnce = false;
function scheduleOverlay(ms = 180) {
  clearTimeout(ovTimer);
  ovTimer = setTimeout(updateOverlay, ms);
}
function bboxCoords(b) {
  const w = b.getWest(),
    e = b.getEast(),
    n = b.getNorth(),
    s = b.getSouth();
  return [
    [w, n],
    [e, n],
    [e, s],
    [w, s],
  ];
}
function niceRound(v) {
  return Math.abs(v) >= 100 ? Math.round(v / 10) * 10 : Math.round(v);
}
function updateOverlay() {
  if (!map || !overlayAdded || !map.terrain) return;
  const b = map.getBounds();
  const w = b.getWest(),
    e = b.getEast(),
    n = b.getNorth(),
    s = b.getSouth();

  const elev = new Float32Array(GRID * GRID);
  let mn = Infinity,
    mx = -Infinity,
    got = 0;
  for (let j = 0; j < GRID; j++) {
    const lat = n - ((n - s) * (j + 0.5)) / GRID;
    for (let i = 0; i < GRID; i++) {
      const lng = w + ((e - w) * (i + 0.5)) / GRID;
      const v = map.queryTerrainElevation([lng, lat]);
      elev[j * GRID + i] = v == null ? NaN : v;
      if (v != null) {
        got++;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
    }
  }
  if (got < GRID * GRID * 0.3) {
    scheduleOverlay(500);
    return;
  }
  overlayReadyOnce = true;
  if (mx - mn < 1) mx = mn + 1;

  const img = octx.createImageData(GRID, GRID);
  for (let k = 0; k < GRID * GRID; k++) {
    const val = elev[k];
    if (isNaN(val)) {
      img.data[k * 4 + 3] = 0;
      continue;
    }
    const c = ramp((val - mn) / (mx - mn));
    img.data[k * 4] = c[0];
    img.data[k * 4 + 1] = c[1];
    img.data[k * 4 + 2] = c[2];
    img.data[k * 4 + 3] = 255;
  }
  octx.putImageData(img, 0, 0);

  map.getSource('elev').updateImage({ url: ocv.toDataURL(), coordinates: bboxCoords(b) });

  $('lg-min').textContent = niceRound(mn);
  $('lg-mid').textContent = niceRound((mn + mx) / 2);
  $('lg-max').textContent = niceRound(mx);
  $('lg-range').textContent = niceRound(mx - mn);
}

/* ---------- location panel (tap the viewpoint) ---------- */
const fmtLL = (p) => `${p[1].toFixed(5)}, ${p[0].toFixed(5)}`;
function lpMsg(t) {
  $('lp-msg').textContent = t || '';
}
function updateLocPanel() {
  if (!state.pivot) return;
  $('lp-label').textContent = state.pivotLabel || 'Unnamed spot';
  $('lp-coords').textContent = fmtLL(state.pivot);
}
function openLocPanel() {
  updateLocPanel();
  $('locpanel').hidden = false;
}
function closeLocPanel() {
  $('locpanel').hidden = true;
  $('lp-results').innerHTML = '';
  lpMsg('');
}
function toggleLocPanel() {
  if ($('locpanel').hidden) openLocPanel();
  else closeLocPanel();
}

// move the viewpoint; sectors/rays are absolute points, so offer to clear them
function setPivot(ll, label) {
  const drawn = state.sectors.length + state.rays.length;
  let clear = false;
  if (drawn && distance(state.pivot, ll) > 30)
    clear = confirm(
      `Clear the ${drawn} sector${drawn === 1 ? '' : 's'}/rays drawn from the old viewpoint?\n(Cancel keeps them. Undo works either way.)`
    );
  snapshot();
  state.pivot = ll;
  state.pivotLabel = label || null;
  if (clear) {
    deselect();
    state.sectors = [];
    state.rays = [];
  }
  clearPick();
  if (orbit) anchor3d(true);
  else map.flyTo({ center: ll, zoom: Math.max(map.getZoom(), 15), duration: 900 });
  render();
  updateSky();
  updateLocPanel();
}

async function geocodeSearch(q) {
  const near = state.pivot ? `&proximity=${state.pivot[0]},${state.pivot[1]}` : '';
  const r = await fetch(
    `https://api.maptiler.com/geocoding/${encodeURIComponent(q)}.json?key=${KEY}&limit=6${near}`
  );
  if (!r.ok) throw new Error(`geocoding ${r.status}`);
  return ((await r.json()).features || []).map((f) => ({
    pivot: f.center,
    label: f.place_name || f.text,
  }));
}

$('lp-form').onsubmit = async (e) => {
  e.preventDefault();
  const q = $('lp-q').value.trim();
  const ul = $('lp-results');
  ul.innerHTML = '';
  if (!q) return;
  // "lat, lng" goes straight there
  const m = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (m) {
    const lat = +m[1],
      lng = +m[2];
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      lpMsg('');
      setPivot([lng, lat], null);
      reverseGeocode(lng, lat)
        .then((name) => {
          if (name) {
            state.pivotLabel = name;
            updateLocPanel();
            save();
          }
        })
        .catch(() => {});
      return;
    }
  }
  lpMsg('Searching…');
  try {
    const hits = await geocodeSearch(q);
    lpMsg(hits.length ? '' : 'No matches.');
    for (const h of hits) {
      const li = document.createElement('li');
      li.textContent = h.label;
      li.onclick = () => {
        ul.innerHTML = '';
        $('lp-q').value = '';
        setPivot(h.pivot, h.label);
      };
      ul.appendChild(li);
    }
  } catch (err) {
    lpMsg('Search failed.');
  }
};
$('lp-here').onclick = () => {
  if (!navigator.geolocation) return lpMsg('Location not available in this browser.');
  lpMsg('Locating…');
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const ll = [pos.coords.longitude, pos.coords.latitude];
      lpMsg(`Located (±${Math.round(pos.coords.accuracy)} m)`);
      setPivot(ll, null);
      const name = await reverseGeocode(ll[0], ll[1]).catch(() => null);
      if (name) {
        state.pivotLabel = name;
        updateLocPanel();
        save();
      }
    },
    (err) => lpMsg(err.code === 1 ? 'Location permission denied.' : 'Could not get location.'),
    { enableHighAccuracy: true, timeout: 15000 }
  );
};
$('lp-pick').onclick = () => {
  closeLocPanel();
  mode = 'pick-pivot';
  setActiveTool(null);
  setHint('Tap the map to place the viewpoint');
};
// load the whole saved default (or the demo, if none) — undoable
$('lp-default').onclick = async () => {
  const d = (await loadDefault()) || DEMO_STATE;
  snapshot();
  deselect();
  clearPick();
  applySetup(d);
  $('btn-labels').classList.toggle('on', state.labels);
  $('btn-sky').classList.toggle('on', state.sky);
  if (map.getLayer('ray-label'))
    map.setLayoutProperty('ray-label', 'visibility', state.labels ? 'visible' : 'none');
  if (orbit) anchor3d(true);
  else map.flyTo({ center: state.pivot, zoom: Math.max(map.getZoom(), 15), duration: 900 });
  render();
  updateSky();
  updateLocPanel();
  lpMsg(d === DEMO_STATE ? 'No default saved: loaded the demo.' : 'Loaded the default.');
};
$('lp-save').onclick = async () => {
  lpMsg((await saveDefault()) ? 'Saved: viewpoint, sectors, rays and view load every time.' : 'Test mode (?fresh): nothing is saved.');
};
$('lp-close').onclick = closeLocPanel;

/* ---------- hover help: a short panel after 1.6 s on a [data-tip] control ---------- */
const TIP_DELAY = 1600;
const tipEl = document.createElement('div');
tipEl.id = 'tip';
tipEl.hidden = true;
document.body.appendChild(tipEl);
let tipFor = null;
let tipTimer = null;
function hideTip() {
  clearTimeout(tipTimer);
  tipFor = null;
  tipEl.hidden = true;
}
function showTip(t) {
  tipEl.textContent = t.dataset.tip;
  tipEl.hidden = false;
  const r = t.getBoundingClientRect();
  const w = tipEl.offsetWidth,
    h = tipEl.offsetHeight;
  let left, top;
  tipEl.classList.remove('map');
  if (t.closest('#toolbar')) {
    // vertical toolbar on the left: open to the right so it doesn't cover the next button
    left = Math.min(r.right + 8, innerWidth - w - 8);
    top = Math.min(Math.max(8, r.top + r.height / 2 - h / 2), innerHeight - h - 8);
  } else {
    left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
    top = r.bottom + 8 + h < innerHeight ? r.bottom + 8 : Math.max(8, r.top - h - 8);
  }
  tipEl.style.left = `${left}px`;
  tipEl.style.top = `${top}px`;
}
document.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse' || recentTouch()) return;
  const t = e.target.closest && e.target.closest('[data-tip]');
  if (t === tipFor) return;
  hideTip();
  if (!t) return;
  tipFor = t;
  tipTimer = setTimeout(() => showTip(t), TIP_DELAY);
});
document.addEventListener('pointerout', (e) => {
  if (tipFor && !tipFor.contains(e.relatedTarget)) hideTip();
});
document.addEventListener('pointerdown', hideTip, true);
document.addEventListener('keydown', hideTip, true);
let lastTouch = 0;
const recentTouch = () => Date.now() - lastTouch < 1500;
document.addEventListener('touchstart', () => (lastTouch = Date.now()), { capture: true, passive: true });

/* map hover tip: rest the mouse on the bare map and the ways to interact appear
   (2D or 3D set, plus the pending step while adding a sector/ray) */
const K = (k) => `<kbd>${k}</kbd>`;
function mapTipHTML() {
  const pending = {
    'add-a': 'Adding a sector: click the first edge.',
    'add-b': 'Adding a sector: click the second edge.',
    ray: 'Adding a ray: click where it should point.',
    'pick-pivot': 'Click where the viewpoint should go.',
  }[mode];
  const rows = [];
  if (pending) rows.push(`<div class="th">${pending}</div>`, `${K('Esc')} cancels`);
  if (orbit) {
    rows.push(
      '<div class="th">Mouse (3D)</div>',
      'drag: look around (sideways turns, up/down tilts)',
      'wheel: move along the ray, out or back',
      'click a building: name, height, address',
      'click a wedge or ray: select it, drag its handles',
      'click the blue dot: viewpoint & location',
      '<div class="th">Keyboard (3D)</div>',
      `${K('↑')} ${K('↓')} move along the ray · ${K('←')} ${K('→')} turn`,
      `${K('F')} turn around · ${K('[')} ${K(']')} tilt · ${K('−')} ${K('=')} zoom`,
    );
  } else {
    rows.push(
      '<div class="th">Mouse</div>',
      'drag: pan · wheel or double-click: zoom',
      `right-drag or ${K('Ctrl')}-drag: rotate & tilt`,
      'click a wedge or ray: select it, drag its handles',
      'click a building: name, height, address',
      'click the blue dot: viewpoint & location',
      '<div class="th">Keyboard</div>',
      `${K('←')} ${K('↑')} ${K('→')} ${K('↓')} pan · ${K('−')} ${K('=')} zoom`,
      `${K('Shift')} + arrows: rotate & tilt`,
    );
  }
  rows.push(`${K('⌘Z')} undo · ${K('Delete')} remove selected`, `${K('Esc')} cancel / deselect / close panel`);
  return rows.join('<br>').replace(/<br>(<div)/g, '$1').replace(/(<\/div>)<br>/g, '$1');
}
let mapTipTimer = null;
let mapTipOn = false;
function hideMapTip() {
  clearTimeout(mapTipTimer);
  if (mapTipOn) {
    mapTipOn = false;
    if (!tipFor) tipEl.hidden = true;
  }
}
function showMapTip(x, y) {
  if (tipFor) return; // a control's tip wins
  tipEl.innerHTML = mapTipHTML();
  tipEl.classList.add('map');
  tipEl.hidden = false;
  mapTipOn = true;
  const w = tipEl.offsetWidth,
    h = tipEl.offsetHeight;
  tipEl.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - w - 8))}px`;
  tipEl.style.top = `${y + 18 + h < innerHeight ? y + 18 : Math.max(8, y - h - 12)}px`;
}
function wireMapTip() {
  const cv = map.getCanvas();
  cv.addEventListener('pointermove', (e) => {
    hideMapTip();
    if (e.pointerType !== 'mouse' || e.buttons || recentTouch()) return;
    mapTipTimer = setTimeout(() => showMapTip(e.clientX, e.clientY), TIP_DELAY);
  });
  for (const t of ['pointerleave', 'pointerdown', 'wheel']) cv.addEventListener(t, hideMapTip, { passive: true });
  document.addEventListener('keydown', hideMapTip, true);
}

/* ---------- go ---------- */
loadState().then(() => {
  boot();
  wireMapTip();
  if (FRESH) {
    document.title += ' (test)';
    $('app-title').textContent += ' · test mode';
  }
});
