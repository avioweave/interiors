// generateFloorPlan(): the main entry point. Takes a footprint + seed + known openings, returns
// the floor-plan JSON described in docs/FORMAT.md.
import { area, centroid, dist, edgeNormalIn, makeRng, mixSeed, offsetRing, orient, pointInRing, cleanRing } from './geom.js';
import { deriveOpeningsFromSeed, mergeOpenings, openingWorldPoint } from './openings.js';
import { bspSplit, sharedEdge } from './subdivide.js';
import { entryFrame, planResidential, planChurch, resolveLinks } from './layout.js';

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
 *
 * Room layout follows explicit architectural rules (src/layout.js), not unlabelled random BSP:
 *   residential -- entry -> living room -> kitchen (adjacent) -> hallway -> bedroom(s) + shared
 *     bathroom, with an optional master ensuite/walk-in closet and optional stairs.
 *   institutional (church) -- vestibule between the exterior door and the nave (never a direct
 *     exterior->nave door), a pew-filled nave facing the pulpit end, optional accessory rooms
 *     (bathroom/sacristy) clustered behind the pulpit.
 * Any other buildingKind (e.g. 'commercial') falls back to the original unlabelled BSP split --
 * no layout rules have been specified for it yet.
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
  const frontDoor = doorOpenings[0] || null;

  const rng = makeRng(mixSeed(seed, 'interiors:bsp'));
  let rooms, doors = [], pews = [], pulpit = null;
  let layoutAlgorithm = 'bsp-clip';
  let layoutNotes = [];

  const ruleBased = frontDoor && (kind === 'residential' || kind === 'institutional');
  if (ruleBased) {
    const n = outer.length;
    const a = outer[frontDoor.wallFace % n], b = outer[(frontDoor.wallFace + 1) % n];
    const entry = entryFrame(outer, openingWorldPoint(outer, frontDoor), edgeNormalIn(a, b), [b[0] - a[0], b[1] - a[1]]);
    if (kind === 'residential') {
      const plan = planResidential(interior, entry, rng.fork('layout:residential'));
      rooms = plan.rooms;
      const roomsById = Object.fromEntries(rooms.map((r) => [r.id, r]));
      doors = resolveLinks(roomsById, plan.links, plan.frontRoomIds);
      layoutAlgorithm = 'rule-based-residential';
      layoutNotes = plan.notes;
    } else {
      const plan = planChurch(interior, entry, rng.fork('layout:church'));
      rooms = plan.rooms;
      const roomsById = Object.fromEntries(rooms.map((r) => [r.id, r]));
      doors = resolveLinks(roomsById, plan.links, []);
      pews = plan.pews;
      pulpit = plan.pulpit;
      layoutAlgorithm = 'rule-based-church';
      layoutNotes = plan.notes;
    }
  }

  if (!rooms) {
    const minArea = Math.max(7, area(interior) / 10);
    const leaves = bspSplit(interior, { minArea, maxDepth: 5, rng }).filter((p) => area(p) > 0.5);
    rooms = leaves.map((polygon, i) => ({
      id: `room${i}`, polygon, area: Number(area(polygon).toFixed(2)), center: centroid(polygon), tags: [],
    }));
    // legacy behaviour for buildingKinds with no layout rules yet: every shared leaf edge is a door.
    for (let i = 0; i < rooms.length; i++) {
      for (let j = i + 1; j < rooms.length; j++) {
        const ov = sharedEdge(rooms[i].polygon, rooms[j].polygon);
        if (ov) doors.push({ a: rooms[i].id, b: rooms[j].id, at: ov.at, width: Math.min(0.95, ov.len * 0.5), kind: 'interior' });
      }
    }
  }

  // every room needs `center` (layout.js rooms don't carry it); compute once here.
  for (const r of rooms) if (!r.center) r.center = centroid(r.polygon);

  // ---- Which room does each known opening land in? ----
  const findRoomFor = (opening, inset = WALL_THICKNESS * 1.6) => {
    const p = openingWorldPoint(outer, opening);
    const n = outer.length;
    const a = outer[opening.wallFace % n], b = outer[(opening.wallFace + 1) % n];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    const inward = [-dz / l, dx / l];
    const test = [p[0] + inward[0] * inset, p[1] + inward[1] * inset];
    for (const room of rooms) if (pointInRing(test, room.polygon)) return room;
    let best = null, bd = Infinity;
    for (const room of rooms) { const d = dist(test, room.center); if (d < bd) { bd = d; best = room; } }
    return best;
  };

  if (frontDoor) {
    const foyer = findRoomFor(frontDoor);
    if (foyer && !foyer.tags.includes('foyer')) foyer.tags.push('foyer');
  }

  const windows = windowOpenings.map((o) => {
    const room = findRoomFor(o);
    if (room) room.tags.push('lit-by-window');
    return { wallFace: o.wallFace, position: o.position, width: o.width, confidence: o.confidence, roomId: room ? room.id : null };
  });

  if (frontDoor) {
    const foyer = rooms.find((r) => r.tags.includes('foyer'));
    doors.unshift({ a: 'exterior', b: foyer ? foyer.id : null, at: openingWorldPoint(outer, frontDoor), width: frontDoor.width, kind: 'exterior' });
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
    pews, // [] unless buildingKind === 'institutional' and a real nave was planned
    pulpit, // null unless buildingKind === 'institutional' and a real nave was planned
    meta: { algorithm: layoutAlgorithm, generator: '@lewismoten/avioweave-interiors@0.1.0', layoutNotes },
  };
}
