# AvioWeave Interiors — Input Contract (FORMAT.md)

This document defines the interface a caller (avioweave/buildings, avioweave/religious-institutions,
or a hand-authored test fixture) hands to `generateFloorPlan()`.

## 1. Footprint

Same ring convention as `avioweave/buildings`' `normalizeFootprint()` (src/spec.js): an array of
`[x, z]` points in local metres (x east, z south), outer ring only for now (holes/courtyards are
future work — see README "Known limitations"). `normalizeFootprint()` in this repo's
`src/floorplan.js` applies the same clean/orient steps (`cleanRing`, `orient`) ported from
buildings' `src/polygon.js`.

```js
footprint: [[-5.5, -4.25], [5.5, -4.25], [5.5, 4.25], [-5.5, 4.25]]   // a simple house, 11m x 8.5m
```

## 2. Seed

`seed: number | string`. Mixed via `mixSeed()` (ported byte-for-byte from buildings' `src/rng.js`)
with the tag `'interiors:bsp'` / `'interiors:wall'` so the same seed used to generate a building's
exterior can also deterministically generate its interior — same seed, same footprint, same floor
plan, forever (see `test/determinism.test.mjs`).

## 3. Known openings (the core of the contract)

```ts
type Opening = {
  wallFace: number;                 // edge index into footprint.outer: edge i is outer[i] -> outer[i+1]
  position: number;                 // metres along that edge, measured from outer[i] toward outer[i+1]
  width: number;                    // metres
  kind: 'door' | 'window';
  confidence: 'from_seed' | 'manual';
};
```

`wallFace` numbering is identical to one wall face in avioweave/buildings: each outer-ring edge is
exactly one wall, the same as `src/spec.js` builds one wall per edge and `src/facade.js`'s
`wallFacade()` computes that wall's door/window layout (`doorC`, `doorW`, window `pitch`/`count`).
`position` is that same wall's local `u` coordinate buildings' facade code uses internally.

### Where openings come from

Two sources, and **manual always wins**:

1. **`from_seed`** — `deriveOpeningsFromSeed(outer, seed, opts)` in `src/openings.js` regenerates a
   plausible door + window layout purely from the footprint and seed, for when the real door/window
   positions aren't known. It ports the *math*, not a literal import, of:
   - `cellCenter(len, count, pitch, frac)` — buildings' `src/facade.js`, inside `wallFacade()`
   - the window-count formula `Math.max(1, Math.floor((len - 0.5) / target))` — `facade.js` line ~31
   - front-door width defaults (0.95m residential / 1.8m institutional) — `facade.js` lines ~39/56

   This is a deliberately reduced subset: it does not reproduce buildings' full type/era/catalog
   driven window-style pipeline (ribbons, curtain walls, storefronts, clerestories, garages). It
   only needs to answer "roughly where would a door and some windows go on this wall, for this
   general kind of building" — not render a convincing exterior.

2. **`manual`** — Lewis (or any caller) supplies the real observed opening, e.g. traced from a
   photo or survey. `mergeOpenings(seedOpenings, manualOpenings)` in `src/openings.js` drops any
   seed-derived opening on a wall face that has a manual opening and keeps the manual one, tagged
   `confidence: 'manual'`.

```js
generateFloorPlan({
  footprint, seed,
  openings: [
    { wallFace: 0, position: 4.2, width: 1.0, kind: 'door', confidence: 'manual' }, // real front door, traced from a photo
  ],
});
```

## 4. `buildingKind`

One of `'residential' | 'institutional' | 'commercial'` — a coarse hint used only by the
seed-derived fallback (door width, window size/spacing target). Not the same as buildings' full
`type` catalog; deliberately smaller.

## 5. Output: the floor-plan JSON

```ts
type FloorPlan = {
  seed: number;
  buildingKind: string;
  footprint: { outer: [number, number][] };
  wallThickness: number;
  rooms: { id: string; polygon: [number, number][]; area: number; center: [number, number]; tags: string[]; type?: string }[];
  doors: { a: string | 'exterior'; b: string; at: [number, number]; width: number; kind: 'interior' | 'exterior' }[];
  windows: { wallFace: number; position: number; width: number; confidence: string; roomId: string | null }[];
  openings: Opening[]; // echoed input, incl. merged seed+manual
  level1: { id: string; label: string; polygon: [number, number][]; level: 1; note: string }[];
  pews: { id: string; polygon: [number, number][]; facing: [number, number] }[]; // [] unless a church nave was planned
  pulpit: { polygon: [number, number][]; facing: [number, number] } | null; // null unless a church nave was planned
  meta: { algorithm: string; generator: string; layoutNotes: string[] };
};
```

`rooms[].type` is set whenever `buildingKind` is `'residential'` or `'institutional'` and a front
door was found (the rule-based layout system in `src/layout.js` ran): one of `living_room`,
`kitchen`, `hallway`, `bathroom`, `bedroom`, `master_bedroom`, `ensuite_bathroom`,
`walk_in_closet`, `stairs` (residential) or `vestibule`, `nave`, `sacristy`, `bathroom`
(institutional). `rooms[].tags` always includes `type` plus `foyer` on whichever room the front
door opens into, and `lit-by-window` on any room a window lands in. `meta.algorithm` is
`'rule-based-residential'`, `'rule-based-church'`, or `'bsp-clip'` (the old unlabelled fallback,
used for any other `buildingKind` or when no front door could be placed) — check this field before
assuming `rooms[].type` is present. `meta.layoutNotes` records judgment calls the planner made for
this specific footprint (e.g. "stairs placed at the front end of the hallway" or "footprint too
narrow for a real hallway strip; bedroom wing collapsed into one room").

`windows[].roomId` is the contract guarantee this repo exists to keep: every known window ends up
owned by a real room polygon in `rooms`, never left floating or assigned to a service corridor.
`test/opening-consistency.test.mjs` asserts this for every fixture. `test/layout-rules.test.mjs`
asserts the architectural rules themselves (entry room, kitchen adjacency, hallway-only bedroom
access, vestibule buffering, pew/pulpit orientation, accessory-room placement).
