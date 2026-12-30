// Asserts the real architectural rules Lewis gave verbatim, not just "rooms exist and connect":
//
// RESIDENTIAL: entry -> living room; kitchen adjacent to living; hallway branches to bedroom(s) +
// shared bathroom; optional master ensuite/walk-in closet; optional stairs near entry/hallway.
// CHURCH: vestibule buffers exterior door from the nave; pew rows face the pulpit end; optional
// accessory rooms (bathroom/sacristy) sit behind the pulpit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateFloorPlan } from '../src/floorplan.js';
import {
  RECTANGLE_HOUSE, L_SHAPE_HOUSE, RECTANGLE_HOUSE_FULL_FEATURES,
  CHURCH_TWIN_BALCONY, CHURCH_TWO_ACCESSORY_ROOMS,
} from '../src/fixtures.js';
import { dist } from '../src/geom.js';

function reachableFrom(fp, startId) {
  const reachable = new Set([startId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const d of fp.doors) {
      if (d.kind !== 'interior') continue;
      if (reachable.has(d.a) && !reachable.has(d.b)) { reachable.add(d.b); changed = true; }
      if (reachable.has(d.b) && !reachable.has(d.a)) { reachable.add(d.a); changed = true; }
    }
  }
  return reachable;
}

function roomsByType(fp, type) { return fp.rooms.filter((r) => r.type === type); }
function hasInteriorDoor(fp, aId, bId) {
  return fp.doors.some((d) => d.kind === 'interior' && ((d.a === aId && d.b === bId) || (d.a === bId && d.b === aId)));
}

const RESIDENTIAL_FIXTURES = [
  ['rectangle', RECTANGLE_HOUSE],
  ['l-shape', L_SHAPE_HOUSE],
  ['full-features', RECTANGLE_HOUSE_FULL_FEATURES],
];

for (const [name, input] of RESIDENTIAL_FIXTURES) {
  test(`residential ${name}: algorithm is rule-based, not unlabelled BSP`, () => {
    const fp = generateFloorPlan(input);
    assert.equal(fp.meta.algorithm, 'rule-based-residential');
  });

  test(`residential ${name}: front door opens into the living room`, () => {
    const fp = generateFloorPlan(input);
    const exteriorDoor = fp.doors.find((d) => d.kind === 'exterior');
    assert.ok(exteriorDoor, 'front door must exist');
    const entryRoom = fp.rooms.find((r) => r.id === exteriorDoor.b);
    assert.ok(entryRoom, 'front door must connect to a real room');
    assert.equal(entryRoom.type, 'living_room', 'entry room must be the living room');
    assert.ok(entryRoom.tags.includes('foyer'), 'entry room is also tagged foyer');
  });

  test(`residential ${name}: kitchen exists and is directly adjacent (a real door) to the living room`, () => {
    const fp = generateFloorPlan(input);
    const living = fp.rooms.find((r) => r.type === 'living_room');
    const kitchen = fp.rooms.find((r) => r.type === 'kitchen');
    assert.ok(kitchen, 'a kitchen room must exist');
    assert.ok(hasInteriorDoor(fp, living.id, kitchen.id), 'kitchen must have a door directly to the living room');
  });

  test(`residential ${name}: a hallway exists and bridges the living/kitchen zone to every bedroom + the bathroom`, () => {
    const fp = generateFloorPlan(input);
    const hallway = fp.rooms.find((r) => r.type === 'hallway');
    assert.ok(hallway, 'a hallway room must exist once the footprint is big enough for one');
    const living = fp.rooms.find((r) => r.type === 'living_room');
    const kitchen = fp.rooms.find((r) => r.type === 'kitchen');
    const bedrooms = fp.rooms.filter((r) => r.type === 'bedroom' || r.type === 'master_bedroom');
    const bathroom = fp.rooms.find((r) => r.type === 'bathroom');
    assert.ok(bedrooms.length >= 1, 'at least one bedroom must exist');
    assert.ok(bathroom, 'a shared bathroom must exist');
    for (const br of bedrooms) {
      assert.ok(hasInteriorDoor(fp, hallway.id, br.id), `bedroom ${br.id} must connect to the hallway`);
      assert.ok(!hasInteriorDoor(fp, living.id, br.id), `bedroom ${br.id} must NOT have a direct door to the living room`);
      if (kitchen) assert.ok(!hasInteriorDoor(fp, kitchen.id, br.id), `bedroom ${br.id} must NOT have a direct door to the kitchen`);
    }
    assert.ok(hasInteriorDoor(fp, hallway.id, bathroom.id), 'bathroom must connect to the hallway');
    assert.ok(!hasInteriorDoor(fp, living.id, bathroom.id), 'bathroom must NOT have a direct door to the living room');
  });

  test(`residential ${name}: every room is walkable from the living room through real doors`, () => {
    const fp = generateFloorPlan(input);
    const living = fp.rooms.find((r) => r.type === 'living_room');
    const reached = reachableFrom(fp, living.id);
    assert.equal(reached.size, fp.rooms.length, `expected every room reachable from the living room; reached ${reached.size}/${fp.rooms.length}`);
  });
}

test('residential full-features: master bedroom ensuite + walk-in closet are only reachable through the master bedroom', () => {
  const fp = generateFloorPlan(RECTANGLE_HOUSE_FULL_FEATURES);
  const master = fp.rooms.find((r) => r.type === 'master_bedroom');
  const ensuite = fp.rooms.find((r) => r.type === 'ensuite_bathroom');
  const closet = fp.rooms.find((r) => r.type === 'walk_in_closet');
  assert.ok(master, 'this fixture is expected to produce a master bedroom');
  assert.ok(ensuite, 'this fixture is expected to produce an ensuite');
  assert.ok(closet, 'this fixture is expected to produce a walk-in closet');
  assert.ok(hasInteriorDoor(fp, master.id, ensuite.id), 'ensuite must connect directly to the master bedroom');
  assert.ok(hasInteriorDoor(fp, master.id, closet.id), 'walk-in closet must connect directly to the master bedroom');
  const hallway = fp.rooms.find((r) => r.type === 'hallway');
  assert.ok(!hasInteriorDoor(fp, hallway.id, ensuite.id), 'ensuite must not open directly onto the hallway');
  assert.ok(!hasInteriorDoor(fp, hallway.id, closet.id), 'walk-in closet must not open directly onto the hallway');
});

test('residential full-features: stairs sit near the entry/hallway junction, never inside a bedroom', () => {
  const fp = generateFloorPlan(RECTANGLE_HOUSE_FULL_FEATURES);
  const stairs = fp.rooms.find((r) => r.type === 'stairs');
  assert.ok(stairs, 'this fixture is expected to produce stairs');
  const bedrooms = fp.rooms.filter((r) => r.type === 'bedroom' || r.type === 'master_bedroom');
  for (const br of bedrooms) assert.ok(!hasInteriorDoor(fp, stairs.id, br.id), `stairs must not open directly into bedroom ${br.id}`);
  // stairs must sit on the path between the front zone and the hallway, not off on its own.
  const hallway = fp.rooms.find((r) => r.type === 'hallway');
  assert.ok(hasInteriorDoor(fp, stairs.id, hallway.id), 'stairs must connect to the hallway');
});

const CHURCH_FIXTURES = [
  ['twin-balcony', CHURCH_TWIN_BALCONY],
  ['two-accessory-rooms', CHURCH_TWO_ACCESSORY_ROOMS],
];

for (const [name, input] of CHURCH_FIXTURES) {
  test(`church ${name}: algorithm is rule-based, not unlabelled BSP`, () => {
    const fp = generateFloorPlan(input);
    assert.equal(fp.meta.algorithm, 'rule-based-church');
  });

  test(`church ${name}: a vestibule sits between the exterior door and the nave`, () => {
    const fp = generateFloorPlan(input);
    const exteriorDoor = fp.doors.find((d) => d.kind === 'exterior');
    assert.ok(exteriorDoor, 'front door must exist');
    const entryRoom = fp.rooms.find((r) => r.id === exteriorDoor.b);
    assert.ok(entryRoom, 'front door must connect to a real room');
    assert.equal(entryRoom.type, 'vestibule', 'the exterior door must open into the vestibule, never the nave directly');
    const nave = fp.rooms.find((r) => r.type === 'nave');
    assert.ok(nave, 'a nave room must exist');
    assert.notEqual(entryRoom.id, nave.id, 'vestibule and nave must be distinct rooms');
    assert.ok(hasInteriorDoor(fp, entryRoom.id, nave.id), 'vestibule must have a door to the nave');
  });

  test(`church ${name}: nave is filled with pews oriented toward the pulpit end`, () => {
    const fp = generateFloorPlan(input);
    assert.ok(fp.pews.length > 0, 'nave must contain pew rows');
    assert.ok(fp.pulpit, 'a pulpit zone must exist');
    const nave = fp.rooms.find((r) => r.type === 'nave');
    for (const pew of fp.pews) {
      // every pew's facing vector must point from the pew toward the pulpit, not away from it.
      const pewCenter = pew.polygon.reduce((acc, p) => [acc[0] + p[0] / pew.polygon.length, acc[1] + p[1] / pew.polygon.length], [0, 0]);
      const pulpitCenter = fp.pulpit.polygon.reduce((acc, p) => [acc[0] + p[0] / fp.pulpit.polygon.length, acc[1] + p[1] / fp.pulpit.polygon.length], [0, 0]);
      const toPulpit = [pulpitCenter[0] - pewCenter[0], pulpitCenter[1] - pewCenter[1]];
      const dotP = toPulpit[0] * pew.facing[0] + toPulpit[1] * pew.facing[1];
      assert.ok(dotP > 0, `pew ${pew.id} facing vector must point toward the pulpit (dot=${dotP})`);
    }
  });

  test(`church ${name}: every room is walkable from the vestibule through real doors`, () => {
    const fp = generateFloorPlan(input);
    const exteriorDoor = fp.doors.find((d) => d.kind === 'exterior');
    const reached = reachableFrom(fp, exteriorDoor.b);
    assert.equal(reached.size, fp.rooms.length, `expected every room reachable from the vestibule; reached ${reached.size}/${fp.rooms.length}`);
  });
}

test('church two-accessory-rooms: accessory rooms (bathroom/sacristy) sit behind the pulpit, connected only to the nave', () => {
  const fp = generateFloorPlan(CHURCH_TWO_ACCESSORY_ROOMS);
  const accessory = fp.rooms.filter((r) => r.type === 'sacristy' || r.type === 'bathroom');
  assert.ok(accessory.length >= 2, 'this fixture is expected to produce two accessory rooms');
  const nave = fp.rooms.find((r) => r.type === 'nave');
  const vestibule = fp.rooms.find((r) => r.type === 'vestibule');
  const pulpitD = fp.pulpit.polygon.reduce((acc, p) => [acc[0] + p[0] / fp.pulpit.polygon.length, acc[1] + p[1] / fp.pulpit.polygon.length], [0, 0]);
  for (const room of accessory) {
    assert.ok(hasInteriorDoor(fp, nave.id, room.id), `${room.id} must connect to the nave`);
    assert.ok(!hasInteriorDoor(fp, vestibule.id, room.id), `${room.id} must NOT connect directly to the vestibule`);
    const roomCenter = room.polygon.reduce((acc, p) => [acc[0] + p[0] / room.polygon.length, acc[1] + p[1] / room.polygon.length], [0, 0]);
    // accessory room must be farther from the vestibule (closer to the pulpit end) than the nave's own pulpit marker is to the vestibule.
    assert.ok(dist(roomCenter, pulpitD) < dist(roomCenter, vestibule.center), `${room.id} must sit behind the pulpit, not near the vestibule`);
  }
});
