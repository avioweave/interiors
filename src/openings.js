// The INPUT CONTRACT this library consumes. See docs/FORMAT.md for the full written spec.
//
// A "wall face" is the edge of the normalized outer footprint ring from outer[i] -> outer[i+1],
// index i -- the exact same face numbering avioweave/buildings uses internally for one wall
// (src/spec.js builds one wall per outer-ring edge; src/facade.js's wallFacade() computes that
// wall's door/window layout). position_along_wall is the distance in metres from outer[i] along
// the edge toward outer[i+1] (u=0 at the edge start), matching facade.js's `u` convention.
//
// Opening = {
//   wallFace: number,                 // edge index into footprint.outer
//   position: number,                 // metres along that edge, 0 <= position <= edge length
//   width: number,                    // metres
//   kind: 'door' | 'window',
//   confidence: 'from_seed' | 'manual',
// }
//
// deriveOpeningsFromSeed(outer, seed, opts) ports the PLACEMENT MATH (not a literal import) of:
//   - cellCenter(len, count, pitch, frac)   -- facade.js, wallFacade(), line ~88
//   - the window count formula: Math.max(1, Math.floor((len - 0.5) / target)) -- facade.js L31
//   - the front-door width defaults (0.95 res / 1.8 institutional) -- facade.js L39/56
// We did NOT port the full wallFacade()/resolveSpec() pipeline (building type/era/catalog driven
// window styles, garages, storefronts, clerestories, etc.) -- that is real building-generation
// logic that belongs to avioweave/buildings, not to an interior-only library. This is a
// deliberately-reduced re-derivation for the single case this library actually needs: "where is
// a plausible door and plausible windows, given only a footprint + seed + a coarse building kind".
// Anywhere Lewis supplies REAL observed openings (confidence: 'manual'), those always win --
// see mergeOpenings() below.

import { dist, makeRng, mixSeed } from './geom.js';

function cellCenter(len, count, pitch, frac) {
  if (!count) return len * frac;
  const c = Math.min(count - 1, Math.max(0, Math.floor(count * frac)));
  return (c + 0.5) * pitch;
}

const KIND_DEFAULTS = {
  residential: { doorWidth: 0.95, windowWidth: 1.0, windowTarget: 3.2 },
  institutional: { doorWidth: 1.8, windowWidth: 1.2, windowTarget: 3.4 }, // church-like, per spec.js L224
  commercial: { doorWidth: 1.1, windowWidth: 1.7, windowTarget: 3.7 },
};

function edgeLens(outer) {
  const n = outer.length;
  return outer.map((a, i) => dist(a, outer[(i + 1) % n]));
}

/**
 * Regenerate plausible door/window openings purely from the footprint + seed, the same way
 * avioweave/buildings would have chosen them for an unknown real building of this kind.
 * `buildingKind` is one of KIND_DEFAULTS' keys; `frontFace` lets the caller pin which edge is the
 * front door wall (defaults to the longest edge, buildings' own heuristic for an unmarked front).
 */
export function deriveOpeningsFromSeed(outer, seed, { buildingKind = 'residential', frontFace = null } = {}) {
  const lens = edgeLens(outer);
  const n = outer.length;
  const K = KIND_DEFAULTS[buildingKind] || KIND_DEFAULTS.residential;
  const front = frontFace != null ? frontFace : lens.indexOf(Math.max(...lens));
  const openings = [];
  for (let i = 0; i < n; i++) {
    const len = lens[i];
    if (len < 1.7) continue;
    const rw = makeRng(mixSeed(seed, 'interiors:wall', i));
    const target = K.windowTarget;
    let count = Math.max(1, Math.floor((len - 0.5) / target));
    const pitch = len / count;
    if (i === front) {
      const doorC = cellCenter(len, count, pitch, 0.5);
      openings.push({ wallFace: i, position: doorC, width: K.doorWidth, kind: 'door', confidence: 'from_seed' });
    }
    // windows: one per cell, skipping the cell(s) the door occupies on the front wall
    for (let c = 0; c < count; c++) {
      if (!rw.chance(0.82)) continue; // not every bay gets a window, mirrors buildings' sparser side walls
      const cu = (c + 0.5) * pitch;
      if (i === front) {
        const doorC = cellCenter(len, count, pitch, 0.5);
        if (Math.abs(cu - doorC) < (K.doorWidth / 2 + K.windowWidth / 2 + 0.3)) continue;
      }
      openings.push({ wallFace: i, position: cu, width: K.windowWidth, kind: 'window', confidence: 'from_seed' });
    }
  }
  return openings;
}

/** Manual (observed) openings always take precedence over seed-derived guesses on the same wall face. */
export function mergeOpenings(seedOpenings, manualOpenings = []) {
  const manualFaces = new Set(manualOpenings.map((o) => o.wallFace));
  const kept = seedOpenings.filter((o) => !manualFaces.has(o.wallFace));
  return [...kept, ...manualOpenings.map((o) => ({ ...o, confidence: 'manual' }))];
}

export function openingWorldPoint(outer, opening) {
  const n = outer.length;
  const a = outer[opening.wallFace % n], b = outer[(opening.wallFace + 1) % n];
  const len = dist(a, b) || 1;
  const t = Math.max(0, Math.min(1, opening.position / len));
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
