// generateFloorPlan(): the main entry point. Takes a footprint + seed + known openings, returns
// the floor-plan JSON described in docs/FORMAT.md.
import { area, centroid, dist, makeRng, mixSeed, offsetRing, orient, pointInRing, cleanRing } from './geom.js';
import { deriveOpeningsFromSeed, mergeOpenings, openingWorldPoint } from './openings.js';
import { bspSplit, sharedEdge } from './subdivide.js';

export const WALL_THICKNESS = 0.18;

/** Mirrors avioweave/buildings' normalizeFootprint() contract: outer ring + optional holes. */
export function normalizeFootprint(footprint) {
  let outer = cleanRing(footprint);
  if (outer.length < 3 || area(outer) < 1) outer = [[-3, -3], [3, -3], [3, 3], [-3, 3]];
  return orient(outer, true);
}

/**
 * input = {
 *   footprint: [[x,z], ...]            // outer ring, same convention as buildings' normalizeFootprint
 *   seed: number|string,
 *   buildingKind: 'residential'|'institutional'|'commercial',
 *   openings: Opening[]  (optional) -- manual/observed openings; confidence 'manual' always wins
 *   frontFace: number (optional)       -- pin the front-door wall edge index
 *   level1Boxes: [{label, polygon, note}]  (optional) -- stub upper-level content (balconies etc.)
 * }
 */
export function generateFloorPlan(input = {}) {
  const outer = normalizeFootprint(input.footprint);
  const seed = typeof input.seed === 'number' ? (input.seed >>> 0) : mixSeed(input.seed ?? 'interiors-default');
  const kind = input.buildingKind || 'residential';

  const seedOpenings = deriveOpeningsFromSeed(outer, seed, { buildingKind: kind, frontFace: input.frontFace });
  const openings = mergeOpenings(seedOpenings, input.openings || []);
  const doorOpenings = openings.filter((o) => o.kind === 'door');
  const windowOpenings = openings.filter((o) => o.kind === 'window');

  const interior = offsetRing(outer, WALL_THICKNESS);

  const rng = makeRng(mixSeed(seed, 'interiors:bsp'));
  const minArea = Math.max(7, area(interior) / 10);
  const leaves = bspSplit(interior, { minArea, maxDepth: 5, rng }).filter((p) => area(p) > 0.5);

  const rooms = leaves.map((polygon, i) => ({
    id: `room${i}`,
    polygon,
    area: Number(area(polygon).toFixed(2)),
    center: centroid(polygon),
    tags: [],
  }));

  // ---- Which room does each known opening land in? ----
  const frontDoor = doorOpenings[0] || null;
  const findRoomFor = (opening, inset = WALL_THICKNESS * 1.6) => {
    const p = openingWorldPoint(outer, opening);
    const n = outer.length;
    const a = outer[opening.wallFace % n], b = outer[(opening.wallFace + 1) % n];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    const inward = [-dz / l, dx / l]; // edgeNormalIn direction for a positive-oriented ring
    const test = [p[0] + inward[0] * inset, p[1] + inward[1] * inset];
    for (const room of rooms) if (pointInRing(test, room.polygon)) return room;
    // fall back: nearest room centre, so we never silently drop a known opening
    let best = null, bd = Infinity;
    for (const room of rooms) { const d = dist(test, room.center); if (d < bd) { bd = d; best = room; } }
    return best;
  };

  if (frontDoor) {
    const foyer = findRoomFor(frontDoor);
    if (foyer) foyer.tags.push('foyer');
  }

  const windows = windowOpenings.map((o) => {
    const room = findRoomFor(o);
    if (room) room.tags.push('lit-by-window');
    return { wallFace: o.wallFace, position: o.position, width: o.width, confidence: o.confidence, roomId: room ? room.id : null };
  });

  // ---- Room-to-room door connections from shared leaf edges ----
  const doors = [];
  if (frontDoor) {
    const foyer = rooms.find((r) => r.tags.includes('foyer'));
    doors.push({ a: 'exterior', b: foyer ? foyer.id : null, at: openingWorldPoint(outer, frontDoor), width: frontDoor.width, kind: 'exterior' });
  }
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const ov = sharedEdge(rooms[i].polygon, rooms[j].polygon);
      if (ov) doors.push({ a: rooms[i].id, b: rooms[j].id, at: ov.at, width: Math.min(0.95, ov.len * 0.5), kind: 'interior' });
    }
  }

  const level1Boxes = (input.level1Boxes || []).map((b, i) => ({
    id: `level1_${i}`, label: b.label || `level1_${i}`, polygon: b.polygon, level: 1,
    note: b.note || 'stub geometry -- avioweave/religious-institutions fills in real content here',
  }));

  return {
    seed,
    buildingKind: kind,
    footprint: { outer },
    wallThickness: WALL_THICKNESS,
    rooms,
    doors,
    windows,
    openings, // echoed input contract, for debugging/inspection
    level1: level1Boxes,
    meta: { algorithm: 'bsp-clip', generator: '@lewismoten/avioweave-interiors@0.1.0' },
  };
}
