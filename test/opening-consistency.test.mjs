import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateFloorPlan } from '../src/floorplan.js';
import { RECTANGLE_HOUSE, L_SHAPE_HOUSE, CHURCH_TWIN_BALCONY } from '../src/fixtures.js';

const FIXTURES = [
  ['rectangle', RECTANGLE_HOUSE],
  ['l-shape', L_SHAPE_HOUSE],
  ['church-twin-balcony', CHURCH_TWIN_BALCONY],
];

for (const [name, input] of FIXTURES) {
  test(`${name}: every known opening lands on a real room`, () => {
    const fp = generateFloorPlan(input);
    assert.ok(fp.openings.length > 0, 'fixture should have at least one opening');
    for (const w of fp.windows) {
      assert.ok(w.roomId != null, `window on wallFace=${w.wallFace} position=${w.position} was not assigned to any room`);
      assert.ok(fp.rooms.some((r) => r.id === w.roomId), `window's roomId ${w.roomId} does not match a real room`);
    }
    const exteriorDoor = fp.doors.find((d) => d.kind === 'exterior');
    assert.ok(exteriorDoor, 'a front door connection to a room must exist');
    assert.ok(exteriorDoor.b != null, 'front door must connect to a real room (the foyer)');
    const foyer = fp.rooms.find((r) => r.id === exteriorDoor.b);
    assert.ok(foyer, 'the door-connected room must be a real room object');
    assert.ok(foyer.tags.includes('foyer'), 'the entry room should be tagged foyer');
  });

  test(`${name}: foyer is interior-connected to at least one other room (walkable)`, () => {
    const fp = generateFloorPlan(input);
    if (fp.rooms.length < 2) return; // trivially walkable with one room
    const exteriorDoor = fp.doors.find((d) => d.kind === 'exterior');
    const foyerId = exteriorDoor.b;
    const reachable = new Set([foyerId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const d of fp.doors) {
        if (d.kind !== 'interior') continue;
        if (reachable.has(d.a) && !reachable.has(d.b)) { reachable.add(d.b); changed = true; }
        if (reachable.has(d.b) && !reachable.has(d.a)) { reachable.add(d.a); changed = true; }
      }
    }
    assert.ok(reachable.size === fp.rooms.length, `expected every room reachable from the foyer; reached ${reachable.size}/${fp.rooms.length}`);
  });
}
