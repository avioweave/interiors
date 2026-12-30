// Footprint-respecting room subdivision.
//
// CHOICE: binary space partition (BSP) by recursive half-plane cuts, not a rectangular grid.
// WHY: a grid is only correct for a bounding box; this library's whole job is to respect the
// building's REAL footprint (L-shapes, church wings, holes). clipHalfPlane() (ported from
// avioweave/buildings' polygon.js, see geom.js header) clips the polygon itself at each cut, so
// every leaf is the true intersection of the footprint with a stack of half-planes -- an L-shaped
// interior produces an L-shaped room, not a rectangle that overruns the wall. Each cut is taken
// perpendicular to the longer local axis of the piece's own oriented bounding box (obb()), so the
// splits still look like a floor plan (long thin rooms get cut across their width first) instead
// of ignoring the piece's own shape.
//
// This is a genuinely simple generator: no circulation-network optimisation, no room-type
// assignment beyond "entry foyer" vs "room", no furniture. It is intentionally the smallest
// thing that (a) produces real, distinct, footprint-accurate room polygons, (b) is deterministic,
// (c) guarantees every known window ends up owned by a leaf room. See README for what's next.

import { area, clipHalfPlane, obb } from './geom.js';

/**
 * Recursively split a convex-ish polygon into leaf room polygons.
 * poly: ring of [x,z]. Non-convex polygons are fine as INPUT (e.g. an L-shape) -- each cut only
 * needs poly to be a simple ring; clipHalfPlane handles concave rings correctly because it's a
 * generic Sutherland-Hodgman clip, not an assumption of convexity.
 */
export function bspSplit(poly, { minArea = 9, maxDepth = 5, rng }, depth = 0) {
  const a = area(poly);
  if (depth >= maxDepth || a <= minArea * 1.7 || poly.length < 3) return [poly];

  const f = obb(poly);
  const longAxisIsU = f.L >= f.W;
  const span = longAxisIsU ? f.L : f.W;
  if (span < 2.4) return [poly]; // too narrow to cut again

  const frac = rng.range(0.38, 0.62);
  const offset = (frac - 0.5) * span; // local coordinate of the cut line, centred at 0

  // Cut normal is the frame's u-axis (for a u-cut) or v-axis (for a v-cut); the line itself
  // passes through the frame centre plus `offset` along that axis.
  const nx = longAxisIsU ? f.ux : f.vx;
  const nz = longAxisIsU ? f.uz : f.vz;
  const px = f.cx + nx * offset, pz = f.cz + nz * offset;
  const c = -(nx * px + nz * pz);

  const side1 = clipHalfPlane(poly, nx, nz, c);
  const side2 = clipHalfPlane(poly, -nx, -nz, -c);
  if (!side1.length || !side2.length) return [poly]; // degenerate cut (shouldn't happen, be safe)

  const r1 = rng.fork('bsp-left');
  const r2 = rng.fork('bsp-right');
  return [
    ...bspSplit(side1, { minArea, maxDepth, rng: r1 }, depth + 1),
    ...bspSplit(side2, { minArea, maxDepth, rng: r2 }, depth + 1),
  ];
}

/** Shared boundary segment between two leaf polygons, if any, long enough to hang a door on. */
export function sharedEdge(polyA, polyB, minLen = 0.6) {
  const segs = (p) => p.map((pt, i) => [pt, p[(i + 1) % p.length]]);
  for (const [a0, a1] of segs(polyA)) {
    for (const [b0, b1] of segs(polyB)) {
      const overlap = collinearOverlap(a0, a1, b0, b1);
      if (overlap && overlap.len >= minLen) return overlap;
    }
  }
  return null;
}

function collinearOverlap(a0, a1, b0, b1) {
  const ux = a1[0] - a0[0], uz = a1[1] - a0[1];
  const lu = Math.hypot(ux, uz) || 1;
  const nx = ux / lu, nz = uz / lu;
  // distance of b0, b1 from the infinite line through a0->a1
  const perp = (p) => Math.abs((p[0] - a0[0]) * (-nz) + (p[1] - a0[1]) * nx);
  if (perp(b0) > 0.05 || perp(b1) > 0.05) return null;
  const proj = (p) => (p[0] - a0[0]) * nx + (p[1] - a0[1]) * nz;
  const [ta0, ta1] = [0, lu];
  const [tb0, tb1] = [proj(b0), proj(b1)].sort((x, y) => x - y);
  const lo = Math.max(ta0, tb0), hi = Math.min(ta1, tb1);
  if (hi - lo < 1e-6) return null;
  const mid = (lo + hi) / 2;
  return { at: [a0[0] + nx * mid, a0[1] + nz * mid], len: hi - lo };
}
