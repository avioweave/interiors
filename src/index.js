export const VERSION = '0.1.0';

export { generateFloorPlan, normalizeFootprint, WALL_THICKNESS } from './floorplan.js';
export { deriveOpeningsFromSeed, mergeOpenings, openingWorldPoint } from './openings.js';
export { bspSplit, sharedEdge } from './subdivide.js';
export { FIXTURES, RECTANGLE_HOUSE, L_SHAPE_HOUSE, CHURCH_TWIN_BALCONY, CHURCH_GROUND_STUBS, RECTANGLE_HOUSE_FULL_FEATURES, CHURCH_TWO_ACCESSORY_ROOMS } from './fixtures.js';
export { buildFloorPlanMesh } from './render.js';
export * as geom from './geom.js';
