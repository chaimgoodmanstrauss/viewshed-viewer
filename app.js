'use strict';

/* ------------------------------------------------------------------ *
 * Viewshed Sectors
 *   - one fixed viewpoint (click to place, drag to move)
 *   - sectors, each defined by two rays; each ray = viewpoint -> a marked point
 *   - sectors can be created / adjusted / removed, always pivoting on the viewpoint
 *   - auto-scaled hypsometric elevation ramp over the visible frame
 *   - tilt to 3D + tap a building for its height
 * ------------------------------------------------------------------ */

const $ = (id) => document.getElementById(id);
const TRANSPARENT_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAoMBgDTD2qgAAAAASUVORK5CYII=';
const WEDGE_RADIUS_M = 25000;
const GRID = 96;
const STORE_KEY = 'viewshed_state_v1';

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
const uid = () => Math.random().toString(36).slice(2, 9);

/* ---------- state ---------- */
let state = { pivot: null, sectors: [], labels: false, opacity: 70 };
try {
  const raw = localStorage.getItem(STORE_KEY);
  if (raw) state = Object.assign(state, JSON.parse(raw));
} catch (e) {}
const save = () => {
  state.opacity = +$('opacity').value;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch (e) {}
};

/* ---------- API key ---------- */
// MapTiler keys are client-side by design (protect via allowed-origins in the
// MapTiler dashboard). This default can be overridden via the "key" button.
const DEFAULT_KEY = 'x6j3OGZoAQjqIp6jt0YE';
let KEY = DEFAULT_KEY;
try {
  KEY = localStorage.getItem('mt_key') || DEFAULT_KEY;
} catch (e) {}

function openKeyModal() {
  $('keyinput').value = KEY;
  $('keymodal').hidden = false;
  $('keyinput').focus();
}
$('btn-key').onclick = openKeyModal;
$('keycancel').onclick = () => {
  $('keymodal').hidden = true;
};
$('keysave').onclick = () => {
  const v = $('keyinput').value.trim();
  if (!v) return;
  try {
    localStorage.setItem('mt_key', v);
  } catch (e) {}
  $('keymodal').hidden = true;
  if (!window._booted) {
    KEY = v;
    boot();
  } else if (v !== KEY) {
    location.reload();
  }
};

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
const ocv = document.createElement('canvas');
ocv.width = GRID;
ocv.height = GRID;
const octx = ocv.getContext('2d');
let overlayAdded = false;
let firstSymbolId;

function boot() {
  window._booted = true;

  map = new maplibregl.Map({
    container: 'map',
    style: `https://api.maptiler.com/maps/streets-v2/style.json?key=${KEY}`,
    center: state.pivot || [-73.9857, 40.7484],
    zoom: state.pivot ? 14 : 12,
    pitch: 0,
    maxPitch: 75,
    attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
  map.touchZoomRotate.enable();
  map.dragRotate.enable();

  map.on('error', (e) => {
    const msg = (e && e.error && e.error.message) || '';
    if (/401|403|key/i.test(msg)) setHint('MapTiler key rejected — tap “key”');
  });

  map.on('load', () => {
    // terrain (needed for elevation sampling + tilt)
    map.addSource('terrain-dem', {
      type: 'raster-dem',
      url: `https://api.maptiler.com/tiles/terrain-rgb-v2/tiles.json?key=${KEY}`,
      tileSize: 256,
    });
    map.setTerrain({ source: 'terrain-dem', exaggeration: 1 });

    firstSymbolId = (map.getStyle().layers.find((l) => l.type === 'symbol') || {}).id;

    // elevation overlay (image source, redrawn per frame from a canvas)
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
        paint: { 'raster-opacity': state.opacity / 100, 'raster-resampling': 'linear' },
      },
      firstSymbolId
    );
    overlayAdded = true;

    // 3D buildings (hidden until 3D toggled)
    if (map.getSource('openmaptiles')) {
      map.addLayer(
        {
          id: 'buildings-3d',
          type: 'fill-extrusion',
          source: 'openmaptiles',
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

    // sector geometry
    map.addSource('sectors', { type: 'geojson', data: emptyFC() });
    map.addLayer({
      id: 'sector-fill',
      type: 'fill',
      source: 'sectors',
      filter: ['==', ['get', 'kind'], 'sector'],
      paint: {
        'fill-color': '#12131a',
        'fill-opacity': ['case', ['==', ['get', 'id'], ['literal', '']], 0.6, 0.55],
      },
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
      filter: ['==', ['get', 'kind'], 'ray'],
      paint: { 'line-color': '#1f6feb', 'line-width': 1.5, 'line-dasharray': [2, 2] },
    });
    map.addLayer({
      id: 'ray-label',
      type: 'symbol',
      source: 'sectors',
      filter: ['==', ['get', 'kind'], 'ray'],
      layout: {
        visibility: state.labels ? 'visible' : 'none',
        'symbol-placement': 'line-center',
        'text-field': ['concat', ['to-string', ['round', ['get', 'brng']]], '°'],
        'text-size': 12,
        'text-offset': [0, -0.8],
      },
      paint: { 'text-color': '#0b3d91', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
    });

    $('btn-labels').classList.toggle('on', state.labels);

    render();
    scheduleOverlay(60);

    if (!state.pivot) {
      mode = 'pivot';
      setHint('Tap the map to place your viewpoint');
    }
  });

  map.on('moveend', () => scheduleOverlay());
  map.on('idle', () => {
    if (!overlayReadyOnce) scheduleOverlay(50);
  });

  map.on('click', onMapClick);
  map.on('click', 'sector-fill', (e) => {
    e.originalEvent._sectorHit = true;
    select(e.features[0].properties.id);
  });
  map.on('click', 'buildings-3d', (e) => {
    e.originalEvent._sectorHit = true;
    const p = e.features[0].properties;
    const h = p.render_height ?? p.height;
    const rows = [];
    if (p.name) rows.push(`<b>${p.name}</b>`);
    if (h != null) rows.push(`Height: <b>${(+h).toFixed(1)} m</b>`);
    const lv = p.levels ?? p['building:levels'];
    if (lv != null) rows.push(`Levels: ${lv}`);
    const base = p.render_min_height ?? p.min_height;
    if (base) rows.push(`Base: ${base} m`);
    new maplibregl.Popup({ closeButton: true }).setLngLat(e.lngLat).setHTML(rows.join('<br>') || 'building').addTo(map);
  });
  for (const lyr of ['sector-fill', 'buildings-3d']) {
    map.on('mouseenter', lyr, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', lyr, () => (map.getCanvas().style.cursor = ''));
  }
}

/* ---------- interaction modes ---------- */
let mode = null; // null | 'pivot' | 'add-a' | 'add-b'
let pendingA = null;
let selectedId = null;

$('btn-add').onclick = () => {
  if (!state.pivot) {
    mode = 'pivot';
    setHint('Tap the map to place your viewpoint');
    return;
  }
  mode = 'add-a';
  pendingA = null;
  $('btn-add').classList.add('on');
  setHint('Tap the first edge of the sector');
};

function onMapClick(e) {
  const ll = [e.lngLat.lng, e.lngLat.lat];

  if (mode === 'pivot') {
    state.pivot = ll;
    mode = null;
    clearHint();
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
    state.sectors.push({ id: uid(), a: pendingA, b: ll, flipped: false });
    mode = null;
    pendingA = null;
    $('btn-add').classList.remove('on');
    clearHint();
    render();
    return;
  }
  // plain click: deselect unless a feature handler claimed it
  setTimeout(() => {
    if (!e.originalEvent._sectorHit) deselect();
  }, 0);
}

function select(id) {
  selectedId = id;
  const idx = state.sectors.findIndex((s) => s.id === id);
  const s = state.sectors[idx];
  if (!s) return;
  map.setPaintProperty('sector-fill', 'fill-opacity', [
    'case',
    ['==', ['get', 'id'], ['literal', id]],
    0.72,
    0.5,
  ]);
  $('sel-info').textContent = `sector ${idx + 1} · ${Math.round(wedgeWidth(s))}°`;
  $('selbar').hidden = false;
  refreshMarkers();
}
function deselect() {
  selectedId = null;
  if (map.getLayer('sector-fill'))
    map.setPaintProperty('sector-fill', 'fill-opacity', 0.55);
  $('selbar').hidden = true;
  refreshMarkers();
}
$('btn-del').onclick = () => {
  state.sectors = state.sectors.filter((s) => s.id !== selectedId);
  deselect();
  render();
};
$('btn-flip').onclick = () => {
  const s = state.sectors.find((x) => x.id === selectedId);
  if (!s) return;
  s.flipped = !s.flipped;
  render();
  select(s.id);
};

/* ---------- toolbar ---------- */
$('btn-labels').onclick = () => {
  state.labels = !state.labels;
  $('btn-labels').classList.toggle('on', state.labels);
  map.setLayoutProperty('ray-label', 'visibility', state.labels ? 'visible' : 'none');
  save();
};

let is3d = false;
$('btn-3d').onclick = () => {
  is3d = !is3d;
  map.easeTo({ pitch: is3d ? 60 : 0, duration: 500 });
  if (map.getLayer('buildings-3d'))
    map.setLayoutProperty('buildings-3d', 'visibility', is3d ? 'visible' : 'none');
  $('btn-3d').classList.toggle('on', is3d);
};

$('btn-gps').onclick = () => {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const c = [pos.coords.longitude, pos.coords.latitude];
      map.flyTo({ center: c, zoom: 15 });
      if (!state.pivot) {
        state.pivot = c;
        mode = null;
        clearHint();
        render();
      }
    },
    () => setHint('Location unavailable'),
    { enableHighAccuracy: true, timeout: 8000 }
  );
};

$('opacity').value = state.opacity;
$('opacity').oninput = () => {
  if (map && map.getLayer('elev-layer'))
    map.setPaintProperty('elev-layer', 'raster-opacity', +$('opacity').value / 100);
  save();
};

/* ---------- sector geometry ---------- */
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
function rayFeatures(s) {
  return [s.a, s.b].map((tip, idx) => {
    const brng = bearing(state.pivot, tip);
    return {
      type: 'Feature',
      properties: { id: s.id, kind: 'ray', idx, brng },
      geometry: {
        type: 'LineString',
        coordinates: [state.pivot.slice(), destination(state.pivot, brng, WEDGE_RADIUS_M)],
      },
    };
  });
}

function render() {
  if (!map || !map.getSource('sectors')) return;
  const feats = [];
  if (state.pivot) {
    for (const s of state.sectors) {
      feats.push(wedgeFeature(s));
      feats.push(...rayFeatures(s));
    }
  }
  map.getSource('sectors').setData({ type: 'FeatureCollection', features: feats });
  refreshMarkers();
  save();
}

/* ---------- draggable handles ---------- */
let pivotMarker = null;
let tipMarkers = []; // [{id, markers:[m0,m1]}]

function makeEl(cls) {
  const d = document.createElement('div');
  d.className = cls;
  return d;
}
function refreshMarkers() {
  // pivot
  if (state.pivot) {
    if (!pivotMarker) {
      pivotMarker = new maplibregl.Marker({ element: makeEl('pivot-handle'), draggable: true })
        .setLngLat(state.pivot)
        .addTo(map);
      pivotMarker.on('drag', () => {
        const l = pivotMarker.getLngLat();
        state.pivot = [l.lng, l.lat];
        drawGeomOnly();
      });
      pivotMarker.on('dragend', () => render());
    } else {
      pivotMarker.setLngLat(state.pivot);
    }
  }
  // tips — rebuild if the sector set changed
  const ids = state.sectors.map((s) => s.id).join(',');
  if (tipMarkers.map((t) => t.id).join(',') !== ids) {
    tipMarkers.forEach((t) => t.markers.forEach((m) => m.remove()));
    tipMarkers = state.sectors.map((s) => ({
      id: s.id,
      markers: ['a', 'b'].map((key) => {
        const m = new maplibregl.Marker({ element: makeEl('tip-handle'), draggable: true })
          .setLngLat(s[key])
          .addTo(map);
        m.on('drag', () => {
          const l = m.getLngLat();
          s[key] = [l.lng, l.lat];
          drawGeomOnly();
        });
        m.on('dragend', () => {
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
  // highlight selected
  tipMarkers.forEach((t) => {
    t.markers.forEach((m) =>
      m.getElement().classList.toggle('sel', t.id === selectedId)
    );
  });
}
function drawGeomOnly() {
  const feats = [];
  for (const s of state.sectors) {
    feats.push(wedgeFeature(s));
    feats.push(...rayFeatures(s));
  }
  map.getSource('sectors').setData({ type: 'FeatureCollection', features: feats });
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
    scheduleOverlay(500); // DEM tiles still loading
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

/* ---------- go ---------- */
if (!KEY) openKeyModal();
else boot();
