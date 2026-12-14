import type { Settings, Vehicle } from './types';

/**
 * A rigid truck: the front axle under the cab, ahead of the load space, the
 * rear axle(s) about two thirds back; the front axle may carry ~45 % of the
 * payload, the rear all of it.
 */
function rigid(id: string, name: string, L: number, W: number, H: number, payload: number, cab = 1300): Vehicle {
  return { id, name, kind: 'rigid', L, W, H, payload, front: { x: -cab, max: Math.round(payload * 0.45) }, rear: { x: Math.round(L * 0.68), max: payload } };
}

/**
 * The common Indian goods-vehicle bodies, by their usual market names, with
 * the typical inside sizes and payloads freight brokers quote. Bodies vary by
 * builder: check the transporter's figures and edit them under Settings.
 */
export const VEHICLES: Vehicle[] = [
  rigid('ace', 'Tata Ace · 7 ft', 2140, 1440, 1500, 750, 900),
  rigid('pick8', 'Pickup · 8 ft', 2500, 1650, 1600, 1500, 1000),
  rigid('t407', 'Tata 407 · 10 ft', 3050, 1830, 1830, 2500, 1100),
  rigid('t14', '14 ft truck', 4270, 1980, 2130, 4000),
  rigid('t17', '17 ft truck', 5180, 2130, 2130, 5000),
  rigid('t19', '19 ft truck', 5790, 2290, 2290, 7000),
  rigid('t20', '20 ft truck', 6100, 2440, 2440, 7000),
  rigid('t22', '22 ft truck', 6710, 2440, 2440, 9000),
  rigid('t24', '24 ft truck', 7320, 2440, 2440, 10000),
  rigid('sxl32', '32 ft SXL', 9750, 2440, 2440, 8000, 1500),
  rigid('mxl32', '32 ft MXL', 9750, 2440, 2440, 16000, 1500),
  { id: 'c20', name: '20 ft container', kind: 'container', L: 5898, W: 2352, H: 2393, payload: 21700, front: { x: 0, max: 13000 }, rear: { x: 5898, max: 13000 } },
  { id: 'c40', name: '40 ft container', kind: 'container', L: 12032, W: 2352, H: 2393, payload: 26500, front: { x: 0, max: 15900 }, rear: { x: 12032, max: 15900 } },
  // as EasyCargo has it
  { id: 'c40hc', name: '40 ft HC container', kind: 'container', L: 12117, W: 2388, H: 2694, payload: 28600, front: { x: 0, max: 15900 }, rear: { x: 12117, max: 15900 } },
  { id: 'tr40', name: '40 ft trailer', kind: 'semi', L: 12190, W: 2440, H: 2700, payload: 28000, front: { x: 1200, max: 12000 }, rear: { x: 9900, max: 28000 } },
];

/**
 * Starting settings. The crate figures are tuned to the works' own packing
 * history (pack/history.json: the signed packing check lists of past orders)
 * with `npm run tune`, except the 300 kg box limit, the works' written rule,
 * which the history neither needs nor contradicts.
 */
/**
 * Standard crate sizes (outside, inches, long side first): every box size on
 * the works' signed packing check lists (pack/history.json), smallest first.
 * With "Standard sizes" on, crates are picked from this list.
 */
export const CRATE_SIZES: { L: number; W: number; H: number }[] = [
  { L: 5, W: 5, H: 1 }, { L: 6, W: 6, H: 1 }, { L: 7, W: 7, H: 1 }, { L: 5, W: 5, H: 2 }, { L: 6.5, W: 6.5, H: 1.5 },
  { L: 4, W: 4, H: 4 }, { L: 4, W: 4, H: 8 }, { L: 4, W: 4, H: 9 }, { L: 6, W: 6, H: 4 }, { L: 8, W: 8, H: 3 },
  { L: 5.5, W: 5.5, H: 7 }, { L: 6, W: 6, H: 6 }, { L: 5, W: 5, H: 9 }, { L: 9.5, W: 9.5, H: 2.5 },
  { L: 8, W: 8, H: 4 }, { L: 5, W: 5, H: 11 }, { L: 12, W: 12, H: 2 }, { L: 7, W: 7, H: 6 }, { L: 10, W: 10, H: 3 },
  { L: 9, W: 9, H: 4 }, { L: 6, W: 6, H: 11 }, { L: 15, W: 12, H: 2.5 }, { L: 10, W: 8, H: 6 },
  { L: 11, W: 11, H: 4 }, { L: 10, W: 10, H: 5 }, { L: 16, W: 16, H: 2 }, { L: 12.5, W: 12.5, H: 3.5 },
  { L: 14, W: 14, H: 3 }, { L: 11, W: 11, H: 5 }, { L: 13, W: 13, H: 4 }, { L: 15, W: 12, H: 4 },
  { L: 16, W: 16, H: 3 }, { L: 14, W: 14, H: 4 }, { L: 28, W: 28, H: 1 }, { L: 12, W: 12, H: 5.5 },
  { L: 12, W: 12, H: 6 }, { L: 31, W: 31, H: 1 }, { L: 13, W: 13, H: 6 }, { L: 15, W: 15, H: 5 },
  { L: 24, W: 24, H: 2 }, { L: 14, W: 14, H: 6 }, { L: 12, W: 12, H: 10 }, { L: 14, W: 14, H: 10 },
  { L: 32, W: 32, H: 2 }, { L: 14, W: 14, H: 11 }, { L: 15, W: 15, H: 11.5 }, { L: 36, W: 36, H: 2 },
  { L: 16, W: 16, H: 11 }, { L: 27, W: 27, H: 4 }, { L: 21, W: 21, H: 7 }, { L: 17, W: 17, H: 11 },
  { L: 17, W: 17, H: 11.5 }, { L: 27, W: 27, H: 5 }, { L: 17, W: 17, H: 13 }, { L: 19, W: 19, H: 11 },
  { L: 19, W: 19, H: 12 }, { L: 16, W: 16, H: 17 }, { L: 21, W: 21, H: 10 }, { L: 21, W: 21, H: 11 },
  { L: 16, W: 16, H: 19 }, { L: 22, W: 22, H: 11 }, { L: 30, W: 30, H: 6 }, { L: 52, W: 52, H: 2 },
  { L: 21, W: 21, H: 14 }, { L: 24, W: 24, H: 11 }, { L: 25, W: 25, H: 11 }, { L: 24, W: 24, H: 12 },
  { L: 23, W: 13, H: 24 }, { L: 32, W: 17, H: 14 }, { L: 27, W: 27, H: 11 }, { L: 22, W: 22, H: 17 },
  { L: 21, W: 21, H: 19 }, { L: 24.5, W: 24.5, H: 14 }, { L: 22, W: 22, H: 18 }, { L: 26, W: 26, H: 13 },
  { L: 29, W: 16, H: 19 }, { L: 21, W: 21, H: 20 }, { L: 22, W: 22, H: 19 }, { L: 26, W: 26, H: 14 },
  { L: 24.5, W: 24.5, H: 16 }, { L: 35, W: 35, H: 8 }, { L: 29.5, W: 29.5, H: 11.5 }, { L: 31, W: 31, H: 11 },
  { L: 24, W: 24, H: 19 }, { L: 22, W: 22, H: 23 }, { L: 31.5, W: 31.5, H: 11.5 }, { L: 31, W: 31, H: 12 },
  { L: 22, W: 22, H: 24 }, { L: 29, W: 29, H: 14 }, { L: 31.5, W: 31.5, H: 12 }, { L: 24, W: 24, H: 21 },
  { L: 22, W: 22, H: 25 }, { L: 35, W: 35, H: 10 }, { L: 35.5, W: 35.5, H: 10 }, { L: 31.5, W: 31.5, H: 13 },
  { L: 27, W: 27, H: 18 }, { L: 29, W: 29, H: 16 }, { L: 26, W: 26, H: 20 }, { L: 27, W: 27, H: 19 },
  { L: 30, W: 30, H: 16 }, { L: 48, W: 48, H: 6.25 }, { L: 35, W: 35, H: 12 }, { L: 35.5, W: 35.5, H: 12 },
  { L: 31, W: 31, H: 16 }, { L: 35, W: 35, H: 13 }, { L: 24, W: 24, H: 28 }, { L: 33, W: 33, H: 15 },
  { L: 37, W: 37, H: 12 }, { L: 39, W: 39, H: 11 }, { L: 41, W: 41, H: 10 }, { L: 27, W: 27, H: 24 },
  { L: 35.5, W: 35.5, H: 14 }, { L: 29, W: 29, H: 21 }, { L: 39, W: 39, H: 12 }, { L: 35, W: 35, H: 15 },
  { L: 43, W: 43, H: 10 }, { L: 35, W: 35, H: 16 }, { L: 34, W: 34, H: 17 }, { L: 39, W: 39, H: 13 },
  { L: 35.5, W: 35.5, H: 16 }, { L: 41, W: 41, H: 12 }, { L: 35, W: 35, H: 17 }, { L: 35.5, W: 35.5, H: 18 },
  { L: 31, W: 31, H: 24 }, { L: 35, W: 35, H: 19 }, { L: 65, W: 41, H: 9 }, { L: 43, W: 43, H: 13 },
  { L: 47, W: 47, H: 11 }, { L: 39, W: 39, H: 16 }, { L: 35, W: 35, H: 20 }, { L: 35.5, W: 35.5, H: 20 },
  { L: 43, W: 43, H: 14 }, { L: 51, W: 51, H: 10 }, { L: 47, W: 47, H: 12 }, { L: 35, W: 35, H: 23 },
  { L: 47, W: 47, H: 13 }, { L: 39, W: 27, H: 28 }, { L: 55, W: 55, H: 10 }, { L: 64, W: 64, H: 7.5 },
  { L: 47, W: 47, H: 14 }, { L: 49, W: 49, H: 13 }, { L: 43, W: 43, H: 17 }, { L: 58, W: 55, H: 10 },
  { L: 51, W: 51, H: 13 }, { L: 59, W: 59, H: 11 }, { L: 51, W: 51, H: 15 }, { L: 33, W: 33, H: 36 },
  { L: 55, W: 55, H: 13 }, { L: 67, W: 67, H: 9 }, { L: 43, W: 43, H: 22 }, { L: 59, W: 59, H: 12 },
  { L: 55, W: 55, H: 14 }, { L: 49, W: 49, H: 18 }, { L: 67, W: 67, H: 10 }, { L: 42, W: 42, H: 26 },
  { L: 55, W: 55, H: 16 }, { L: 67, W: 67, H: 11 }, { L: 40, W: 40, H: 31 }, { L: 63, W: 63, H: 13 },
  { L: 55, W: 55, H: 18 }, { L: 42, W: 42, H: 31 }, { L: 71, W: 71, H: 12 }, { L: 42, W: 42, H: 36 },
  { L: 59, W: 59, H: 19 }, { L: 45, W: 45, H: 34 }, { L: 71, W: 71, H: 14 }, { L: 63, W: 63, H: 18 },
  { L: 81, W: 81, H: 11 }, { L: 79, W: 79, H: 12 }, { L: 71, W: 71, H: 15 }, { L: 88, W: 88, H: 10 },
  { L: 85, W: 85, H: 11 }, { L: 67, W: 67, H: 18 }, { L: 86, W: 86, H: 11 }, { L: 55, W: 55, H: 28 },
  { L: 67, W: 67, H: 20 }, { L: 71, W: 71, H: 18 }, { L: 71, W: 71, H: 19 }, { L: 97, W: 97, H: 11 },
  { L: 71, W: 71, H: 21 }, { L: 85, W: 85, H: 16 }, { L: 79, W: 79, H: 23 },
];

export const DEFAULTS: Settings = {
  // the works' rules: 40 mm clear between nested gaskets, and between a nested gasket and the bore round it (4 cm at
  // least); 35 mm between stacks side by side on the floor; 12 mm to the crate walls
  ring: 40,
  pile: 35,
  wall: 12,
  // 1 inch from the top gasket to the lid; 3 mm cardboard: a sheet under every 3 gaskets of a size, and one between two
  // sizes stacked on one another
  top: 25.4,
  sheet: 3,
  sheetEvery: 3,
  card: 1,
  // no cardboard in the stacks for now: each stack its gaskets alone, packed tight (the sheets above apply when it is on)
  cardboard: false,
  // a gasket's height in a stack is its own thickness (and its share of cardboard), however wide
  bow: 0,
  maxPile: 100,
  nest: true,
  nestMax: 0,
  nestFrom: 6,
  nestSmall: true,
  ringSmall: 40,
  nestStep: 120,
  maxDensity: 1000,
  crateMaxSide: 2300,
  crateMaxH: 500,
  crateMaxKg: 300,
  board: 22,
  skid: 75,
  lightKg: 10,
  lightBoard: 5,
  skidKg: 0,
  square: true,
  stackSame: true,
  fill: 0.3,
  aspect: 1.5,
  onTop: 0,
  inch: true,
  wallPct: 0,
  evenSplit: false,
  useSizes: true,
  byHand: true,
  crateSizes: CRATE_SIZES,
  sizeWall: 3,
  sizeBase: 10,
  sizeTop: 25.4,
  sizeAlone: 800,
  uniform: true,
  stackShare: 0.8,
  // the works' rule: gaskets of different sizes never stand on one another (on: big ones may, both over `mixFrom`, the
  // upper at least `stackShare` of the one under it)
  mixSizes: false,
  mixFrom: 7,
  crateBalance: false,
  level: true,
  nestFirst: true,
  fewest: true,
  tubes: true,
  searchSec: 60,
  freeSizes: true,
  // different sizes stand on one another up to 25 % apart in OD, the bigger under, a cardboard sheet between them that
  // carries the upper where it is over the lower's bore: every step between two sizes the works stacked was within
  // 22.5 % (but one of two tiny gaskets), and they rest on the cardboard as often as on the ring
  stackPct: 100,
  // (since December: any smaller size, the bigger under, as the ring rule below allows.) A D-stack: up to three sizes one
  // on another, each one's outer radius at least 8 mm past the bore radius of the one under it (the works' rule). A
  // stack stands in a D-stack's bore up to the top of its bottom size, or through every size's bore to within an inch of
  // its whole height; not between
  ringOff: 2,
  ringBear: 8,
  softRest: 0,
  // a column no taller than 7 times its width: a slender stack tips and buckles; the works' small gaskets stand up to
  // some 6.6 times their width in a full box, leaning on each other
  stackSlim: 7,
  // a packer's stacks and crates: at most three sizes in a stack; in a crate of several stacks, stacks of like size (the narrowest at least half the
  // widest), level (the lowest at least 60 % of the tallest), and the crate no longer than 5 times its height (nine in
  // ten of the works' boxes are within 5.5)
  stackSizes: 3,
  ringWidth: 0,
  // (a crate is made less flat by stacking and nesting more, never by more crates: no crate split for being flat)
  crateFlat: 0,
  crateTall: 1.25,
  stackLevel: 0.6,
  stackEven: 25,
  // stacks side by side of any size (the packers' groups, or a band of widths, cost crates: 261000088 three, not two)
  sizeGroups: false,
  sizeBand: 0,
  // crates square, at most 14 in wider than their biggest gasket: the works' own boxes (nine in ten within 14 in)
  crateSlack: 14,
  lowLids: false,
  deckWall: 50,
  deckGap: 40,
  deckTop: 100,
  stacking: 'auto',
  cogShift: false,
  // crates stacked in the container: as many as the height allows, a stack no higher than 2 m (the works' limit: two
  // 1 m boxes), a crate only on one of its own footprint, the heavier underneath
  tiers: 99,
  crateStackH: 2000,
  crateStackSame: true,
  bridge: false,
  // one cargo floor: the 40 ft HC container (an order too big for one takes as many as it needs); the trucks and the
  // other containers stay in VEHICLES, off the app's list
  vehicleId: 'c40hc',
  vehicles: VEHICLES.filter((v) => v.id === 'c40hc'),
  truckTurn: 0,
};

let seq = 0;
export const newId = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
