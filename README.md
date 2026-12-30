# AvioWeave Interiors

<img src="icon.svg" width="72" height="72" alt="icon" align="right">


Procedurally generated, **walkable building interiors** for three.js, consistent with a building's
real exterior footprint shape and known (or seed-derived) door/window positions.

Part of the [AvioWeave](https://github.com/avioweave) family. This repo is the shared
interior-generation library two other repos plug into:

- **[avioweave/buildings](https://github.com/avioweave/buildings)** is the exterior source of
  truth: footprint, seed, and per-wall-face door/window placement (`src/spec.js`'s
  `normalizeFootprint`, `src/facade.js`'s `wallFacade`/`cellCenter`, `src/features.js`'s
  `wf.f.doorC`/`doorW`). This repo consumes that data (or regenerates an equivalent guess from
  the same seed) — it never reinvents a building's exterior.
- **[avioweave/religious-institutions](https://github.com/avioweave/religious-institutions)**
  (placeholder today) is the future *content pack* for worship-space interiors: real pulpit/altar
  placement, pew-row layout, and the twin-balcony seating geometry. This repo deliberately stops
  short of that — it exposes labelled stub boxes (`level1Boxes`, ground-floor stub fixtures) as the
  integration point and does not try to design real church furniture. Neither repo should
  duplicate the other's job: exterior shape stays in `buildings`, worship content stays in
  `religious-institutions`, room-subdivision/floor-plan/door-window consistency stays here.

## Status: real proof of concept, not a vision doc

This is genuinely generating floor plans today, not a mockup:

- `generateFloorPlan()` (`src/floorplan.js`) runs a real binary-space-partition room subdivision
  (`src/subdivide.js`) against the *actual* footprint polygon (rectangle, L-shape, or a
  twelve-point church-with-wings shape all pass the same code path, no special-casing).
- Every known door/window ends up owned by a real generated room (`windows[].roomId`), verified by
  a passing test for 3 different footprint shapes (`test/opening-consistency.test.mjs`).
- `src/render.js` turns that floor plan into actual three.js wall/floor geometry, with a real gap
  at the front door — confirmed by loading `docs/index.html` in a headless browser and inspecting
  both a top-down and an inside/walking screenshot (not just reading the code).
- Determinism is tested directly: same seed + same footprint produces byte-identical floor-plan
  JSON across repeated runs (`test/determinism.test.mjs`).

What's still a stub, explicitly:
- **Pulpit, pew rows, and the twin-balcony seating** are labelled placeholder boxes
  (`level1Boxes`, `CHURCH_GROUND_STUBS` in `src/fixtures.js`), not real furniture geometry. That's
  `avioweave/religious-institutions`' job.
- **No furniture at all** for houses/shops (kitchens, bathrooms sized/plumbed, closets) — rooms are
  undifferentiated polygons today. A `tags` field exists per room for this to grow into.
- **No second interior floor** beyond the church's balcony-stub level; multi-story residential/
  commercial interiors are future work.
- **Holes/courtyards** in the footprint are not yet subdivided around (buildings supports holes;
  this repo's `normalizeFootprint` currently only consumes the outer ring).
- Window geometry is a simple lit panel marker on the wall surface, not real glazing/muntins.

## Quick start

```html
<script type="importmap">{ "imports": { "three": "https://unpkg.com/three@0.170.0/build/three.module.js" } }</script>
<script type="module">
import * as THREE from 'three';
import { generateFloorPlan, buildFloorPlanMesh, RECTANGLE_HOUSE } from './src/index.js';

const floorPlan = generateFloorPlan(RECTANGLE_HOUSE); // { footprint, seed, buildingKind }
const { group } = buildFloorPlanMesh(floorPlan, THREE);
scene.add(group);
</script>
```

Run the demo locally: `python3 -m http.server 18740 --bind 127.0.0.1`, open
`http://127.0.0.1:18740/docs/`. Pick a fixture (rectangle house / L-shape house / twin-balcony
church), view it top-down (orbit) or walk through the real front door opening. Screenshots were
taken against this exact page during development: a real multi-room floor plan with door gaps in
the top-down view, and a genuinely walkable first-person view looking through an interior doorway
into another lit room.

## The input contract

See **[docs/FORMAT.md](docs/FORMAT.md)** for the full spec. Short version:

```js
generateFloorPlan({
  footprint,      // [[x,z], ...] outer ring, same convention as buildings' normalizeFootprint
  seed,           // number|string -- same seed as the building's exterior keeps interior in sync
  buildingKind,   // 'residential' | 'institutional' | 'commercial' -- coarse hint for seed-derived guesses
  openings,       // optional: [{ wallFace, position, width, kind: 'door'|'window', confidence }]
});
```

`wallFace` is the exact same wall-face numbering `avioweave/buildings` uses (edge `i` of the outer
ring = wall `i`). When real door/window positions are known (Lewis traced them from a photo or
survey), pass them as `openings` with `confidence: 'manual'` — they always override the
seed-derived guess for that wall face. When they aren't known, `deriveOpeningsFromSeed()`
regenerates a plausible layout using the *same placement math* buildings' `facade.js` uses
(`cellCenter`, the window-count formula, door-width defaults) — ported and cited line-by-line in
`src/openings.js`, not reinvented.

## Room-subdivision approach: BSP, not a grid

A rectangular grid only fits a bounding box. This library's entire point is respecting the real
footprint shape, so `src/subdivide.js` recursively clips the polygon itself with half-planes
(`clipHalfPlane`, ported from buildings' `polygon.js`) — an L-shaped interior produces an L-shaped
room, a church's side wing produces a wing-shaped room, never a rectangle that overruns a wall.
Each cut goes perpendicular to the longer local axis of the current piece's own oriented bounding
box (`obb()`), so splits still read like a floor plan instead of ignoring the piece's shape.

Guaranteeing "every window lights a real room, not a corridor": this first pass doesn't generate
dedicated circulation corridors at all (beyond the single entry foyer) — every BSP leaf is a room.
That trivially satisfies the constraint today, but it's a known simplification, flagged here on
purpose: a future version that adds real hallways must re-verify this invariant, not assume it
still holds (`test/opening-consistency.test.mjs` is the regression test to run against that change).

## What was reused vs. duplicated vs. re-derived from avioweave/buildings

| Came from buildings | How |
|---|---|
| `signedArea`, `area`, `cleanRing`, `orient`, `pointInRing`, `convexHull`, `obb`, `clipHalfPlane`, `offsetRing`, `edgeNormalIn`, `fan`, `centroid` (`src/polygon.js`) | **Ported verbatim** into `src/geom.js` (cited in its header). Not `npm install`ed as a dependency because buildings isn't published to npm and is a sibling repo with its own release cadence; these are pure math with no DOM/three.js coupling, safe to copy byte-for-byte so seeds line up. |
| `hashString`, `mixSeed`, `makeRng` (`src/rng.js`) | **Ported verbatim**, same reason — so a seed used for a building's exterior reproduces the same numbers here. |
| `cellCenter`, the window-count formula, door-width defaults (`src/facade.js`'s `wallFacade`) | **Re-derived / ported math, not the full function** — `deriveOpeningsFromSeed()` in `src/openings.js` only needs "roughly where's a door/window for this kind of building", not buildings' full type/era/catalog-driven window-style pipeline (ribbons, curtain walls, storefronts, garages, clerestories). Cited line-by-line in `src/openings.js`'s header. |
| Wall/box-drawing helpers (`src/kit.js`'s `Facade`/`boxAt`, `src/details.js`'s `wallBox`) | **Not reused — duplicated with a smaller, standalone implementation** (`src/render.js`'s `wallSegmentBoxes`). Those helpers are tightly coupled to buildings' own UV-atlas/shader/LOD "kit" system built for exterior walls; porting them would have pulled in buildings' material/texture stack for a shape (thin interior partitions with door gaps) they weren't designed to draw. Documented as a deliberate duplication, not an oversight. |

## Tests

`npm test` runs `node --test test/*.test.mjs`: 19 tests, all passing, covering footprint-respecting
subdivision for 3 shapes (rectangle, L-shape, twin-balcony church), door/window-to-room consistency
for all 3, and determinism (identical output across repeated runs, and a changed seed changing the
layout) for all 3 plus a manual-overrides-seed check.

## License

MIT, same as the rest of the AvioWeave family.
