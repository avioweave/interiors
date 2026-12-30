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
  test(`${name}: same seed + same footprint -> identical floor plan every run`, () => {
    const runs = [generateFloorPlan(input), generateFloorPlan(input), generateFloorPlan(input)];
    const serialized = runs.map((r) => JSON.stringify(r));
    assert.equal(serialized[0], serialized[1], 'run 1 and run 2 differ');
    assert.equal(serialized[1], serialized[2], 'run 2 and run 3 differ');
  });

  test(`${name}: a different seed produces a different floor plan`, () => {
    const a = generateFloorPlan(input);
    const b = generateFloorPlan({ ...input, seed: (Number(input.seed) || 1) + 99991 });
    assert.notEqual(JSON.stringify(a.rooms), JSON.stringify(b.rooms), 'changing the seed should change the room layout');
  });
}

test('manual openings override seed-derived ones on the same wall face', () => {
  const base = generateFloorPlan(RECTANGLE_HOUSE);
  const seedDoor = base.openings.find((o) => o.kind === 'door');
  const manual = generateFloorPlan({
    ...RECTANGLE_HOUSE,
    openings: [{ wallFace: seedDoor.wallFace, position: 1.0, width: 1.4, kind: 'door', confidence: 'manual' }],
  });
  const manualDoor = manual.openings.find((o) => o.kind === 'door' && o.wallFace === seedDoor.wallFace);
  assert.equal(manualDoor.confidence, 'manual');
  assert.equal(manualDoor.position, 1.0);
  assert.equal(manualDoor.width, 1.4);
});
