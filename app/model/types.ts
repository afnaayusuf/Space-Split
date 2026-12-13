// Every length is in millimetres and every weight in kilograms.

export type Family = 'SPW' | 'SC' | 'KAM' | 'DJ' | 'RTJ' | 'ISK' | 'PLUG' | 'OTHER';

/** One line of the PRN: so many identical gaskets. */
export interface Line {
  id: string;
  sl: string;
  code: string;
  description: string;
  family: Family;
  od: number;
  bore: number; // inside diameter
  thk: number;
  /** Nominal size in inches (8 for an 8" gasket); 0 when the line gives its sizes in mm (NS, as per drawing). */
  size?: number;
  qty: number;
  kg: number; // per piece
  material: string;
  /** Size or weight came from a table or an estimate rather than the PRN itself. */
  sizeFrom: 'prn' | 'table' | 'description' | 'none';
  weightFrom: 'prn' | 'table' | 'estimate';
  /** EasyCargo's handling flags. Missing (an older job) reads as stackable and rotatable, never tilted. */
  stack?: boolean; // other gaskets may go on top
  tilt?: boolean; // may stand on edge (never used: gaskets lie flat)
  rotate?: boolean; // its crate may turn a quarter on the deck
  group?: string; // the file's Group column
  /** A heat-exchanger gasket with pass-partition ribs across its bore: nothing nests in it. */
  rib?: boolean;
}

export const canStack = (g: { stack?: boolean }) => g.stack !== false;
export const canRotate = (g: { rotate?: boolean }) => g.rotate !== false;

/**
 * A vehicle's load space and the two points the load bears on: the kingpin
 * (or front axle) and the rear axle group, measured from the front wall of
 * the load space. `max` is the most load each may carry.
 */
export interface Vehicle {
  id: string;
  name: string;
  kind: 'semi' | 'rigid' | 'container';
  L: number;
  W: number;
  H: number;
  payload: number;
  front: { x: number; max: number };
  rear: { x: number; max: number };
}

export interface Settings {
  /** Gasket clearances. */
  ring: number; // radially, between a nested gasket's OD and the bore round it, and between gaskets in one bore
  pile: number; // between stacks side by side, on the floor or in one bore
  wall: number; // stack to crate wall
  top: number; // above the tallest stack, under the lid
  sheet: number; // cardboard square between gaskets
  sheetEvery: number; // gaskets to a cardboard square (kammprofile and double jacketed: see `card`)
  card: number; // 3-ply corrugated square under every kammprofile and double jacketed gasket
  bow: number; // spiral wound is not flat: each takes at least OD × bow of height
  maxPile: number; // tallest single stack
  nest: boolean;
  nestMax: number; // largest OD whose bore takes other stacks; 0 = any
  nestFrom?: number; // only gaskets over this nominal size (inches) nest, inside a bigger one or taking smaller ones; one in mm if its bore is wider than that pipe; 0 = any
  nestSmall?: boolean; // gaskets up to `nestFrom` may go inside one over it too (they take nothing themselves)
  ringSmall?: number; // radially, between such a small gasket's OD and the bore round it
  nestStep?: number; // a nested gasket is at least this much smaller in OD than the one round it
  maxDensity?: number; // most a crate may weigh, gross, per m³ of its outside; 0 = no limit
  /** Crates are made to measure, within these. */
  crateMaxSide: number; // longest inside side
  crateMaxH: number; // inside height
  crateMaxKg: number;
  board: number; // plank
  skid: number;
  /** Small boxes: up to `lightKg` of gaskets a box has `lightBoard` sides and no skids; skids only above `skidKg`. */
  lightKg: number;
  lightBoard: number;
  skidKg: number;
  square: boolean; // crates are square: a × a cells
  aspect: number; // a crate's stacks no taller than this × its lead square's side; 0 = only the height limit
  fill: number; // a square crate is made wide enough to take what is left at this share of its room; 0 = off
  stackSame: boolean; // squares of a size stand on one another before the crate is made wider
  onTop: number; // a smaller square rides on a bigger one only if its side is at least this share; 0 = any
  inch: boolean; // outside sizes rounded up to whole inches
  wallPct: number; // wall clearance, both sides together, at least this share of the largest square's side
  evenSplit: boolean; // squares of a size needing several crates are shared out evenly
  /** Standard crate sizes: crates are picked from this list (outside, inches) instead of made to measure. */
  useSizes?: boolean;
  byHand?: boolean; // standard crates packed as a packer does it: the biggest gasket picks the box, the smaller ones go inside (off: square by square)
  crateSizes?: { L: number; W: number; H: number }[];
  sizeWall?: number; // a standard box's side, each side (mm)
  sizeBase?: number; // a standard box's floor and lid together (mm)
  sizeGap?: number; // in a standard box: between stacks and to the walls (mm); unset = `pile` and `wall`, as in a crate made to measure
  sizeTop?: number; // in a standard box: above the tallest stack (mm)
  sizePick?: 'volume' | 'fill'; // when no standard box takes everything left: the one taking the most, or the one it fills best
  sizeAlone?: number; // a gasket this wide (mm) or more shares its box only with gaskets close to its size; 0 = off
  sizeFill?: number; // a standard box is filled to at most this share of its inside; 0 = no limit
  uniform?: boolean; // crates of one standard size have their contents shared out evenly, alike in weight and fill
  crateBalance?: boolean; // move the stacks about a crate made to measure to bring its centre of gravity to the middle (off: the deck takes care of balance)
  nestFirst?: boolean; // the whole order nested first (every bore in it, whatever crate it ends in), then crated
  tubes?: boolean; // the tube engine (on): every stack on its own cardboard cut round its bore, crates searched for the fewest; off: the previous engine
  searchSec?: number; // the tube engine: the most seconds its search for fewer crates may take
  deep?: boolean; // the tube engine: the deep search (every way of nesting, a branch-and-bound tree of crates), for all of searchSec
  freeSizes?: boolean; // the tube engine: crates any whole-inch size between the list's least and greatest (on), or only the listed sizes
  crateSlack?: number; // the tube engine, free sizes: a crate is square, at most this many inches wider than its biggest gasket
  stackPct?: number; // the tube engine: a gasket of another size may stand on a stack if at most this % smaller in OD than the gasket under it (0: never)
  /**
   * The tube engine, a gasket of another size on a stack: it may be put down this % of the lower one's OD off centre
   * (3 to 15 mm), and its outer edge still reaches `ringBear` mm over the ring under it, all round; a soft-cut one with
   * `softRest` of its ring width on that ring.
   */
  ringOff?: number;
  ringBear?: number;
  softRest?: number; // the tube engine: the share of a soft-cut gasket's ring width that lies on the ring under it, put down off centre (1: all of it)
  nestAbove?: boolean; // the tube engine: a nested stack may have more gaskets than the one round it (off: the works' rule)
  stackSlim?: number; // the tube engine: a column no taller than this many times its width (its bottom gasket's OD); 0: no limit
  stackSizes?: number; // the tube engine: the most gasket sizes one stack may hold, one on another
  ringShare?: number; // (no longer used: see ringRoom, ringWidth)
  ringRoom?: number; // the tube engine, another size on a stack: slid till flush with the lower one's edge, its far edge at most this share of the lower ring's width past the lip of its bore
  ringWidth?: number; // …and its ring at least this share of the lower ring's width, or wider
  wrapMax?: number; // the tilt test: the most gaskets of one line in one wrap of film (default 10)
  tiltMu?: number; // the tilt test: friction of a wrap on cardboard (default 0.4)
  crateFlat?: number; // the tube engine: a crate of more than one stack no longer than this many times its height (0: no limit)
  crateTall?: number; // the tube engine: a crate over a foot high no higher than this many times its long side (0: no limit)
  stackLevel?: number; // the tube engine: in a crate, no stack lower than this share of the tallest (0: any)
  stackEven?: number; // …unless within this many mm of it: evened with cardboard (default 25)
  sizeBand?: number; // the tube engine: stacks side by side in a crate no narrower than this share of the widest (0: any)
  decks?: boolean; // the tube engine: low crates of about one width become one crate of layers, a plywood deck between (on)
  deckThk?: number; // the plywood deck between layers (mm)
  fewest?: boolean; // crates from the standard sizes: fewest crates first, then the least volume (off: volume and count weighed together)
  lowLids?: boolean; // a standard crate whose stacks are low keeps its floor and takes the lowest height on the list over them (custom)
  level?: boolean; // every standard crate laid out again level and spread over the floor, in the smallest box where that can be done
  stackShare?: number; // a square rides on another only if at least this share of its side (a column); 0 = any
  mixSizes?: boolean; // gaskets of different sizes may stand on each other (within stackShare, both over mixFrom); off: only the same size (OD and bore)
  mixFrom?: number; // with mixSizes: different sizes stand on each other only if both are at least this many inches across (OD); 0 = any
  /** On the vehicle. */
  deckWall: number;
  deckGap: number;
  deckTop: number;
  stacking: 'auto' | 'always' | 'never';
  cogShift?: boolean; // leave a gap at the front of the deck to bring the centre of gravity onto its ideal point
  tiers: number; // most crates in one stack
  crateStackH?: number; // a stack of crates no higher than this from the deck (mm; the works: 2 m, two 1 m boxes)
  crateStackSame?: boolean; // a crate stands only on one of the same footprint (length × width, either way round)
  bridge: boolean;
  vehicleId: string;
  vehicles: Vehicle[];
  /** Quarter turns applied to an uploaded truck model so it faces forward. */
  truckTurn: number;
}

// ------------------------------------------------------------------ the plan

/** A stack of gaskets from one line: a gasket on every cardboard square, bottom up. */
export interface Pile {
  id: string;
  line: string;
  od: number;
  bore: number;
  thk: number;
  h: number; // n × pitch
  n: number;
  /** Height each gasket takes with its share of cardboard; missing in older plans: thk + sheet. */
  pitch?: number;
  kg: number;
  /** Centre, from the centre of the group's square. */
  x: number;
  y: number;
  depth: number; // 0 = the group's own stack, 1 = in its bore, …
  /**
   * The layer it starts on (missing: 0, the square's floor): a line put on another line of the same size in one nested
   * stack, the two one tube in the bore round them.
   */
  from?: number;
  /**
   * The tube engine: how high above the square's floor the stack starts (mm; missing: 0). Every stack stands on its own
   * cardboard, cut round its bore, so a stack nested in it goes down to the floor and each is as high as its own gaskets.
   */
  base?: number;
  /** The tube engine: one gasket's own height, without cardboard (mm). */
  body?: number;
  /** The tube engine: the stack's first gasket, counted from the floor of its tube (from 0), for the cardboard planes. */
  k0?: number;
  stack: boolean; // false: one gasket, nothing on top of it
  rotate: boolean;
  rib?: boolean; // ribs across the bore: nothing nests in it
  size?: number; // the line's nominal size, inches (0: sizes in mm)
  family?: Family; // the line's kind of gasket (missing: a rigid flat ring)
}

/**
 * One stack and the stacks nested in its bore, on a pile of cardboard squares
 * (side = the largest OD). Layer k carries every stack with more than k
 * gaskets; `layers[k]` is its height: the cardboard plus the thickest gasket on it.
 */
export interface Group {
  id: string;
  side: number;
  h: number; // all the layers
  kg: number;
  layers: number[];
  piles: Pile[];
  noTop: boolean; // carries a non-stackable gasket, or a stack nested taller than the one round it: nothing goes on this square
  /** Packed by the tube engine: each stack its own height from its `base` (no shared layers; `layers` empty). */
  tubes?: boolean;
  /**
   * The tube engine's cardboard: a sheet `thk` thick, as wide as the column's square, under every `every` gaskets of
   * each stack — every stack's k-th plane on the same sheet; `at`, where each sheet lies (mm from the square's floor).
   */
  card?: { at: number[]; thk: number; every: number; from?: number[] };
}

export interface PlacedGroup {
  group: Group;
  /** Corner of the base square nearest the crate's origin, inside the crate; z = height of its base. */
  x: number;
  y: number;
  z: number;
}

/** A crate made to measure: a grid of `a` × `b` cells of `cell` mm, smaller squares stacked on the bigger ones. */
export interface Crate {
  id: string;
  no: number;
  name: string; // "2 × 3 · 600"
  cell: number;
  a: number; // cells across
  b: number; // cells along
  inner: { L: number; W: number; H: number };
  outer: { L: number; W: number; H: number };
  /** Its own plank and skids (a light box has thinner sides and none). Missing in older plans: the settings'. */
  board?: number;
  skid?: number;
  groups: PlacedGroup[];
  net: number;
  tare: number;
  gross: number;
  fill: number; // stack volume over inside volume
  /** Centre of gravity of the loaded crate: x along L and y along W from the crate's middle, z up from its underside. */
  cog: { x: number; y: number; z: number };
  stack: boolean; // other crates may stand on it
  rotate: boolean; // may turn a quarter on the deck
  /** Picked from the standard sizes (true), or made to measure because none would take it (false); missing when standard sizes are off. */
  standard?: boolean;
  /** A standard box whose size is not on the list itself: a free size within the list's range (the tube engine). */
  listed?: boolean;
  /** Plywood decks between layers (the tube engine): each one's underside above the crate's inner floor, and its thickness (mm). */
  decks?: { z: number; thk: number }[];
}

export interface Placement {
  crate: string;
  /** Corner nearest the front-left of the deck, at floor level z. */
  x: number;
  y: number;
  z: number;
  L: number; // as placed, along the deck
  W: number;
  H: number;
  turned: boolean;
  step: number; // loading order on this vehicle, from 1
  on: 'floor' | 'same' | 'top' | 'bridge'; // same = on a crate with the same footprint; top = on a bigger one, standing on it whole
}

export interface Load {
  no: number;
  vehicle: Vehicle;
  placed: Placement[];
  kg: number;
  length: number; // loading metres used, mm
  cog: { x: number; y: number; z: number };
  target: number;
  front: number; // load on the kingpin / front axle
  rear: number;
  offset: number; // gap left at the front wall to bring the centre of gravity right
  notes: string[];
}

export interface Plan {
  lines: number;
  pieces: number;
  piles: Pile[];
  groups: Group[];
  crates: Crate[];
  loads: Load[];
  skipped: { line: string; why: string }[];
  stranded: { crate: string; why: string }[];
  notes: string[];
  net: number;
  gross: number;
  ms: number;
  /** With the vehicle on Auto: how each vehicle type would do, best first. */
  fleet: FleetOption[];
  auto: boolean;
  /** Compaction at its three tiers, 0–1, and the densest crate. Missing in older plans. */
  compaction?: Compaction;
}

export interface FleetOption {
  id: string;
  name: string;
  count: number; // vehicles needed
  stranded: number; // crates it cannot take
  kgUse: number; // payload used, 0–1, over all the vehicles
  lengthUse: number; // loading length used, 0–1
  chosen: boolean;
}

export interface Compaction {
  nested: number; // floor area the stacks would take side by side, saved by nesting them in bores
  fill: number; // gasket volume over the crates' inside volume
  deck: number; // crates' footprint on the floor over the deck area used (loading metres × clear width)
  metres: number; // loading metres, all vehicles
  densest: number; // the densest crate, kg gross per m³ outside
}
