import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateFloorPlan } from '../src/floorplan.js';
import { RECTANGLE_HOUSE, L_SHAPE_HOUSE, CHURCH_TWIN_BALCONY } from '../src/fixtures.js';
import { area, pointInRing } from '../src/geom.js';

const FIXTURES = [
  ['rectangle', RECTANGLE_HOUSE],
  ['l-shape', L_SHAPE_HOUSE],
  ['church-twin-balcony', CHURCH_TWIN_BALCONY],
];

for (const [name, input] of FIXTURES) {
  test(`${name}: produces at least 2 rooms, each inside the footprint`, () => {
    const fp = generateFloorPlan(input);
    assert.ok(fp.rooms.length >= 2, `expected >=2 rooms, got ${fp.rooms.length}`);
    const outer = fp.footprint.outer;
    for (const room of fp.rooms) {
      assert.ok(room.polygon.length >= 3, 'room polygon has >=3 points');
      assert.ok(area(room.polygon) > 0.2, `room ${room.id} has near-zero area`);
      // every room vertex must lie on or inside the exterior footprint (respects real shape)
      for (const v of room.polygon) {
        const inside = pointInRing(v, outer) || minDistToRing(v, outer) < 0.5;
        assert.ok(inside, `room ${room.id} vertex ${v} escapes the real footprint`);
      }
    }
  });

  test(`${name}: total room area is a real subdivision of the interior (not degenerate)`, () => {
    const fp = generateFloorPlan(input);
    const totalRoomArea = fp.rooms.reduce((s, r) => s + r.area, 0);
    const footprintArea = area(fp.footprint.outer);
    assert.ok(totalRoomArea > footprintArea * 0.5, 'rooms should cover most of the footprint area');
    assert.ok(totalRoomArea < footprintArea, 'rooms must be smaller than the full footprint (walls take some space)');
  });
}

function minDistToRing(p, ring) {
  let d = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    d = Math.min(d, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz));
  }
  return d;
}
