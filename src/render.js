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
    const fm = floorMesh(THREE, room.polygon, floorMat);
    fm.name = `floor:${room.id}`;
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

  return { group, rooms };
}
