// Plain 2D polygon + deterministic-RNG helpers. Points are [x, z] in local metres.
//
// PORTED, not reinvented: these functions are copied near-verbatim from avioweave/buildings
// (confirmed at commit time against /home/ai/dev/avioweave-buildings):
//   - signedArea, area, dist, cleanRing, orient, pointInRing, distToSegment, convexHull, obb,
//     frameExtent, makeFrame, toFrame, fromFrame, clipHalfPlane, edgeNormalIn, fan
//     -> src/polygon.js
//   - hashString, mixSeed, makeRng -> src/rng.js
// We did not `npm install` avioweave/buildings as a dependency because it is a sibling repo with
// its own release cadence and no published npm package; porting the pure-math helpers (no DOM/
// three.js coupling) keeps this repo standalone while staying byte-for-byte compatible with the
// upstream algorithms so seeds line up. See README "What we reused vs. duplicated vs. re-derived".

export const EPS = 1e-9;

export function signedArea(ring) {
  let s = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

export const area = (ring) => Math.abs(signedArea(ring));
export const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

export function cleanRing(ring, minEdge = 0.05, collinearDeg = 1.5) {
  let pts = [];
  for (const p of ring) {
    const q = [Number(p[0]), Number(p[1])];
    if (!Number.isFinite(q[0]) || !Number.isFinite(q[1])) continue;
    if (pts.length && dist(pts[pts.length - 1], q) < minEdge) continue;
    pts.push(q);
  }
  while (pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < minEdge) pts.pop();
  const sinTol = Math.sin(collinearDeg * Math.PI / 180);
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1];
      const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
      if (lu < minEdge || lv < minEdge) { pts.splice(i, 1); changed = true; i--; continue; }
      const cr = (ux * vz - uz * vx) / (lu * lv);
      const dt = (ux * vx + uz * vz) / (lu * lv);
      if (Math.abs(cr) < sinTol && dt > 0) { pts.splice(i, 1); changed = true; i--; }
    }
  }
  return pts;
}

export function orient(ring, positive = true) {
  const s = signedArea(ring);
  return (s > 0) === positive ? ring.slice() : ring.slice().reverse();
}

export function pointInRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

export function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
}

export function convexHull(points) {
  const pts = points.map((p) => [p[0], p[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  upper.pop(); lower.pop();
  return lower.concat(upper);
}

export function frameExtent(ring, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of ring) {
    const u = p[0] * c + p[1] * s, v = -p[0] * s + p[1] * c;
    if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
  }
  return { u0, u1, v0, v1 };
}

export function makeFrame(ang, u0, u1, v0, v1) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
  return { angle: ang, ux: c, uz: s, vx: -s, vz: c, cx: um * c - vm * s, cz: um * s + vm * c, L: u1 - u0, W: v1 - v0 };
}

/** Minimum-area oriented bounding box: { cx, cz, angle, L, W, ux, uz, vx, vz }. */
export function obb(ring) {
  const hull = convexHull(ring);
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const r = frameExtent(hull, ang);
    const ar = (r.u1 - r.u0) * (r.v1 - r.v0);
    if (!best || ar < best.ar - 1e-9) best = { ar, ang, ...r };
  }
  if (!best) best = { ang: 0, ...frameExtent(ring, 0) };
  let { ang, u0, u1, v0, v1 } = best;
  if (v1 - v0 > u1 - u0) { ang += Math.PI / 2; const r = frameExtent(ring, ang); u0 = r.u0; u1 = r.u1; v0 = r.v0; v1 = r.v1; }
  return makeFrame(ang, u0, u1, v0, v1);
}

export const toFrame = (f, p) => { const dx = p[0] - f.cx, dz = p[1] - f.cz; return [dx * f.ux + dz * f.uz, dx * f.vx + dz * f.vz]; };
export const fromFrame = (f, u, v) => [f.cx + u * f.ux + v * f.vx, f.cz + u * f.uz + v * f.vz];

/** Clip a convex polygon by the half plane a*x + b*z + c >= 0 (Sutherland-Hodgman). */
export function clipHalfPlane(poly, a, b, c) {
  const out = [];
  const n = poly.length;
  if (!n) return out;
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    const dp = a * p[0] + b * p[1] + c, dq = a * q[0] + b * q[1] + c;
    if (dp >= 0) out.push(p);
    if ((dp >= 0) !== (dq >= 0)) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out.length >= 3 && area(out) > 1e-6 ? out : [];
}

export function edgeNormalIn(a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
  return [-dz / l, dx / l];
}

/** Mitered inward offset by d (positive d shrinks a positive ring). Ported from polygon.js offsetRing. */
export function offsetRing(ring, d, maxMiter = 3) {
  const n = ring.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = ring[(i - 1 + n) % n], b = ring[i], c = ring[(i + 1) % n];
    const n1 = edgeNormalIn(a, b), n2 = edgeNormalIn(b, c);
    let mx = n1[0] + n2[0], mz = n1[1] + n2[1];
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-9) { mx = n1[0]; mz = n1[1]; } else { mx /= ml; mz /= ml; }
    const cosHalf = Math.max(1 / maxMiter, mx * n1[0] + mz * n1[1]);
    out.push([b[0] + mx * d / cosHalf, b[1] + mz * d / cosHalf]);
  }
  return out;
}

export function fan(poly) {
  const tris = [];
  for (let i = 1; i < poly.length - 1; i++) tris.push([poly[0], poly[i], poly[i + 1]]);
  return tris;
}

export function centroid(ring) {
  let cx = 0, cz = 0, a = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    const c = p[0] * q[1] - q[0] * p[1];
    a += c; cx += (p[0] + q[0]) * c; cz += (p[1] + q[1]) * c;
  }
  if (Math.abs(a) < EPS) {
    let sx = 0, sz = 0;
    for (const p of ring) { sx += p[0]; sz += p[1]; }
    return [sx / ring.length, sz / ring.length];
  }
  return [cx / (3 * a), cz / (3 * a)];
}

// ---- Deterministic RNG (ported from rng.js, byte-for-byte identical so interiors generated
// from the same seed+tag draw the same sequence buildings itself would for that tag). ----

export function hashString(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export function mixSeed(...parts) {
  let h = 0x9e3779b9;
  for (const p of parts) {
    const v = typeof p === 'number' && Number.isFinite(p) ? (Math.round(p * 1000) | 0) : hashString(p);
    h = Math.imul(h ^ v, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return h >>> 0;
}

export function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    chance: (p) => next() < p,
    pick: (arr) => arr[Math.floor(next() * arr.length) % arr.length],
    weighted: (pairs) => { let tot = 0; for (const [, w] of pairs) tot += Math.max(0, w); let x = next() * tot; for (const [v, w] of pairs) { x -= Math.max(0, w); if (x <= 0) return v; } return pairs[pairs.length - 1][0]; },
    fork: (tag) => makeRng(mixSeed(Math.floor(next() * 4294967296), tag)),
  };
}
