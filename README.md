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

## Status: real architectural layout rules, not unlabelled random subdivision

Earlier versions of this repo ran a pure binary-space-partition split with no room-type concept
at all, and connected *every* pair of adjacent leaf rooms with a door. That's why floor plans
didn't make sense: bedrooms opened onto each other, bathrooms opened onto the kitchen, and nothing
distinguished a living room from a closet. `src/layout.js` replaces that with real subdivision
programs that encode Lewis's rules directly:

- **Residential** (`planResidential`) — front door opens into the living room; the kitchen is
  split off adjacent to it; a hallway (centered between two bedroom wings on a wide enough
  footprint, single-loaded along one edge otherwise) bridges the living/kitchen zone to every
  bedroom and a shared bathroom; the largest bedroom becomes the master and optionally gets its
  own ensuite bathroom and/or walk-in closet; stairs are optionally carved at the entry/hallway
  junction. No door is ever created directly from the living room (or kitchen) to a bedroom or the
  bathroom — only through the hallway.
- **Church** (`planChurch`) — a vestibule always buffers the exterior door from the nave (there is
  never a direct exterior-door-to-nave connection); the nave is one large open room filled with
  pew rows (`fp.pews`) oriented toward a pulpit zone (`fp.pulpit`) at the far end; optional
  accessory rooms (bathroom/sacristy) are carved from the zone directly behind the pulpit and
  connect only to the nave, never to the vestibule.

Any other `buildingKind` (e.g. `'commercial'`) still falls back to the original unlabelled BSP
split with "every touching pair gets a door" — no layout rules have been written for it yet.

`test/layout-rules.test.mjs` asserts the rules directly (entry is the living room, kitchen has a
door to living, every bedroom is reachable only via the hallway and never directly from
living/kitchen, vestibule sits between the exterior door and the nave, pews face the pulpit,
accessory rooms sit behind the pulpit and connect only to the nave) across 5 fixtures, 2 of them
seeded specifically to exercise every optional feature (stairs + ensuite + walk-in closet; two
church accessory rooms) at once.

This is still genuinely generating floor plans, not a mockup:

- Every known door/window ends up owned by a real generated room (`windows[].roomId`), verified by
  a passing test for 5 different footprint/seed combinations (`test/opening-consistency.test.mjs`).
- `src/render.js` turns that floor plan into actual three.js wall/floor geometry (tinted per room
  type), pew benches, and a pulpit dais, with a real gap at the front door — confirmed by loading
  `docs/index.html` in a headless browser (`test/browser-demo.mjs`) and inspecting real screenshots,
  not just reading the code.
- Determinism is tested directly: same seed + same footprint produces byte-identical floor-plan
  JSON across repeated runs (`test/determinism.test.mjs`).

What's still a stub or a known limitation, explicitly:
- **Stairs placement is naive** — one candidate location (front of the hallway), gated by a flat
  40% seeded chance and a minimum hallway depth. No attempt to avoid stacking issues against an
  upper floor, since there is no upper-floor plan to check against yet.
- **Bedroom count tops out at 3** and is picked from a simple area heuristic, not tested beyond
  1-3 bedrooms; a much larger footprint hasn't been exercised.
- Room-size heuristics (kitchen ≈30-42% of the front zone's width, hallway 1.1-1.9m wide, bathroom/
  bedroom depth minimums ~2m) are judgment calls tuned by eye against a handful of fixtures, not
  derived from a building code or validated against real floor plans.
- **Pulpit, pew rows, and the twin-balcony seating** are real generated geometry now (not stubs),
  but still simple: a uniform-pitch grid of rectangular benches with a center aisle, no curved
  rows, no choir loft, no organ/instrument placement. The twin-balcony upper-level boxes
  (`level1Boxes`, `CHURCH_GROUND_STUBS` in `src/fixtures.js`) remain labelled placeholders for
  `avioweave/religious-institutions`.
- **No furniture at all** for houses/shops beyond room-type tinting — rooms are plain polygons.
- **No second interior floor** beyond the church's balcony-stub level; multi-story residential/
  commercial interiors are future work.
- **Holes/courtyards** in the footprint are not yet subdivided around (buildings supports holes;
  this repo's `normalizeFootprint` currently only consumes the outer ring).
- Window geometry is a simple lit panel marker on the wall surface, not real glazing/muntins.
- Only rectangular/box cuts are used (no diagonal walls); on a very irregular footprint a cut can
  land outside the polygon, and the generator silently falls back to a smaller/simpler program
  (logged in `fp.meta.layoutNotes`) rather than producing a broken layout.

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

## Room-subdivision approach: a rule-based layout program, with BSP as a fallback

`src/layout.js`'s `planResidential`/`planChurch` cut the interior polygon along the entry wall's
own depth/width axes (`clipHalfPlane`, ported from buildings' `polygon.js`) in a fixed program
order that mirrors how a human lays a building out — "front zone vs back zone", "hallway spine
with a wing on each side", "vestibule strip, then nave, then an accessory strip behind the pulpit"
— tagging every resulting polygon with a real room type and returning an explicit intended door
list, never "every leaf that happens to touch another leaf gets a door" (see `test/layout-rules.test.mjs`).
Any `buildingKind` without a written program (e.g. `'commercial'`) still falls back to the original
unlabelled recursive BSP split (`src/subdivide.js`): each cut goes perpendicular to the longer
local axis of the current piece's own oriented bounding box (`obb()`), and every leaf becomes an
undifferentiated room with a door to every adjacent leaf.

Guaranteeing "every window lights a real room, not a corridor" is still true either way — every
polygon the planner or BSP produces becomes a real `rooms[]` entry before windows are assigned.

## What was reused vs. duplicated vs. re-derived from avioweave/buildings

| Came from buildings | How |
|---|---|
| `signedArea`, `area`, `cleanRing`, `orient`, `pointInRing`, `convexHull`, `obb`, `clipHalfPlane`, `offsetRing`, `edgeNormalIn`, `fan`, `centroid` (`src/polygon.js`) | **Ported verbatim** into `src/geom.js` (cited in its header). Not `npm install`ed as a dependency because buildings isn't published to npm and is a sibling repo with its own release cadence; these are pure math with no DOM/three.js coupling, safe to copy byte-for-byte so seeds line up. |
| `hashString`, `mixSeed`, `makeRng` (`src/rng.js`) | **Ported verbatim**, same reason — so a seed used for a building's exterior reproduces the same numbers here. |
| `cellCenter`, the window-count formula, door-width defaults (`src/facade.js`'s `wallFacade`) | **Re-derived / ported math, not the full function** — `deriveOpeningsFromSeed()` in `src/openings.js` only needs "roughly where's a door/window for this kind of building", not buildings' full type/era/catalog-driven window-style pipeline (ribbons, curtain walls, storefronts, garages, clerestories). Cited line-by-line in `src/openings.js`'s header. |
| Wall/box-drawing helpers (`src/kit.js`'s `Facade`/`boxAt`, `src/details.js`'s `wallBox`) | **Not reused — duplicated with a smaller, standalone implementation** (`src/render.js`'s `wallSegmentBoxes`). Those helpers are tightly coupled to buildings' own UV-atlas/shader/LOD "kit" system built for exterior walls; porting them would have pulled in buildings' material/texture stack for a shape (thin interior partitions with door gaps) they weren't designed to draw. Documented as a deliberate duplication, not an oversight. |

## Tests

`npm test` runs `node --test test/*.test.mjs`: 45 tests, all passing — footprint-respecting
subdivision for 3 base shapes (rectangle, L-shape, twin-balcony church), door/window-to-room
consistency, determinism for 3 fixtures plus a manual-overrides-seed check, and
`test/layout-rules.test.mjs`'s 26 tests asserting the actual architectural rules hold (entry =
living room, kitchen adjacent, bedrooms reachable only via the hallway, vestibule buffers the
nave, pews face the pulpit, accessory rooms sit behind the pulpit) across 5 fixtures, including
two seeded specifically to exercise every optional feature at once.

`test/browser-demo.mjs` (Playwright + headless Chromium, SwiftShader) loads `docs/index.html` and
screenshots all 4 fixtures from a top-down camera, verifying the canvas actually rendered distinct
colours (not a blank/flat frame) and dumping each generated room's type/area to `results.json` for
inspection: `NODE_PATH=<path-to-playwright> node test/browser-demo.mjs <baseUrl> <outDir>` after
serving the repo root with a plain HTTP server.

## License

MIT, same as the rest of the AvioWeave family.
