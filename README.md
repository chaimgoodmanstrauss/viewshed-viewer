# Viewshed Viewer

A single-page map for blocking out what you *can't* see from one fixed spot, plus a
topo colour wash scaled to the heights actually in frame.

## Run

```
python3 server.py 8000      # then http://localhost:8000/
```

`server.py` serves the static files **and** accepts `POST /state` and `POST /default`,
writing `state.json` and `default-location.json` beside it. Plain
`python3 -m http.server` also works, but then state only lives in `localStorage`.

Live: https://chaimgoodmanstrauss.com/viewshed-viewer/ (state and the saved default
live in that browser's `localStorage` only).

## Use

- **Viewpoint** — the centre dot. **Tap it** for the location panel: search an
  address/place (MapTiler geocoding, biased toward the current spot) or type
  `lat, lng`; **◎ Current location** (browser geolocation); **✛ Pick on map**;
  **Load default**; **★ Save as default** (saves the whole setup: viewpoint, sectors,
  rays, toggles, camera). Moving it offers to clear the sectors/rays
  drawn from the old spot (undoable either way). `?at=<lat>,<lng>` still works;
  `?at=<lat>,<lng>&default` also saves it as that browser's default.
  **Startup:** the saved default, every time, if there is one; else the last session's
  state; else the built-in demo (Madison Square Park, in 3D a little off the viewpoint;
  sector edges on real building corners; rays to the Empire State Building and One WTC).
- **Test mode — `?fresh`** (local or live): starts from the demo as a first-time
  visitor and saves nothing (no `localStorage`, no `state.json`, no default), so
  it can't disturb your saved setup. Title shows "· test mode".
- **＋ sector** — then tap the two edges. Each edge is a ray from the viewpoint
  through the tapped point; the shaded wedge between them is "blocked".
- **＋ ray** — tap one point for a single ray from the viewpoint, no shading.
- **Adjust** — tap a wedge or ray line to select it (its ring handles appear —
  hidden otherwise, to cut clutter); drag one to move it, its bearing shown at the
  midpoint of the ray while dragging, always upright. Then `flip arc` (sectors
  only) or `delete` / the **Delete** / Backspace key.
- **↶ / ⌘Z** — undo (covers place, add, move, flip, delete, label toggle).
- **3D** — toggles a flythrough locked to the fixed viewpoint, keeping whatever
  point is centred on screen as the look-at point (no jump on toggle either way).
  The camera looks at a point `travel` m out from the viewpoint along bearing
  `az3d`, facing back toward it, at a constant zoom/pitch (`ZOOM_3D` / `PITCH_3D`)
  — so buildings keep the same apparent size however far out you go, and stay
  individually readable. **Click-drag the scene** to look around: horizontal
  drag swings the bearing, vertical drag tilts. ←/→ do the same in finer steps
  (scaling with distance out — ≈ `D_miles / 1.5 × 1.6°`); ↑/↓ or wheel travel
  out/in along the ray, in small steps for slow, controllable forward/back
  motion (past the viewpoint and out the far side — `travel` may go negative);
  `f` spins the
  camera 180° between looking back at the viewpoint and looking outward with it
  at your back; `[` / `]` tilt, `-` / `=` zoom. Pan and scroll-zoom are disabled
  while locked. Buildings extrude (the style's own 3D building layer) — tap one for its name, height/levels, and
  reverse-geocoded address (MapTiler Geocoding). Tapping one selects it — footprint
  outlined and a pin dropped on it — one at a time; the highlight survives the
  2D/3D toggle and clears on the next tap of empty ground or another building.
- **Layout** — one card style for every floating control (tokens on `:root` in
  `style.css`): icon tool stack top left (sector, ray, undo | 3D, `123°`, sun/moon),
  compass dial with zoom +/− under it top right (in 3D, +/− step the locked camera's
  zoom), legend bottom left, selection bar bottom centre, attribution bottom right.
- **Hover help** — rest the mouse on any button (or the compass ring, or the
  viewpoint) for 1.6 s for a short description; rest it on the bare map for the
  list of mouse and keyboard interactions (2D or 3D set, plus the pending step
  while adding). Light house-style box, mouse only.
- `123°` toggles bearing labels. All bearings (ray/edge labels, selection info,
  drag readout, sun/moon) are shown to 2 decimal places, from the same
  great-circle bearing formula used to build the geometry — no flat-earth
  shortcut.
- **Compass dial** (top right) — drag the ring to set the map's bearing directly
  (works in 2D and while locked in 3D); the centre **N** button snaps to north.
- `☀︎☾` toggles rays from the viewpoint toward the **sun and moon** for the current
  time (recomputed each minute). Solid when the body is above the horizon, faint
  when below; label shows compass bearing and altitude. Uses SunCalc.

Topo overlay: hypsometric ramp over the terrain, min/max stretched to the elevation
range within the current view (legend shows it), fixed at 0.4 opacity, below
roads/labels.

State (`state.json`, gitignored; `localStorage` as fallback): viewpoint, sectors,
rays, label + sky toggles, and the camera view (2D centre/zoom/bearing/pitch, or
the full 3D orbit state) — restored on load. `server.py` rewrites `state.json` on
every edit and on camera moves.

Default: `localStorage` (`viewshed_default_v1`), and locally also
`default-location.json` (same shape as `state.json` plus `label`; gitignored, never deployed),
so a personal home spot never ships in the code. The deployed copy is just
`index.html`, `app.js`, `style.css`.

## Data

- Base map, building heights: **MapTiler** (`streets-v2`, `openmaptiles`).
- Terrain DEM: **AWS Terrarium** tiles (bare-earth; USGS 3DEP in the US), no key.
  Not MapTiler `terrain-rgb-v2` — it bakes tall buildings into the ground
  (lower Manhattan read as a ~120 m hill). Client key hardcoded in `app.js` (`KEY`) —
  lock it down with allowed-origins in the MapTiler dashboard.
- [MapLibre GL JS](https://maplibre.org/) 5.6.0, [SunCalc](https://github.com/mourner/suncalc) 1.9.0,
  [maplibre-contour](https://github.com/onthegomap/maplibre-contour) (loaded, reserved for contour lines).

## Files

| file | |
|---|---|
| `index.html` | markup + CDN deps |
| `style.css` | all styling |
| `app.js` | map, geometry, sectors/rays, undo, elevation overlay, 3D orbit |
| `server.py` | static server + `POST /state` → `state.json`, `POST /default` → `default-location.json` |
| `state.json`, `default-location.json` | personal, gitignored, not deployed |
