// Real architectural layout rules, encoded as actual subdivision programs -- not labels slapped
// onto random BSP leaves. planResidential() and planChurch() both work the same way: cut the
// interior polygon along the entry wall's own depth/width axes in a FIXED PROGRAM ORDER that
// mirrors how a human would lay the building out, tag every resulting polygon with a real room
// type, and return an explicit adjacency list of the doors the program *intends* -- never "every
// pair of leaves that happen to touch gets a door" (that was the old bspSplit behaviour, and it's
// why doors ended up connecting rooms that make no sense, e.g. bedroom-to-bedroom or
// living-room-to-bedroom bypassing the hallway).
//
// Both planners are axis-aligned in the ENTRY WALL's own frame (D = inward normal, "depth" from
// the door toward the back of the building; W = along the wall, "width"), not world x/z. This
// keeps the program's reasoning ("front zone vs back zone", "hallway strip along one side") valid
// regardless of which real-world compass direction the building's front door happens to face.
//
// Known, deliberate limitations (see README):
//   - Only rectangular/box cuts are used (no diagonal walls); on a very irregular footprint a
//     cut can land outside the polygon and we silently fall back to a smaller program.
//   - Bedroom count is picked from a simple area heuristic (1-3 bedrooms); not tested beyond that.
//   - Stairs placement is a single candidate location (front of the hallway) with a size/seed
//     gate, not an optimiser -- see README "stairs placement is naive".

import { area, clipHalfPlane, pointInRing } from './geom.js';
import { sharedEdge } from './subdivide.js';

const dot = (p, axis) => p[0] * axis[0] + p[1] * axis[1];
const norm = ([x, z]) => { const l = Math.hypot(x, z) || 1; return [x / l, z / l]; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function axisRange(poly, axis) {
  let lo = Infinity, hi = -Infinity;
  for (const p of poly) { const u = dot(p, axis); if (u < lo) lo = u; if (u > hi) hi = u; }
  return [lo, hi];
}

/** Split poly into [low, high] halves of the line a.axis = u (low: proj<=u, high: proj>=u). */
function splitAt(poly, axis, u) {
  const [ax, az] = axis;
  const high = clipHalfPlane(poly, ax, az, -u);
  const low = clipHalfPlane(poly, -ax, -az, u);
  return [low, high];
}

function splitAtFrac(poly, axis, frac) {
  const [lo, hi] = axisRange(poly, axis);
  return splitAt(poly, axis, lo + frac * (hi - lo));
}

/** Entry wall frame: D = inward normal (door -> back of building), W = along the door's wall. */
export function entryFrame(outer, frontDoorWorldPoint, inwardNormal, alongWall) {
  return { point: frontDoorWorldPoint, D: norm(inwardNormal), W: norm(alongWall) };
}

function makeRoom(id, polygon, type, tags = []) {
  return { id, polygon, type, area: Number(area(polygon).toFixed(2)), tags: [type, ...tags] };
}

// ---------------------------------------------------------------------------------------------
// RESIDENTIAL: entry -> living room; kitchen adjacent to living; hallway branches off the
// living/kitchen zone to bedroom(s) + a shared bathroom; optional master ensuite + walk-in
// closet; optional stairs near the entry/hallway junction.
// ---------------------------------------------------------------------------------------------
export function planResidential(interior, entry, rng, opts = {}) {
  const { D, W, point } = entry;
  const doorU = dot(point, W);
  const totalArea = area(interior);
  const [dLo, dHi] = axisRange(interior, D);
  const depthTotal = dHi - dLo;
  let idc = 0;
  const nextId = (name) => `${name}${idc++}`;
  const rooms = [];
  const links = []; // { a: roomId, b: roomId } -- intended interior door, resolved to geometry later
  const notes = [];

  // ---- split front zone (living+kitchen) vs back zone (hallway+bedrooms) ----
  let frontZone = interior, backZone = null;
  if (depthTotal >= 5 && totalArea >= 20) {
    const frontFrac = rng.range(0.4, 0.56);
    const [f, b] = splitAtFrac(interior, D, frontFrac);
    if (area(f) >= 4 && area(b) >= 4) { frontZone = f; backZone = b; }
    else notes.push('front/back split too tight for this footprint; collapsed to a single front zone');
  } else {
    notes.push('footprint too small/shallow for a hallway wing; living+kitchen only');
  }

  // ---- living vs kitchen within the front zone: kitchen goes on whichever side of the door has
  // more room, so the door (and therefore "living") keeps the near side with margin. ----
  const [fwLo, fwHi] = axisRange(frontZone, W);
  const distLow = doorU - fwLo, distHigh = fwHi - doorU;
  const kitchenFrac = clamp(rng.range(0.3, 0.42), 0.25, 0.48);
  const kitchenWidth = kitchenFrac * (fwHi - fwLo);
  let kitchenOnHigh = distHigh >= distLow;
  let splitU = kitchenOnHigh ? fwHi - kitchenWidth : fwLo + kitchenWidth;
  let [sideLow, sideHigh] = splitAt(frontZone, W, splitU);
  let living = kitchenOnHigh ? sideLow : sideHigh;
  let kitchen = kitchenOnHigh ? sideHigh : sideLow;
  // safety net: if the door didn't actually land in `living` (degenerate split), swap.
  if (!pointInRingNear(point, D, living) && pointInRingNear(point, D, kitchen)) {
    [living, kitchen] = [kitchen, living];
    notes.push('kitchen/living heuristic picked the wrong side once; swapped to keep the door in living');
  }
  const livingRoom = makeRoom(nextId('living'), living, 'living_room');
  const kitchenRoom = area(kitchen) > 1.5 ? makeRoom(nextId('kitchen'), kitchen, 'kitchen') : null;
  rooms.push(livingRoom);
  if (kitchenRoom) { rooms.push(kitchenRoom); links.push({ a: livingRoom.id, b: kitchenRoom.id }); }

  if (!backZone) {
    return { rooms, links, notes, frontRoomIds: [livingRoom.id, kitchenRoom?.id].filter(Boolean) };
  }

  // ---- hallway spine + bedroom wing(s). A single narrow hallway sliver with ONE giant leftover
  // wing produces wide, shallow "shotgun" rooms (the exact "layouts don't make sense" symptom
  // Lewis reported) -- so when the back zone is wide enough we run the hallway down the CENTER
  // with a bedroom wing on both sides (keeps rooms roughly square); a narrow footprint only has
  // room for one wing, single-loaded corridor along one edge. ----
  const [bwLo, bwHi] = axisRange(backZone, W);
  const backWidthTotal = bwHi - bwLo;
  const desiredWingWidth = clamp(backWidthTotal * 0.4, 2.6, 4.6);
  const minHallway = 1.1, maxHallway = 1.9;
  const twoSided = backWidthTotal >= (desiredWingWidth * 2 + minHallway);

  let hallway, wings;
  if (twoSided) {
    const hallwayWidth = clamp(backWidthTotal - desiredWingWidth * 2, minHallway, maxHallway);
    const hallLowU = bwLo + (backWidthTotal - hallwayWidth) / 2;
    const hallHighU = hallLowU + hallwayWidth;
    const [leftWing, midAndRight] = splitAt(backZone, W, hallLowU);
    const [hallPoly, rightWing] = splitAt(midAndRight, W, hallHighU);
    hallway = hallPoly;
    wings = [leftWing, rightWing].filter((w) => area(w) > 3);
  } else {
    const hallwayWidth = clamp(backWidthTotal * 0.22, minHallway, 1.7);
    const hallOnLow = !kitchenOnHigh; // tuck the hallway against whichever side the kitchen is on
    const hallSplitU = hallOnLow ? bwLo + hallwayWidth : bwHi - hallwayWidth;
    const [bLow, bHigh] = splitAt(backZone, W, hallSplitU);
    hallway = hallOnLow ? bLow : bHigh;
    wings = [hallOnLow ? bHigh : bLow].filter((w) => area(w) > 3);
  }

  if (area(hallway) < 1.5 || !wings.length) {
    notes.push('back zone too narrow for a real hallway strip; bedroom wing collapsed into one room');
    const bedroomRoom = makeRoom(nextId('bedroom'), backZone, 'bedroom', ['master_bedroom']);
    rooms.push(bedroomRoom);
    links.push({ a: livingRoom.id, b: bedroomRoom.id }); // best-effort; no hallway to route through
    return { rooms, links, notes, frontRoomIds: [livingRoom.id, kitchenRoom?.id].filter(Boolean) };
  }
  const hallwayRoom = makeRoom(nextId('hallway'), hallway, 'hallway');
  rooms.push(hallwayRoom);

  // ---- stairs: optional, carved from the front (near-entry) end of the hallway. This is the
  // exact slice of the hallway that borders the front zone, so when stairs are present they sit
  // physically between the living/kitchen zone and the rest of the hallway (the entry/hallway
  // junction) and the frontzone<->hallway link must route through them, not around them. ----
  let stairsRoom = null;
  const [hdLo, hdHi] = axisRange(hallway, D);
  if (opts.allowStairs !== false && rng.chance(0.4) && (hdHi - hdLo) >= 4) {
    const stairsDepth = clamp((hdHi - hdLo) * 0.22, 1.0, 1.5);
    const [stairsPiece, hallwayMain] = splitAtFrac(hallway, D, stairsDepth / (hdHi - hdLo));
    if (area(stairsPiece) > 1 && area(hallwayMain) > 2) {
      stairsRoom = makeRoom(nextId('stairs'), stairsPiece, 'stairs');
      hallway = hallwayMain;
      hallwayRoom.polygon = hallway;
      hallwayRoom.area = Number(area(hallway).toFixed(2));
      rooms.push(stairsRoom);
      links.push({ a: hallwayRoom.id, b: stairsRoom.id });
      notes.push('stairs placed at the front end of the hallway, near the living/hallway junction');
    }
  }
  // the frontzone<->hallway connection is resolved against whichever piece (stairs, if it ate the
  // junction, otherwise the hallway itself) actually borders the front zone.
  links.push({ a: stairsRoom ? stairsRoom.id : hallwayRoom.id, b: '__frontzone__' });

  // ---- distribute 1 bathroom + N bedrooms across the wing(s); each wing is split along depth
  // (D) into slots so every slot's full extent still borders the hallway for its whole length. ----
  const totalWingArea = wings.reduce((s, w) => s + area(w), 0);
  const totalBedrooms = decideBedroomCount(totalWingArea, rng);
  const wingDepths = wings.map((w) => { const [lo, hi] = axisRange(w, D); return hi - lo; });
  const slotPlan = wings.map(() => []);
  {
    let remainingBedrooms = totalBedrooms;
    let bathPlaced = false;
    for (let wi = 0; wi < wings.length; wi++) {
      const maxSlotsHere = Math.max(1, Math.floor(wingDepths[wi] / 2.0));
      let slotsHere = 0;
      if (!bathPlaced) { slotPlan[wi].push('bathroom'); bathPlaced = true; slotsHere++; }
      while (slotsHere < maxSlotsHere && remainingBedrooms > 0) { slotPlan[wi].push('bedroom'); slotsHere++; remainingBedrooms--; }
    }
    // leftover bedrooms that didn't fit anywhere's depth budget still need a home: pack them into
    // whichever wing has the most depth, even if a little snug, rather than dropping the room.
    while (remainingBedrooms > 0) {
      let best = 0;
      for (let wi = 1; wi < wingDepths.length; wi++) if (wingDepths[wi] > wingDepths[best]) best = wi;
      slotPlan[best].push('bedroom');
      remainingBedrooms--;
    }
  }

  let bathroomRoom = null;
  const bedroomRooms = [];
  for (let wi = 0; wi < wings.length; wi++) {
    const slots = slotPlan[wi];
    if (!slots.length) continue;
    const pieces = splitIntoStrips(wings[wi], D, slots.length, rng);
    for (let i = 0; i < slots.length; i++) {
      const poly = pieces[i];
      if (!poly || area(poly) < 1) continue;
      if (slots[i] === 'bathroom' && !bathroomRoom) bathroomRoom = makeRoom(nextId('bathroom'), poly, 'bathroom');
      else bedroomRooms.push(makeRoom(nextId('bedroom'), poly, 'bedroom'));
    }
  }
  if (bathroomRoom) { rooms.push(bathroomRoom); links.push({ a: hallwayRoom.id, b: bathroomRoom.id }); }
  if (!bedroomRooms.length) {
    // every footprint big enough to reach this point still gets at least one bedroom.
    const biggestWing = wings.reduce((a, b) => (area(a) > area(b) ? a : b));
    bedroomRooms.push(makeRoom(nextId('bedroom'), biggestWing, 'bedroom'));
  }
  let masterIdx = 0;
  for (let i = 1; i < bedroomRooms.length; i++) if (bedroomRooms[i].area > bedroomRooms[masterIdx].area) masterIdx = i;
  bedroomRooms[masterIdx].type = 'master_bedroom';
  bedroomRooms[masterIdx].tags = ['master_bedroom', 'bedroom'];
  for (const br of bedroomRooms) { rooms.push(br); links.push({ a: hallwayRoom.id, b: br.id }); }

  // ---- optional master ensuite + walk-in closet, carved as a full-width strip at the far end ----
  const master = bedroomRooms[masterIdx];
  if (master.area > 9) {
    const wantEnsuite = rng.chance(0.55);
    const wantCloset = rng.chance(0.5);
    if (wantEnsuite || wantCloset) {
      const [mdLo, mdHi] = axisRange(master.polygon, D);
      const suiteDepth = clamp((mdHi - mdLo) * 0.32, 1.8, 2.8);
      const suiteFrac = clamp(suiteDepth / (mdHi - mdLo), 0.2, 0.45);
      const [mainPart, suiteStrip] = splitAtFrac(master.polygon, D, 1 - suiteFrac); // far end (deepest) becomes the suite
      if (area(mainPart) > 6 && area(suiteStrip) > 2) {
        master.polygon = mainPart;
        master.area = Number(area(mainPart).toFixed(2));
        if (wantEnsuite && wantCloset) {
          const [sLo, sHi] = axisRange(suiteStrip, W);
          const [ensuitePoly, closetPoly] = splitAtFrac(suiteStrip, W, 0.55);
          if (area(ensuitePoly) > 1 && area(closetPoly) > 1) {
            const ensuite = makeRoom(nextId('ensuite'), ensuitePoly, 'ensuite_bathroom');
            const closet = makeRoom(nextId('closet'), closetPoly, 'walk_in_closet');
            rooms.push(ensuite, closet);
            links.push({ a: master.id, b: ensuite.id }, { a: master.id, b: closet.id });
            notes.push('master bedroom got both an ensuite and a walk-in closet');
          }
        } else {
          const type = wantEnsuite ? 'ensuite_bathroom' : 'walk_in_closet';
          const room = makeRoom(nextId(wantEnsuite ? 'ensuite' : 'closet'), suiteStrip, type);
          rooms.push(room);
          links.push({ a: master.id, b: room.id });
          notes.push(`master bedroom got ${wantEnsuite ? 'an ensuite' : 'a walk-in closet'} only`);
        }
      }
    }
  }

  return { rooms, links, notes, frontRoomIds: [livingRoom.id, kitchenRoom?.id].filter(Boolean) };
}

function pointInRingNear(p, D, ring) {
  // the door sits ON the boundary wall; test a point nudged slightly inward along D so it's
  // unambiguously inside one side or the other.
  const test = [p[0] + D[0] * 0.5, p[1] + D[1] * 0.5];
  return pointInRing(test, ring);
}

function decideBedroomCount(totalWingArea, rng) {
  const a = totalWingArea;
  if (a < 14) return 1;
  if (a < 26) return rng.chance(0.55) ? 2 : 1;
  return rng.pick([2, 2, 3]);
}

/** Split poly into `count` strips along axis, roughly equal with a little seeded variance. */
function splitIntoStrips(poly, axis, count, rng) {
  if (count <= 1) return [poly];
  const [lo, hi] = axisRange(poly, axis);
  const span = hi - lo;
  const fracs = [];
  let acc = 0;
  for (let i = 0; i < count - 1; i++) {
    const base = (i + 1) / count;
    const jitter = rng.range(-0.08, 0.08);
    fracs.push(clamp(base + jitter, acc + 0.15, 1 - 0.15 * (count - 1 - i)));
    acc = fracs[i];
  }
  let rest = poly;
  const out = [];
  let prevFrac = 0;
  for (const f of fracs) {
    const localFrac = (f - prevFrac) / (1 - prevFrac);
    const [piece, remainder] = splitAtFrac(rest, axis, localFrac);
    if (area(piece) > 0.5) out.push(piece); else out.push(rest);
    rest = remainder.length >= 3 ? remainder : rest;
    prevFrac = f;
  }
  out.push(rest);
  return out.filter((p) => area(p) > 0.3);
}

// ---------------------------------------------------------------------------------------------
// CHURCH: vestibule buffers the exterior door from the nave; nave is one large open room filled
// with pew rows oriented toward the pulpit end; optional small accessory rooms (bathroom/
// sacristy) sit behind the pulpit, never scattered elsewhere.
// ---------------------------------------------------------------------------------------------
export function planChurch(interior, entry, rng, opts = {}) {
  const { D, W } = entry;
  const [dLo, dHi] = axisRange(interior, D);
  const depthTotal = dHi - dLo;
  let idc = 0;
  const nextId = (name) => `${name}${idc++}`;
  const rooms = [];
  const links = [];
  const notes = [];

  const vestibuleFrac = clamp(2.2 / depthTotal, 0.1, 0.22);
  const [vestibulePoly, rest] = splitAtFrac(interior, D, vestibuleFrac);
  if (area(vestibulePoly) < 2 || area(rest) < 8) {
    // degenerate footprint for a two-zone split: whole interior becomes the nave, no vestibule.
    const naveOnly = makeRoom(nextId('nave'), interior, 'nave');
    rooms.push(naveOnly);
    notes.push('footprint too shallow for a separate vestibule; whole interior is one nave room (no buffer from exterior)');
    return { rooms, links, notes, pews: [], pulpit: null, naveId: naveOnly.id, vestibuleId: null };
  }
  const vestibule = makeRoom(nextId('vestibule'), vestibulePoly, 'vestibule');
  rooms.push(vestibule);

  // ---- optional accessory zone (bathrooms/sacristy) carved from the FAR end, behind the pulpit ----
  let nave = rest, accessoryZone = null;
  const [rdLo, rdHi] = axisRange(rest, D);
  const restDepth = rdHi - rdLo;
  if (restDepth > 9) {
    const accessoryFrac = clamp(1.8 / restDepth, 0.08, 0.18);
    const [naveMain, accessory] = splitAtFrac(rest, D, 1 - accessoryFrac);
    if (area(naveMain) > 15 && area(accessory) > 2) { nave = naveMain; accessoryZone = accessory; }
  }

  const naveRoom = makeRoom(nextId('nave'), nave, 'nave');
  rooms.push(naveRoom);
  links.push({ a: vestibule.id, b: naveRoom.id });

  const accessoryRooms = [];
  if (accessoryZone) {
    const [azLo, azHi] = axisRange(accessoryZone, W);
    const wantTwo = (azHi - azLo) > 4 && rng.chance(0.6);
    if (wantTwo) {
      const [a1, a2] = splitAtFrac(accessoryZone, W, 0.5);
      if (area(a1) > 1.5 && area(a2) > 1.5) {
        const sac = makeRoom(nextId('sacristy'), a1, 'sacristy');
        const bath = makeRoom(nextId('bathroom'), a2, 'bathroom');
        accessoryRooms.push(sac, bath);
      }
    }
    if (!accessoryRooms.length && area(accessoryZone) > 1.5) {
      accessoryRooms.push(makeRoom(nextId('sacristy'), accessoryZone, 'sacristy'));
    }
    for (const r of accessoryRooms) { rooms.push(r); links.push({ a: naveRoom.id, b: r.id }); }
  }

  // ---- pulpit marker: the far end of the nave itself (not a separate polygon/room) ----
  const [ndLo, ndHi] = axisRange(nave, D);
  const naveDepth = ndHi - ndLo;
  const pulpitFrac = clamp(1.6 / naveDepth, 0.08, 0.18);
  const [pewZone, pulpitZone] = splitAtFrac(nave, D, 1 - pulpitFrac);
  const pulpit = area(pulpitZone) > 1 ? { polygon: pulpitZone, facing: [-D[0], -D[1]] } : null;

  // ---- pews: rows perpendicular to D, filling the nave between vestibule and the pulpit, every
  // row's bench long-axis along W and its facing vector pointing toward the pulpit (+D). ----
  const pews = buildPewRows(area(pewZone) > 2 ? pewZone : nave, D, W);

  return { rooms, links, notes, pews, pulpit, naveId: naveRoom.id, vestibuleId: vestibule.id };
}

/** Grid of pew-row rectangles across the nave's W extent, repeated along D with aisle gaps. */
function buildPewRows(pewZone, D, W, opts = {}) {
  const [dLo, dHi] = axisRange(pewZone, D);
  const [wLo, wHi] = axisRange(pewZone, W);
  const depth = dHi - dLo, width = wHi - wLo;
  if (depth < 1.2 || width < 1.5) return [];
  const rowDepth = 0.5, rowPitch = 0.95, frontMargin = 0.5, backMargin = 0.3;
  const aisleWidth = Math.min(1.1, width * 0.14);
  const benchWidth = (width - aisleWidth) / 2;
  const rows = [];
  let d = dLo + frontMargin;
  let i = 0;
  while (d + rowDepth <= dHi - backMargin) {
    const dMid = d + rowDepth / 2;
    for (const side of [-1, 1]) {
      const wLoBench = side < 0 ? wLo : wLo + benchWidth + aisleWidth;
      const wHiBench = side < 0 ? wLo + benchWidth : wHi;
      if (wHiBench - wLoBench < 0.4) continue;
      const corners2d = [
        [d, wLoBench], [d + rowDepth, wLoBench], [d + rowDepth, wHiBench], [d, wHiBench],
      ].map(([u, v]) => [D[0] * u + W[0] * v, D[1] * u + W[1] * v]);
      rows.push({ id: `pew${i++}`, polygon: corners2d, facing: [D[0], D[1]] });
    }
    d += rowPitch;
  }
  return rows;
}

/** Resolve a planner's intended {a,b} room-id links into real door geometry via shared edges. */
export function resolveLinks(roomsById, links, frontRoomIds) {
  const doors = [];
  for (const link of links) {
    let bId = link.b;
    let candidatesA = [link.a];
    if (link.b === '__frontzone__') {
      // hallway connecting to "the living-room/kitchen zone": try every front room, keep
      // whichever one actually shares a real boundary with it.
      for (const fr of frontRoomIds) {
        const ov = sharedEdge(roomsById[link.a].polygon, roomsById[fr].polygon);
        if (ov) { doors.push({ a: link.a, b: fr, at: ov.at, width: Math.min(1.1, ov.len * 0.6), kind: 'interior' }); }
      }
      continue;
    }
    const ov = sharedEdge(roomsById[link.a].polygon, roomsById[bId].polygon);
    if (ov) doors.push({ a: link.a, b: bId, at: ov.at, width: Math.min(1.0, ov.len * 0.5), kind: 'interior' });
  }
  return doors;
}
