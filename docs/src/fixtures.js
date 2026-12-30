// Test fixtures: footprints used by the test suite and the docs/ demo.
// The rectangle and L-shape mirror avioweave/buildings' own documented footprint presets
// (see that repo's README "footprint presets: rectangle, L, U, T, irregular, courtyard, octagon");
// dimensions here are independently chosen but same convention (metres, x east, z south).

/** A simple one-story house, ~11m x 8.5m -- same footprint shape buildings' "house" type ships. */
export const RECTANGLE_HOUSE = {
  footprint: [[-5.5, -4.25], [5.5, -4.25], [5.5, 4.25], [-5.5, 4.25]],
  seed: 4201,
  buildingKind: 'residential',
};

/** An L-shaped residential footprint (wing added to one corner). */
export const L_SHAPE_HOUSE = {
  footprint: [
    [-6, -4], [2, -4], [2, 1], [6, 1], [6, 4.5], [-6, 4.5],
  ],
  seed: 777,
  buildingKind: 'residential',
};

/**
 * Twin-balcony church footprint: a rectangular nave with two side wings (the "twin balcony"
 * wings Lewis described for his home church -- two wings, each with an upper level of seating).
 * The front wall (longest edge convention) is the south wall (z = -9), matching a steeple/
 * entrance front per avioweave/buildings' church type (catalog.js: frontEnd: true).
 */
export const CHURCH_TWIN_BALCONY = {
  footprint: [
    [-7, -9], [7, -9], [7, -3], [11, -3], [11, 3], [7, 3], [7, 9], [-7, 9], [-7, 3], [-11, 3], [-11, -3], [-7, -3],
  ],
  seed: 19250614,
  buildingKind: 'institutional',
  frontFace: 0, // the south wall, [-7,-9]->[7,-9]
  // Stub upper-level content: the pulpit is a future avioweave/religious-institutions hook, not
  // modelled here beyond a labelled placeholder box; see README "Integration hooks".
  level1Boxes: [
    { label: 'balcony-east', polygon: [[7, -3], [11, -3], [11, 3], [7, 3]], note: 'twin-balcony seating, east wing upper level -- avioweave/religious-institutions fills in pews' },
    { label: 'balcony-west', polygon: [[-11, -3], [-7, -3], [-7, 3], [-11, 3]], note: 'twin-balcony seating, west wing upper level -- avioweave/religious-institutions fills in pews' },
  ],
};

/** Ground-floor stub boxes for pulpit + pew rows (level 0, church only). Same "fill me in" hook. */
export const CHURCH_GROUND_STUBS = [
  { label: 'pulpit', polygon: [[-2, 7], [2, 7], [2, 8.5], [-2, 8.5]], note: 'pulpit/altar placement hook -- avioweave/religious-institutions fills in real geometry' },
];

/**
 * Same rectangle house, a seed chosen to exercise every OPTIONAL residential feature at once
 * (stairs + master ensuite + walk-in closet + 3 bedrooms), for test coverage of the rule system's
 * optional branches -- see test/layout-rules.test.mjs.
 */
export const RECTANGLE_HOUSE_FULL_FEATURES = {
  footprint: RECTANGLE_HOUSE.footprint,
  seed: 295,
  buildingKind: 'residential',
};

/**
 * Same church footprint, a seed chosen to exercise both optional accessory rooms behind the
 * pulpit (sacristy + bathroom) at once, for test coverage.
 */
export const CHURCH_TWO_ACCESSORY_ROOMS = {
  footprint: CHURCH_TWIN_BALCONY.footprint,
  seed: 3,
  buildingKind: 'institutional',
  frontFace: 0,
};

export const FIXTURES = {
  'rectangle-house': RECTANGLE_HOUSE,
  'l-shape-house': L_SHAPE_HOUSE,
  'church-twin-balcony': CHURCH_TWIN_BALCONY,
  'rectangle-house-full-features': RECTANGLE_HOUSE_FULL_FEATURES,
  'church-two-accessory-rooms': CHURCH_TWO_ACCESSORY_ROOMS,
};
