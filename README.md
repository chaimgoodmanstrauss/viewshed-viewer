# Viewshed Sectors

A single-page map for blocking out what you *can't* see from one fixed spot, plus a
topo colour wash scaled to the heights actually in frame.

## Use

Open `index.html` via any static server (it needs `http://`, not `file://`):

```
python3 -m http.server 8000
# then http://localhost:8000/
```

- **Place the viewpoint** — tap the map once. Drag the blue dot to move it; every
  sector re-pivots on it live.
- **Add a sector** — `＋ sector`, then tap the two edges. Each edge is a ray from the
  viewpoint through the point you tapped; the shaded wedge between them is "blocked".
- **Adjust** — drag either ring handle. Tap a wedge to select it, then `flip arc`
  (take the long way round) or `delete sector`.
- **3D** — `3D` tilts the view and shows extruded buildings; tap a building for its
  height / levels.
- **Topo overlay** — hypsometric ramp over the terrain, min/max stretched to the
  elevation range within the current view. Opacity slider in the legend.
- `123°` toggles bearing labels on the rays. `⌖` centres on device location.

State (viewpoint, sectors, settings) is saved in `localStorage`.

## Data

- Base map, terrain-RGB DEM, and building heights: **MapTiler** (`streets-v2`,
  `terrain-rgb-v2`, `openmaptiles`). A default client key is baked in; override it
  with the `key` button (stored per-browser). MapTiler keys are client-side by
  design — lock it down with allowed-origins in the MapTiler dashboard.
- [MapLibre GL JS](https://maplibre.org/) 5.6.0, [maplibre-contour](https://github.com/onthegomap/maplibre-contour) (loaded, reserved for contour lines).

## Files

| file | |
|---|---|
| `index.html` | markup + CDN deps |
| `style.css` | all styling |
| `app.js` | map, geometry, sectors, elevation overlay, 3D |
