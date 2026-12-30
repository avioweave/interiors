// Minimal three.js renderer: turns a floor-plan JSON (see floorplan.js / docs/FORMAT.md) into
// walkable geometry -- floor, interior + exterior walls with real door gaps, and window markers.
//
// We did NOT import avioweave/buildings' wall/box-drawing helpers (src/kit.js's Facade/boxAt,
// src/details.js's wallBox). Those are tightly coupled to buildings' own "kit" system (packed
// UV atlasing, per-vertex facade codes consumed by a custom shader, LOD-specific mesh builders)
// and assume a building's exterior wall pipeline, not a free-standing interior wall. Re-using
// them here would have meant dragging in buildings' material/texture/kit modules wholesale for
// a shape they're not designed to draw (thin interior partitions with door gaps). Instead this
// file has its own small, standalone box-extrusion helper in the same spirit (wall segment =
// box geometry from a 2D polygon edge), documented here as a deliberate duplication, not an
// oversight.

const WALL_HEIGHT = 2.6;

// Per-room-type floor tints so a top-down screenshot visibly shows the layout rules holding
// (living room near the door, kitchen beside it, a hallway strip leading to bedrooms, etc.)
// without needing text labels baked into the mesh.
const ROOM_TYPE_COLORS = {
  living_room: 0xc9a876, kitchen: 0x7aa892, hallway: 0xb7b2a6, bedroom: 0x8f9fc2,
  master_bedroom: 0x6f84b8, bathroom: 0x7fc4d6, ensuite_bathroom: 0x5fa8bd,
  walk_in_closet: 0xcaa6d8, stairs: 0xd6c25a, vestibule: 0xd9cdae, nave: 0x8a7a63,
  sacristy: 0xb08a63, room: 0x8a7a63,
};


function segments(polygon) {
  return polygon.map((p, i) => [p, polygon[(i + 1) % polygon.length]]);
}

/** One straight wall box from a->b, optionally leaving a door gap centred at `at` of `width`. */
function wallSegmentBoxes(THREE, a, b, thickness, height, gaps = []) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return [];
  const ux = dx / len, uz = dz / len;
  // project gaps (each {at:[x,z], width}) onto this edge's u coordinate
  const ranges = gaps
    .map((g) => {
      const u = (g.at[0] - a[0]) * ux + (g.at[1] - a[1]) * uz;
      return [Math.max(0, u - g.width / 2), Math.min(len, u + g.width / 2)];
    })
    .filter(([lo, hi]) => hi > lo)
    .sort((r1, r2) => r1[0] - r2[0]);

  const spans = [];
  let cursor = 0;
  for (const [lo, hi] of ranges) {
    if (lo > cursor + 0.05) spans.push([cursor, lo]);
    cursor = Math.max(cursor, hi);
  }
  if (cursor < len - 0.05) spans.push([cursor, len]);

  const boxes = [];
  for (const [lo, hi] of spans) {
    const segLen = hi - lo;
    if (segLen < 0.05) continue;
    const mid = (lo + hi) / 2;
    const cx = a[0] + ux * mid, cz = a[1] + uz * mid;
    const geo = new THREE.BoxGeometry(segLen, height, thickness);
    const angle = Math.atan2(uz, ux);
    const mesh = new THREE.Mesh(geo);
    mesh.position.set(cx, height / 2, cz);
    mesh.rotation.y = -angle;
    boxes.push(mesh);
  }
  return boxes;
}

function floorMesh(THREE, polygon, material) {
  const shape = new THREE.Shape(polygon.map(([x, z]) => new THREE.Vector2(x, z)));
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(Math.PI / 2);
  // ShapeGeometry builds in XY; rotateX(+90deg) maps shape-Y to world-Z the way our [x,z] data means.
  const mesh = new THREE.Mesh(geo, material);
  return mesh;
}

/**
 * Build a THREE.Group for a floor plan. Returns { group, rooms } where rooms maps room id to its
 * floor mesh (handy for e.g. highlighting). Caller supplies THREE (so this stays peer-dep-free)
 * and optional materials.
 */
export function buildFloorPlanMesh(floorPlan, THREE, opts = {}) {
  const group = new THREE.Group();
  // side: DoubleSide -- ShapeGeometry's winding (outer rings are CCW in [x,z], positive-oriented
  // per polygon.js's convention) ends up normal-down once rotated into the x/z ground plane; rather
  // than fight winding per-fixture, both faces are lit so the floor/stub plates are always visible
  // from above (top-down view) and from inside (walking view) without a backface-culling surprise.
  const wallMat = opts.wallMaterial || new THREE.MeshStandardMaterial({ color: 0xd9d2c3, roughness: 0.9 });
  const floorMat = opts.floorMaterial || new THREE.MeshStandardMaterial({ color: 0x8a7a63, roughness: 1, side: THREE.DoubleSide });
  const windowMat = opts.windowMaterial || new THREE.MeshStandardMaterial({ color: 0x9fd6ff, emissive: 0x224466, roughness: 0.2 });
  const stubMat = opts.stubMaterial || new THREE.MeshStandardMaterial({ color: 0xaa5533, roughness: 0.8, transparent: true, opacity: 0.6, side: THREE.DoubleSide });

  const rooms = {};
  for (const room of floorPlan.rooms) {
    const tint = ROOM_TYPE_COLORS[room.type] ?? null;
    const fm = floorMesh(THREE, room.polygon, tint != null ? new THREE.MeshStandardMaterial({ color: tint, roughness: 1, side: THREE.DoubleSide }) : floorMat);
    fm.name = `floor:${room.id}:${room.type || 'room'}`;
    group.add(fm);
    rooms[room.id] = fm;
  }

  // Interior walls: every shared edge between rooms gets a wall with a door gap if one exists there.
  const interiorDoors = floorPlan.doors.filter((d) => d.kind === 'interior');
  const drawnEdges = new Set();
  for (const room of floorPlan.rooms) {
    for (const [a, b] of segments(room.polygon)) {
      const key = [a, b].map((p) => p.map((v) => v.toFixed(2)).join(',')).sort().join('|');
      if (drawnEdges.has(key)) continue;
      drawnEdges.add(key);
      const gapsHere = interiorDoors.filter((d) => {
        // a door "at" point lies on this edge if it's within the room-wall thickness band
        const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
        const ux = dx / l, uz = dz / l;
        const px = d.at[0] - a[0], pz = d.at[1] - a[1];
        const u = px * ux + pz * uz;
        const perp = Math.abs(px * -uz + pz * ux);
        return perp < 0.3 && u > -0.3 && u < l + 0.3;
      });
      for (const m of wallSegmentBoxes(THREE, a, b, floorPlan.wallThickness, WALL_HEIGHT, gapsHere.map((d) => ({ at: d.at, width: d.width })))) {
        m.material = wallMat;
        m.name = 'wall:interior';
        group.add(m);
      }
    }
  }

  // Exterior walls: follow the real footprint, with a gap at the real (seed or manual) front door.
  const exteriorDoor = floorPlan.doors.find((d) => d.kind === 'exterior');
  const outer = floorPlan.footprint.outer;
  for (const [a, b] of segments(outer)) {
    const gaps = exteriorDoor ? [{ at: exteriorDoor.at, width: exteriorDoor.width }] : [];
    for (const m of wallSegmentBoxes(THREE, a, b, floorPlan.wallThickness * 1.6, WALL_HEIGHT, gaps)) {
      m.material = wallMat;
      m.name = 'wall:exterior';
      group.add(m);
    }
  }

  // Window markers (visual only in this POC -- see README: no muntins/glass yet, just a lit panel
  // on the exterior wall at the known position, proving every window landed on a real room).
  for (const w of floorPlan.windows) {
    const n = outer.length;
    const a = outer[w.wallFace % n], b = outer[(w.wallFace + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const t = w.position / len;
    const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
    const geo = new THREE.BoxGeometry(w.width * 0.9, 1.1, 0.06);
    const mesh = new THREE.Mesh(geo, windowMat);
    mesh.position.set(x, 1.3, z);
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    mesh.rotation.y = -angle;
    mesh.name = `window:${w.roomId || 'unassigned'}`;
    group.add(mesh);
  }

  // Level-1 stub boxes (balconies, pulpit, etc.) -- labelled placeholders only.
  for (const stub of floorPlan.level1 || []) {
    const fm = floorMesh(THREE, stub.polygon, stubMat);
    fm.position.y = WALL_HEIGHT + 0.05;
    fm.name = `stub:${stub.label}`;
    group.add(fm);
  }

  // Pew rows (church only): low benches, oriented so their long axis is across the aisle and
  // their `facing` vector (toward the pulpit) is visible as which way the bench "opens".
  const pewMat = opts.pewMaterial || new THREE.MeshStandardMaterial({ color: 0x5a3a24, roughness: 0.8 });
  for (const pew of floorPlan.pews || []) {
    const cx = pew.polygon.reduce((s, p) => s + p[0], 0) / pew.polygon.length;
    const cz = pew.polygon.reduce((s, p) => s + p[1], 0) / pew.polygon.length;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    const fx = pew.facing[0], fz = pew.facing[1]; // depth axis; width axis is perpendicular
    const wx = -fz, wz = fx;
    for (const p of pew.polygon) {
      const u = (p[0] - cx) * fx + (p[1] - cz) * fz, v = (p[0] - cx) * wx + (p[1] - cz) * wz;
      if (u < minU) minU = u; if (u > maxU) maxU = u; if (v < minV) minV = v; if (v > maxV) maxV = v;
    }
    const geo = new THREE.BoxGeometry(maxV - minV, 0.45, maxU - minU);
    const mesh = new THREE.Mesh(geo, pewMat);
    mesh.position.set(cx, 0.225, cz);
    // local X (the box's `maxV-minV` dimension, the bench's long axis) must align with W (along
    // the wall/aisle), not D (depth) -- rotating by D's angle here put every bench sideways.
    mesh.rotation.y = -Math.atan2(wz, wx);
    mesh.name = `pew:${pew.id}`;
    group.add(mesh);
  }

  // Pulpit platform (church only): a low dais at the nave's far end, facing back toward the pews.
  if (floorPlan.pulpit) {
    const pulpitMat = opts.pulpitMaterial || new THREE.MeshStandardMaterial({ color: 0x8b2e2e, roughness: 0.6, side: THREE.DoubleSide });
    const fm = floorMesh(THREE, floorPlan.pulpit.polygon, pulpitMat);
    fm.position.y = 0.3;
    fm.name = 'pulpit';
    group.add(fm);
  }

  return { group, rooms };
}
