import type { Crate, Group, Pile, PlacedGroup, Settings } from '../model/types';
import { crateTare } from './crates';
import { MaxRects } from './maxRects';
import { bigEnough, boreRoom, finishBore, inBore, mayNest, nestGap, type Disc } from './nest';
import { densityCap, insideOf, lowerLids, makeCrate, snapToRange, type Fit, type StdSize } from './sizes';

/**
 * The tube engine.
 *
 * The model. A column is a stack of gaskets on the crate floor with the stacks nested in its bore (and in theirs).
 * Cardboard goes in sheets (`sheet` mm thick) as wide as the column's square, the biggest gasket's: one under the first
 * `every` gaskets of every stack in the column, one under the next `every`, and so on — a plane of gaskets on each
 * sheet, the nested ones lying on it beside the one round them, the same way on every plane; a sheet's holes are the
 * bores with nothing on that plane in them. A plane is as high as the thickest of its stacks' gaskets on it, the
 * column the sum of its planes and sheets. A stack nested in a bore has at most as many gaskets as the stack round it
 * (it never rises above it). A tube is the gaskets of one stack: one size, or one on another where the upper is at
 * most `stackPct` % smaller in OD than the one under it (the bigger always under) and bears on its ring all round, not
 * on the cardboard over its bore (see `onTo`); in its bore stand tubes of smaller
 * sizes, each clear of the bore and of each other by the nesting gap, and in theirs smaller ones again. A column's
 * square stands apart from the next by the floor gap and from the walls by the wall gap, under the lid.
 *
 * The problem. Fewest crates first, then the least volume:
 *
 *   min  number of crates
 *   s.t. every gasket in exactly one tube; each tube one size, under its crate's lid
 *        each tube on its crate's floor (squares apart, inside the walls) or in a bore that takes it
 *          (gasket over 6"; OD `nestStep` smaller; its gap clear all round; never in a ribbed gasket: a size's plain
 *          lines go at the bottom of its tube, ribbed ones on them, and what stands in the bore stays under the ribs)
 *        each crate a box from the list (a crate made to measure only round a gasket no box takes), ≤ 300 kg
 *
 * No plan has fewer crates than the bound
 *
 *   LB = max( ⌈ total kg / 300 ⌉ ,  Σ over the big sizes ⌈ their height / the highest lid that takes them ⌉ )
 *
 * (a big size: two of it side by side fit no box, and no bore in the order takes it — each of its tubes is a crate).
 *
 * The search. A crate is filled from a box: the biggest gasket left on its floor, then every size, widest first,
 * into the bores that take it (the tightest first, or a road with the roomiest first, or the heaviest sizes first
 * so the big bores carry weight), then onto the floor if any is left; tubes filled to the lid, the crate to 300 kg.
 * The box is then the smallest on the list that takes the same columns. A beam search builds the crates: at each
 * crate the few best ways (a box taking all that is left; the one taking the most; the smallest taking nearly as
 * much; the heaviest), the most hopeful roads kept by the crates made plus the bound on what is left. Then large
 * neighbourhood search: the emptiest crates and a few others emptied and filled again by a wider search, a plan
 * kept when it has fewer crates (or as many, the weight gathered into fewer); it stops at the bound, or when
 * nothing has improved for a while. Last, a column standing on its own that a free bore takes goes in it.
 */

const IN = 25.4;
const E = 1e-6;
/** A plan of the sheets of a column: where each lies (mm), the gasket each plane starts at, and how high the column is. */
export interface Planes {
  at: number[];
  from: number[];
  height: number;
}
/**
 * Where a column's sheets go, counted in gaskets from the floor of its bottom stack (`runs`: its sizes, bottom up, as
 * counts): one under every `every` gaskets of a size, and one under the first gasket of a size put on another.
 */
export function sheetStarts(runs: number[], every: number): number[] {
  const out: number[] = [];
  let j = 0;
  for (const n of runs) {
    for (let k = 0; k < n; k += every) out.push(j + k);
    j += n;
  }
  return out;
}
/**
 * The planes of a column of stacks (each the bodies of its gaskets, bottom up, every stack's k-th gasket level with
 * the bottom stack's): a sheet at each of `from`, each plane as high as the most its stacks' gaskets on it take.
 */
export function planesOf(stacks: number[][], sheet: number, from: number[]): Planes {
  const at: number[] = [];
  let z = 0;
  from.forEach((lo, k) => {
    const hi = k + 1 < from.length ? from[k + 1] : Infinity;
    at.push(z);
    let most = 0;
    for (const b of stacks) {
      let sum = 0;
      for (let j = lo; j < Math.min(b.length, hi); j++) sum += b[j];
      most = Math.max(most, sum);
    }
    z += sheet + most;
  });
  return { at, from, height: z };
}
type At = { x: number; y: number };

/** A gasket size: its lines, one OD and bore (plain ones first, then those with ribs across the bore). */
interface TSize {
  i: number;
  od: number;
  bore: number;
  proto: Pile;
  lines: TLine[];
  stack: boolean;
  /** Takes tubes in its bore (over `nestFrom`, stackable, a line without ribs). */
  host: boolean;
  /** May stand in a bore. */
  nests: boolean;
  /** Clear space round it in a bore, to the bore and to its neighbours. */
  g: number;
  /** The highest lid of a box that takes it on its floor (0: none). */
  tall: number;
  /** Soft cut (sheet: fibre, PTFE, graphite, rubber): it bends where nothing is under it, so it lies on a ring. */
  limp: boolean;
  /** A ring joint: a narrow flat (octagonal) or a round top (oval), no ring to stand on: only its own size goes on it. */
  edge: boolean;
  /** A kit or a gasket of no known kind: only with its own size, under or over. */
  own: boolean;
}
interface TLine {
  i: number;
  proto: Pile;
  /** One gasket's own height, without cardboard. */
  body: number;
  /** Its height with its share of the sheets (body + sheet / every): no stack of n is lower than n of these. */
  pitch: number;
  /** A stack of this one gasket alone: on its sheet. */
  one: number;
  kg: number;
  z: TSize;
}
/** Lines one on another (one size, or smaller ones within `stackPct` on a bigger), on the crate floor or in a bore; tubes in its own bore. */
interface Tube {
  /** The size at the bottom: the biggest, its square. */
  z: TSize;
  segs: { l: TLine; n: number }[];
  /** Its gaskets. */
  n: number;
  /** Its own height, on its sheets, as if alone. */
  h: number;
  kg: number;
  kids: Tube[];
  discs: Disc[];
  /** Where its kids stand in its bore, from its middle, as laid out so far. */
  plan: At[];
  /** The column it stands in (the bottom stack; missing: it is the bottom stack). */
  col?: Tube;
  /** A column standing on this one, a bottom column's top (its own first sheet between them): a tower on one floor spot. */
  up?: Tube;
}
/** A tube on the floor (with all in its bore), its square's corner inside the crate. */
interface Col {
  root: Tube;
  x: number;
  y: number;
}
/** A crate being planned: its box (null: made to measure), its columns, and the pool left after it. */
interface Crt {
  box: StdSize | null;
  inner: { L: number; W: number; H: number };
  cols: Col[];
  kg: number;
  env: number;
  after: Int32Array;
}
type Mode = { heavy: boolean; roomy: boolean; save: boolean };
const MODES: Mode[] = [
  { heavy: false, roomy: false, save: false },
  { heavy: true, roomy: false, save: false },
  { heavy: false, roomy: true, save: false },
  { heavy: false, roomy: false, save: true },
];

/** Tiny seeded random numbers: the same order gives the same plan. */
function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** How the deep search is getting on, for a page to show: the best plan so far against the least any plan can have. */
export interface DeepProgress {
  phase: 'nesting' | 'tree' | 'improving' | 'tidying' | 'done';
  ms: number;
  budget: number;
  /** The best plan so far: its crates, m³, gaskets nested (null: none yet). */
  crates: number | null;
  m3: number | null;
  nested: number | null;
  /** No plan has fewer crates than this (the weight over 300 kg, the big rings that share no floor). */
  bound: number;
  /** Branches of the crate tree looked at, and the ways of nesting tried of all there are. */
  nodes: number;
  tried: number;
  of: number;
}
/** Set by whoever runs a deep search (the planner's worker) to hear how it goes; null: nobody listens. */
export const deepProgress: { on: ((p: DeepProgress) => void) | null } = { on: null };

export function packTubes(piles: Pile[], s: Settings, deckW: number, list: StdSize[]): Crate[] {
  /**
   * The deep search (`deep`): for as long as `searchSec` allows, every stack height, both ways of filling bores and
   * three ways of spreading sizes over stacks, each crated by a tree of the planner's own moves (every box height, four
   * orders of filling each crate) searched branch and bound — a branch is cut where its crates and the least the rest
   * needs cannot beat the best plan found; then the plan improved and gone over as a packer would, for longer. Every
   * rule holds throughout: the tree only puts together what the moves already check.
   */
  const deep = !!s.deep;
  const tStart = now();
  const budgetMs = (s.searchSec ?? 60) * 1000;
  let phase: DeepProgress['phase'] = 'nesting';
  let nodes = 0;
  let tried = 0;
  let ofV = 0;
  let lbAll = 0;
  let lastReport = -Infinity;
  let bestSeen: Crt[] | null = null;
  const report = (force = false) => {
    if (!deep || !deepProgress.on) return;
    const t = now();
    if (!force && t - lastReport < 300) return;
    lastReport = t;
    deepProgress.on({
      phase,
      ms: t - tStart,
      budget: budgetMs,
      crates: bestSeen ? bestSeen.length : null,
      m3: bestSeen ? +(sumVol(bestSeen) / 1e9).toFixed(3) : null,
      nested: bestSeen ? nestedOf(bestSeen) : null,
      bound: lbAll,
      nodes,
      tried,
      of: ofV,
    });
  };
  /** A plan found: the best so far if it beats the last (fewest crates, most nested, fewest stacks of their own, least volume). */
  const seen = (cs: Crt[] | null) => {
    if (!deep || !cs) return;
    if (fewer(cs, bestSeen)) bestSeen = cs;
    report();
  };
  const listed = [...list].filter((b) => b.L > 0 && b.W > 0 && b.H > 0 && Math.min(b.L, b.W) * IN <= deckW + 1e-6).sort((a, b) => a.L * a.W * a.H - b.L * b.W * b.H);
  const gap = s.sizeGap ?? s.pile;
  const wall = s.sizeGap ?? s.wall;
  const top = s.sizeTop ?? s.top;
  const sideWood = s.sizeWall ?? 12;
  const baseWood = s.sizeBase ?? 25;
  const odStep = s.nestStep ?? 0;
  const sheet = Math.max(0, s.sheet);
  const every = Math.max(1, Math.round(s.sheetEvery ?? 1));
  /** How much smaller in OD a gasket may be than the one it stands on (a share; 0: only its own size). */
  const mix = Math.max(0, s.stackPct ?? 0) / 100;
  const volOf = (b: StdSize) => b.L * b.W * b.H * IN ** 3;
  const capOf = (outer: { L: number; W: number; H: number }) => {
    const dense = densityCap(outer, s);
    return { kg: Math.min(s.crateMaxKg, dense), first: dense };
  };
  // a box's inside and what it may carry, by its size (asked again and again: kept)
  const keyB = (b: StdSize) => `${b.L}x${b.W}x${b.H}`;
  const insides = new Map<string, { L: number; W: number; H: number }>();
  const caps = new Map<string, { kg: number; first: number }>();
  const inOf = (b: StdSize) => {
    const k = keyB(b);
    if (!insides.has(k)) insides.set(k, insideOf(b, s));
    return insides.get(k)!;
  };
  const capB = (b: StdSize) => {
    const k = keyB(b);
    if (!caps.has(k)) caps.set(k, capOf({ L: b.L * IN, W: b.W * IN, H: b.H * IN }));
    return caps.get(k)!;
  };

  /**
   * Free sizes (`freeSizes`, on): a crate may be any size in whole inches between the list's least and greatest side
   * and height, its short side no wider than the deck. Each is filled in the biggest such box at each height on the
   * list, then cut to the tightest whole-inch box round what it holds (its floor plan laid out afresh, its height
   * from its tallest stack). Off: only the sizes on the list.
   */
  const sides = list.flatMap((b) => [b.L, b.W]).filter((v) => v > 0);
  const range = sides.length
    ? {
        minS: Math.ceil(Math.min(...sides) - 1e-9),
        maxS: Math.floor(Math.max(...sides) + 1e-9),
        minH: Math.ceil(Math.min(...list.map((b) => b.H)) - 1e-9),
        maxH: Math.floor(Math.max(...list.map((b) => b.H)) + 1e-9),
        maxW: Math.min(Math.floor(Math.max(...sides) + 1e-9), Math.floor(deckW / IN + 1e-9)),
      }
    : null;
  const free = s.freeSizes !== false && !!range && range.maxW >= range.minS && range.maxH >= range.minH;
  /**
   * A free size is square, as the works' boxes are (146 of 151 in the history), and at most `crateSlack` inches wider
   * than its biggest gasket (theirs: 5 in as a rule, 14 in for nine in ten): the side, in inches, for a biggest gasket of
   * OD `od`, never under what that gasket needs nor over the deck.
   */
  const slackIn = Math.max(0, s.crateSlack ?? 14);
  const sideFor = (od: number, slack = slackIn) => {
    const need = Math.max(range?.minS ?? 0, Math.ceil((od + 2 * wall + 2 * sideWood) / IN - 1e-9));
    return Math.min(range?.maxW ?? need, Math.max(need, Math.floor(od / IN + slack + 1e-9)));
  };
  /**
   * The most a column of gasket `od` may weigh: the crate limit, and no more than the biggest crate that gasket allows
   * carries at the density limit (a free size: its square at the greatest height), so some crate always takes it.
   */
  const colCap = (od: number) => (free && range ? Math.min(s.crateMaxKg, capB({ L: sideFor(od), W: sideFor(od), H: highest(sideFor(od)) }).kg) : s.crateMaxKg);
  /** The highest a free size `side` inches across may be (inches): the list's highest, and no higher than `crateTall` allows. */
  function highest(side: number) {
    const most = Math.max(0, s.crateTall ?? 0);
    return Math.min(range?.maxH ?? Infinity, most > 0 ? Math.floor(Math.max(12, most * side) + 1e-9) : Infinity);
  }
  /** The floor a free size of side `side` (inches) leaves for squares (mm), each square with its gap. */
  const floorOf = (side: number) => side * IN - 2 * sideWood - 2 * wall + gap;
  const boxes: StdSize[] = free
    ? [...new Set(listed.map((b) => Math.min(range!.maxH, Math.ceil(b.H - 1e-9))))].sort((a, b) => a - b).map((H) => ({ L: range!.maxS, W: range!.maxW, H }))
    : listed;
  /** Stacks standing on their own, crate by crate: fewer is more nested (nesting first: before the least volume). */
  const ownOf = (cs: Crt[]) => cs.reduce((a, c) => a + c.cols.length, 0);

  // the lines and the sizes, widest first
  const hosts = (p: Pile) => s.nest && p.stack && !p.rib && !(s.nestMax > 0 && p.od > s.nestMax) && bigEnough(p, s);
  const lines: TLine[] = [];
  const counts: number[] = [];
  const byLine = new Map<string, number>();
  const bySize = new Map<string, TSize>();
  for (const p of piles) {
    if (!(p.n > 0)) continue;
    const at = byLine.get(p.line);
    if (at !== undefined) {
      counts[at] += p.n;
      continue;
    }
    // (ribs or none, one size: the same OD and bore stand on one another)
    const key = `${p.od.toFixed(1)}x${p.bore.toFixed(1)}x${p.stack ? 1 : 0}`;
    let z = bySize.get(key);
    if (!z) {
      z = { i: 0, od: p.od, bore: p.bore, proto: p, lines: [], stack: p.stack, host: hosts(p), nests: p.stack && mayNest(p, s), g: Math.max(nestGap(p, s), s.pile), tall: 0, limp: false, edge: false, own: false };
      bySize.set(key, z);
    }
    if (p.family === 'SC') z.limp = true;
    if (p.family === 'RTJ') z.edge = true;
    if (p.family === 'ISK' || p.family === 'PLUG' || p.family === 'OTHER') z.own = true;
    const body = Math.max(0.1, p.body ?? (p.pitch ?? p.thk + s.sheet) - sheet / every);
    const l: TLine = { i: lines.length, proto: p, body, pitch: body + sheet / every, one: body + sheet, kg: p.kg / p.n, z };
    byLine.set(p.line, l.i);
    lines.push(l);
    counts.push(p.n);
    z.lines.push(l);
  }
  const sizes = [...bySize.values()].sort((a, b) => b.od - a.od || a.bore - b.bore);
  sizes.forEach((z, i) => (z.i = i));
  for (const z of sizes) {
    // plain lines first, at the bottom of a tube; a size hosts if it has a plain line
    z.lines.sort((a, b) => (a.proto.rib ? 1 : 0) - (b.proto.rib ? 1 : 0) || a.i - b.i);
    const plain = z.lines.find((l) => !l.proto.rib);
    z.proto = (plain ?? z.lines[0]).proto;
    z.host = !!plain && hosts(plain.proto);
  }
  for (const z of sizes)
    for (const b of boxes) {
      const inner = inOf(b);
      if (Math.min(inner.L, inner.W) >= z.od + 2 * wall - E) z.tall = Math.max(z.tall, inner.H - top);
    }
  const goesIn = (z: TSize, h: TSize) => h.host && z.nests && z !== h && z.od <= h.od - odStep + E && z.od / 2 + z.g <= h.bore / 2 + E;
  /**
   * Size z may stand on size u: the same size; or both stackable, z no bigger and at most `mix` smaller in OD, and ring
   * on ring — the cardboard sheet between them is no floor over u's bore:
   * - z's outer radius at least `ringBear` (40 mm) past u's bore radius: R_z − r_u ≥ 40 mm, the works' rule;
   * - if asked (`ringWidth`, 0: not), z's ring at least that share of u's width;
   * - nothing of another size on a ring joint (a narrow flat or a round top), nor with a kit or a gasket of no known kind.
   * A stack of several sizes holds nothing in its bore and stands in none: sizes are stacked, or nested, not both.
   */
  const bear = Math.max(0, s.ringBear ?? 40);
  const widthMin = Math.max(0, s.ringWidth ?? 0);
  const ringOn = (z: TSize, u: TSize) => {
    if (z.own || u.own || u.edge) return false;
    const wu = (u.od - u.bore) / 2;
    const wz = (z.od - z.bore) / 2;
    return z.od / 2 - u.bore / 2 >= bear - E && wz >= widthMin * wu - E;
  };
  const onTo = (z: TSize, u: TSize) => z === u || (mix > 0 && z.stack && u.stack && z.od <= u.od + E && u.od - z.od <= mix * u.od + E && ringOn(z, u));
  const tallest = Math.max(0, ...boxes.map((b) => inOf(b).H - top));
  /**
   * The order's sizes as a partial order: j ⊏ i, j goes in i's bore (`goesIn`), which is transitive. Each size's level
   * (Mirsky): 0 if nothing of the order goes in its bore, else one more than the highest level that does — the least
   * number of layers into which the sizes split with none in a layer going in another, and the longest chain of
   * nesting the order allows. The packers' classes are these levels: small (0), medium (1), big (2 and over), cut
   * from the order's own sizes, no threshold.
   */
  const BIG = 2;
  const levelOf = new Int16Array(sizes.length);
  {
    // (sizes go in bores only of bigger sizes: by OD up, each size's inside ones already have their levels)
    for (const z of [...sizes].sort((a, b) => a.od - b.od || b.bore - a.bore)) {
      let lv = 0;
      for (const y of sizes) if (y !== z && goesIn(y, z)) lv = Math.max(lv, levelOf[y.i] + 1);
      levelOf[z.i] = lv;
    }
  }
  const cls = Int8Array.from(levelOf, (lv) => Math.min(BIG, lv));
  /** The other sizes each size may stand on. */
  const standsOn = sizes.map((z) => new Set(sizes.filter((u) => u !== z && onTo(z, u))));
  /** The packers' groups a crate keeps to: big ones (1), or medium and small ones together (0). */
  const grp = (t: Tube) => (cls[t.z.i] === BIG ? 1 : 0);

  const pool0 = Int32Array.from(counts);
  const zOf = (left: Int32Array) => {
    const zl = new Int32Array(sizes.length);
    for (const l of lines) zl[l.z.i] += left[l.i];
    return zl;
  };
  const kgLeft = (left: Int32Array) => lines.reduce((a, l) => a + left[l.i] * l.kg, 0);
  const empty = (left: Int32Array) => left.every((n) => n <= 0);
  const keyOf = (left: Int32Array) => {
    // (FNV-1a over the counts)
    let h = 2166136261;
    for (let i = 0; i < left.length; i++) {
      h ^= left[i];
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };

  /**
   * The bound on the crates `left` needs: its weight over the crate limit, and the big sizes — two side by side in
   * no box, nested in nothing — one crate to each of their tubes.
   */
  const widest = Math.max(0, ...boxes.map((b) => Math.max(inOf(b).L, inOf(b).W)));
  const big = sizes.map((z) => z.od + gap > (widest - 2 * wall + gap) / 2 && !sizes.some((h) => goesIn(z, h)));
  // (big sizes one may stand on another, a chain from the biggest: one group, sharing columns)
  const chain = new Int32Array(sizes.length).fill(-1);
  for (const z of sizes) {
    if (!big[z.i] || !z.stack) continue;
    const under = sizes.find((u) => u.i < z.i && big[u.i] && u.stack && onTo(z, u));
    chain[z.i] = under ? chain[under.i] : z.i;
  }
  const bound = (left: Int32Array) => {
    if (empty(left)) return 0;
    let n = Math.ceil(kgLeft(left) / s.crateMaxKg - 1e-9);
    let g = 0;
    const zl = zOf(left);
    const groupH = new Map<number, { h: number; tall: number }>();
    for (const z of sizes) {
      if (!big[z.i] || zl[z.i] <= 0) continue;
      if (!z.stack) {
        g += zl[z.i];
        continue;
      }
      const hgt = z.lines.reduce((a, l) => a + left[l.i] * l.pitch, 0);
      const k = chain[z.i];
      const o = groupH.get(k) ?? { h: 0, tall: 0 };
      groupH.set(k, { h: o.h + hgt, tall: Math.max(o.tall, z.tall || tallest) });
    }
    for (const { h, tall } of groupH.values()) g += Math.max(1, Math.ceil(h / Math.max(tall, 1) - 1e-9));
    n = Math.max(n, g, 1);
    return n;
  };

  // a bore's plan with one more disc (kept for the order: asked again and again)
  const plans = new Map<string, At[] | null>();
  const withOne = (h: Tube, z: TSize, through = false): At[] | null => {
    const secs = through ? sectionsOf(h) : [];
    const B = (secs.length ? Math.min(boreOf(h), ...secs.map((x) => x.z.bore)) : boreOf(h)) / 2;
    const r = z.od / 2;
    const discs = [...h.discs, { r, g: z.g }];
    if (h.discs.every((d) => Math.abs(d.r - r) <= 0.5 && Math.abs(d.g - z.g) <= 0.5) && discs.length > boreRoom(B, r, z.g)) return null;
    // (the discs with half their clear space round them cannot overlap, and lie in the bore less half the least)
    const least = Math.min(...discs.map((d) => d.g));
    if (discs.reduce((a, d) => a + (d.r + d.g / 2) ** 2, 0) > (B - least / 2) ** 2 + 1e-6) return null;
    // (by the narrowest bore its stacks pass, not its bottom size's)
    const key = `${B}|${discs.map((d) => `${d.r},${d.g}`).join(';')}`;
    if (!plans.has(key)) plans.set(key, inBore(B, discs, h.plan));
    return plans.get(key)!;
  };
  /** How many stacks of size z a tube's bore still takes, side by side, with what stands there already (at most 12). */
  const boreTakes = (h: Tube, z: TSize, most = 12): number => {
    const B = boreOf(h) / 2;
    const r = z.od / 2;
    const discs = [...h.discs];
    let k = 0;
    while (k < Math.min(12, most)) {
      discs.push({ r, g: z.g });
      const least = Math.min(...discs.map((d) => d.g));
      if (discs.reduce((a, d) => a + (d.r + d.g / 2) ** 2, 0) > (B - least / 2) ** 2 + 1e-6) break;
      const key = `${B}|${discs.map((d) => `${d.r},${d.g}`).join(';')}`;
      if (!plans.has(key)) plans.set(key, inBore(B, discs, h.plan));
      if (!plans.get(key)) break;
      k++;
    }
    return k;
  };
  /** A tube's sizes, bottom up, as counts: one run to each size put on another. */
  const runsOf = (segs: { l: TLine; n: number }[]) => {
    const out: number[] = [];
    let prev: TSize | null = null;
    for (const x of segs) {
      if (x.l.z === prev) out[out.length - 1] += x.n;
      else out.push(x.n);
      prev = x.l.z;
    }
    return out;
  };
  /** Where a column's sheets go (as counts from its floor): its bottom stack's runs, a sheet to every `every` of a size. */
  const startsOf = (root: Tube) => (sheet > 0 ? sheetStarts(runsOf(root.segs), every) : [0]);
  /** A tube's own height, on its sheets: its gaskets, a sheet to every `every` of a size and one under each size put on another. */
  const ownH = (segs: { l: TLine; n: number }[]) => {
    let b = 0;
    for (const x of segs) b += x.n * x.l.body;
    return b + runsOf(segs).reduce((a, n) => a + Math.ceil(n / every - 1e-9), 0) * sheet;
  };
  /** A tube and all that stands in it: in the column `root`. */
  const setCol = (t: Tube, root: Tube) => {
    t.col = t === root ? undefined : root;
    t.kids.forEach((k) => setCol(k, root));
  };
  const bodies = (t: Tube, out: number[][]) => {
    const b: number[] = [];
    for (const x of t.segs) for (let k = 0; k < x.n; k++) b.push(x.l.body);
    out.push(b);
    t.kids.forEach((k) => bodies(k, out));
    return out;
  };
  /** The most gaskets of one height (`body`) a stack takes under T, on their sheets. */
  /**
   * A column no taller than `stackSlim` times its width, its bottom gasket's OD (0: no limit): a slender stack tips and
   * buckles in transit — the works' own stacks of small gaskets go up to some six times their width, leaning on each
   * other. Never less than one gasket on its sheet.
   */
  const slim = Math.max(0, s.stackSlim ?? 0);
  /** The most sizes one stack holds (`stackSizes`): a stack of many sizes is a stack of small steps nobody can unpack in order. */
  const maxSizes = Math.max(1, Math.round(s.stackSizes ?? 3));
  const kinds = (segs: { l: TLine }[]) => new Set(segs.map((x) => x.l.z)).size;
  /** And no higher than a crate of its width may be (`crateTall`): its widest crate's side, over a foot of lid. */
  const tallCap = (od: number) => (tallMost > 0 && free ? highest(sideFor(od)) * IN - top - baseWood : Infinity);
  const slimCap = (z: TSize) =>
    Math.max(
      Math.min(slim > 0 ? slim * z.od : Infinity, tallCap(z.od)),
      ...z.lines.map((l) => l.one),
    );
  const Tc = (root: Tube, T: number) => Math.min(T, slimCap(root.z));
  const mostUnder = (body: number, T: number) => {
    let n = Math.floor(T / (body + sheet / every) + 1e-9);
    while (n > 0 && n * body + Math.ceil(n / every - 1e-9) * sheet > T + E) n--;
    return n;
  };
  /**
   * A column's height: its planes, each as high as the most any of its stacks has on it, and the sheets — as
   * `planesOf` reckons it, from the stacks' runs of one gasket (asked again and again while stacks are filled).
   */
  const colH = (root: Tube): number => ownColH(root) + (root.up ? colH(root.up) : 0);
  /** A column's own height, without what stands on it. */
  const ownColH = (root: Tube): number => {
    if (!root.kids.length) return root.h;
    // each stack's runs: from gasket s to e (not e), each gasket `b` high
    const stacks: { s: number; e: number; b: number }[][] = [];
    const walk = (t: Tube) => {
      const runs: { s: number; e: number; b: number }[] = [];
      let j = 0;
      for (const x of t.segs) {
        runs.push({ s: j, e: j + x.n, b: x.l.body });
        j += x.n;
      }
      stacks.push(runs);
      t.kids.forEach(walk);
    };
    walk(root);
    const from = startsOf(root);
    let h = 0;
    for (let k = 0; k < from.length; k++) {
      const lo = from[k];
      const hi = k + 1 < from.length ? from[k + 1] : Infinity;
      let most = 0;
      for (const r of stacks) {
        let sum = 0;
        for (const x of r) {
          const n = Math.min(hi, x.e) - Math.max(lo, x.s);
          if (n > 0) sum += n * x.b;
        }
        if (sum > most) most = sum;
      }
      h += sheet + most;
    }
    return h;
  };
  /**
   * How many gaskets what stands in a tube's bore may have: as many as the tube has, up to the plane under its first
   * gasket that takes nothing in its bore (ribs across it, or a size too small to nest in).
   */
  /** How far a stack through a D-stack's bores may stand under its whole height (`stackEven`, an inch). */
  const near = Math.max(0, s.stackEven ?? 25);
  /** A stack's own height: its gaskets (and its sheets, if any). */
  const stackH = (t: Tube) => ownH(t.segs);
  /**
   * A tube's sections, bottom up, as far as what stands in its bore may rise (to its first ribbed gasket, or one of a
   * size that takes nothing): each size and the height its top reaches over the tube's floor. One size, one section;
   * a D-stack (up to three sizes one on another), one to a size.
   */
  const sectionsOf = (t: Tube): { z: TSize; top: number }[] => {
    const out: { z: TSize; top: number }[] = [];
    const segs: { l: TLine; n: number }[] = [];
    for (const x of t.segs) {
      if (x.l.proto.rib || !x.l.z.host) break;
      segs.push(x);
      const top = ownH(segs);
      const last = out[out.length - 1];
      if (last && last.z === x.l.z) last.top = top;
      else out.push({ z: x.l.z, top });
    }
    return out;
  };
  /**
   * Where a stack of size z may stand in tube t's bore: in the bottom size's bore, no higher than that size's top
   * (`bottom`); or, if every size's bore takes it, through them all, its top within an inch under the whole (`total`).
   * Null: in no bore of t.
   */
  const roomIn = (t: Tube, z: TSize): { bottom: number; total: number; through: boolean } | null => {
    const secs = sectionsOf(t);
    if (!secs.length || !goesIn(z, secs[0].z)) return null;
    const bottom = secs[0].top;
    const total = secs[secs.length - 1].top;
    return { bottom, total, through: secs.length > 1 && secs.every((x) => goesIn(z, x.z)) };
  };
  /** A stack of size z, H high, may stand in t's bore: up to the bottom size's top, or through every bore to within an inch of the whole. */
  const heightOK = (t: Tube, z: TSize, H: number): boolean => {
    const r = roomIn(t, z);
    if (!r) return false;
    if (s.nestAbove) return true;
    return H <= r.bottom + E || (r.through && H >= r.total - near - E && H <= r.total + E);
  };
  /** What stands in t's bore, each as high as it may be. */
  const kidsOK = (t: Tube) => t.kids.every((k) => heightOK(t, k.z, stackH(k)));
  /** The bore what stands in a tube is laid out in: its bottom size's; the narrowest of all its sizes' once a stack rises through them. */
  const boreOf = (t: Tube): number => {
    const secs = sectionsOf(t);
    if (!secs.length) return t.z.bore;
    return t.kids.some((k) => stackH(k) > secs[0].top + E) ? Math.min(...secs.map((x) => x.z.bore)) : secs[0].z.bore;
  };
  /** Size z may stand in tube h's bore (in its bottom size's, at least). */
  const goesInT = (z: TSize, h: Tube) => !!roomIn(h, z);
  /**
   * Nested stacks of one size in one bore filled one at a time (the packers' maximum occupancy): what stood in two
   * bores, now one, as few stacks as the bottom size's height allows — each as high as it goes before the next is
   * begun — so the bore keeps room for more. A tube with its kids so regrouped, laid out afresh (new kid objects: the
   * old ones are left as they were), or the same tube where nothing joins or the layout does not take it.
   */
  const refill = (t: Tube): Tube => {
    const r0 = sectionsOf(t);
    if (!r0.length || t.kids.length < 2) return t;
    const leaf = (k: Tube) => !k.kids.length && !k.up && k.segs.every((x) => x.l.z === k.z);
    const groups = new Map<TSize, number[]>();
    t.kids.forEach((k, i) => {
      const r = leaf(k) ? roomIn(t, k.z) : null;
      // (a stack rising through every size stays as it is)
      if (!r || stackH(k) > r.bottom + E) return;
      groups.set(k.z, [...(groups.get(k.z) ?? []), i]);
    });
    const keep = new Set(t.kids.map((_, i) => i));
    const made: Tube[] = [];
    for (const [z, idx] of groups) {
      if (idx.length < 2) continue;
      const cap = roomIn(t, z)!.bottom;
      // (its plain gaskets under its ribbed ones, the tallest lines first)
      const pool = idx.flatMap((i) => t.kids[i].segs.map((x) => ({ ...x }))).sort((x, y) => (x.l.proto.rib ? 1 : 0) - (y.l.proto.rib ? 1 : 0));
      const out: { l: TLine; n: number }[][] = [];
      let cur: { l: TLine; n: number }[] = [];
      for (const x of pool) {
        let left = x.n;
        while (left > 0) {
          let m = left;
          while (m > 0 && ownH([...cur, { l: x.l, n: m }]) > cap + E) m--;
          if (m === 0) {
            if (!cur.length) return t;
            out.push(cur);
            cur = [];
            continue;
          }
          const last = cur[cur.length - 1];
          if (last && last.l === x.l) last.n += m;
          else cur.push({ l: x.l, n: m });
          left -= m;
        }
      }
      if (cur.length) out.push(cur);
      if (out.length >= idx.length) continue;
      idx.forEach((i) => keep.delete(i));
      for (const segs of out)
        made.push({ z, segs, n: segs.reduce((a, x) => a + x.n, 0), h: ownH(segs), kg: segs.reduce((a, x) => a + x.n * x.l.kg, 0), kids: [], discs: [], plan: [] });
    }
    if (!made.length) return t;
    const kids = [...t.kids.filter((_, i) => keep.has(i)), ...made];
    const discs = [...t.discs.filter((_, i) => keep.has(i)), ...made.map((k) => ({ r: k.z.od / 2, g: k.z.g }))];
    const u: Tube = { ...t, kids, discs, plan: [] };
    if (!kidsOK(u)) return t;
    const plan = inBore(boreOf(u) / 2, discs);
    if (!plan) return t;
    u.plan = plan;
    return u;
  };
  const kgOf = (t: Tube): number => t.kg + t.kids.reduce((a, k) => a + kgOf(k), 0) + (t.up ? kgOf(t.up) : 0);
  const envOf = (t: Tube): number => t.z.od * t.z.od * t.h + t.kids.reduce((a, k) => a + envOf(k), 0) + (t.up ? envOf(t.up) : 0);
  /** The column at the top of a tower. */
  const topCol = (t: Tube): Tube => (t.up ? topCol(t.up) : t);
  /** Something nested in it, or in a column standing on it. */
  const holds = (t: Tube): boolean => t.kids.length > 0 || (!!t.up && holds(t.up));
  /**
   * Column `upper` may stand on column `lower`, on its own sheet: both plain stacks — stacked or nested, not both: a
   * stack holding nested gaskets carries nothing and stands on nothing — its bottom ring on `lower`'s top ring wholly
   * (a ring as wide under it) or as a size may stand on it (`onTo`: its own size, or `stackPct` smaller, `ringBear` past
   * its bore, its ring about as wide); no wider, nothing on a ring joint, nor with a kit or a gasket of no known kind,
   * nor on a gasket that carries nothing.
   */
  const carries = (lower: Tube, upper: Tube): boolean => {
    if (lower.kids.length || holds(upper)) return false;
    const ub = upper.segs[0]?.l.z;
    const lt = lower.segs[lower.segs.length - 1]?.l.z;
    if (!ub || !lt || !ub.stack || ub.own || ub.od > lower.z.od + E) return false;
    if (upper.segs.some((x) => !x.l.proto.stack) || lower.segs.some((x) => !x.l.proto.stack)) return false;
    if (lt.edge || lt.own) return false;
    return (lt.bore / 2 <= ub.bore / 2 + E && lt.od / 2 >= ub.od / 2 - E) || onTo(ub, lt);
  };
  const within = (t: Tube, x: Tube): boolean => t === x || t.kids.some((k) => within(k, x));

  /**
   * More of size z on tube t (its lines, plain first), up to `most` gaskets in all, its column (`root`) no higher than T,
   * within `room` kg (one gasket over it, alone, on an empty tube, up to `first`). How many went on.
   */
  const pile = (t: Tube, root: Tube, z: TSize, T: number, room: number, left: Int32Array, zl: Int32Array, first: number, most: number): number => {
    let put = 0;
    for (const l of z.lines) {
      if (left[l.i] <= 0 || t.n >= most) continue;
      if (!z.stack && t.n > 0) break;
      let cap = Math.min(left[l.i], most - t.n);
      if (!z.stack) cap = Math.min(cap, 1);
      let alone = false;
      if (l.kg > 0) {
        const byKg = Math.floor((room - t.kg) / l.kg + 1e-9);
        alone = byKg < 1 && !t.segs.length && l.kg <= first + E;
        cap = alone ? Math.min(cap, 1) : Math.min(cap, byKg);
      }
      if (cap <= 0) continue;
      // the most that keep the column under T (its height grows with the count: a binary search)
      const seg = { l, n: 0 };
      t.segs.push(seg);
      const fits = (n: number) => {
        seg.n = n;
        t.h = ownH(t.segs);
        return colH(root) <= Tc(root, T) + E;
      };
      let lo = 0;
      let hi = cap;
      if (!fits(1)) hi = 0;
      else {
        lo = 1;
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          if (fits(mid)) lo = mid;
          else hi = mid - 1;
        }
      }
      fits(lo);
      if (lo <= 0) {
        t.segs.pop();
        t.h = ownH(t.segs);
        continue;
      }
      // (a line already on top of the tube: one run)
      const prev = t.segs[t.segs.length - 2];
      if (prev && prev.l === l) {
        prev.n += lo;
        t.segs.pop();
      }
      left[l.i] -= lo;
      zl[z.i] -= lo;
      t.n += lo;
      t.kg += lo * l.kg;
      put += lo;
      if (!z.stack || alone) break; // (a gasket heavier than the crate limit goes alone)
    }
    t.h = ownH(t.segs);
    return put;
  };
  /** A tube of size z, its lines one on another up to T and within `room` kg (one gasket over it, alone, up to `first`), at most `most` gaskets. */
  const makeTube = (z: TSize, T: number, room: number, left: Int32Array, zl: Int32Array, first: number, most = Infinity): Tube | null => {
    const t: Tube = { z, segs: [], n: 0, h: 0, kg: 0, kids: [], discs: [], plan: [] };
    pile(t, t, z, T, room, left, zl, first, most);
    return t.segs.length ? t : null;
  };
  /**
   * A stack of size z in h's bore (its column `root`): no more gaskets than h reaches, its column under T, within
   * `room` kg. Laid out in the bore with the rest; null if it does not go in.
   */
  const nestIn = (h: Tube, root: Tube, z: TSize, T: number, room: number, left: Int32Array, zl: Int32Array): Tube | null => {
    const r = roomIn(h, z);
    const line = z.lines.find((l) => left[l.i] > 0);
    if (!r || !line) return null;
    const body = Math.max(...z.lines.filter((l) => left[l.i] > 0).map((l) => l.body));
    const hOf = (n: number) => ownH([{ l: line, n }]);
    // (through every bore, to the whole height, where there are enough of it to stand within an inch of the top; else
    // in the bottom size's bore, up to its top: each stack as full as it may be before another is begun)
    const full = Math.min(zl[z.i], mostUnder(body, r.total));
    const through = r.through && hOf(full) >= r.total - near - E;
    const most = s.nestAbove ? Infinity : through ? full : mostUnder(body, r.bottom);
    if (!(most > 0)) return null;
    const plan = withOne(h, z, through);
    if (!plan) return null;
    const t: Tube = { z, segs: [], n: 0, h: 0, kg: 0, kids: [], discs: [], plan: [], col: root };
    h.kids.push(t);
    pile(t, root, z, T, room, left, zl, 0, most);
    if (!t.segs.length || !heightOK(h, z, stackH(t))) {
      // (as it came short of its height — the weight, the lid — it would stand between the two: given back)
      for (const x of t.segs) {
        left[x.l.i] += x.n;
        zl[x.l.z.i] += x.n;
      }
      h.kids.pop();
      return null;
    }
    h.discs.push({ r: z.od / 2, g: z.g });
    h.plan = plan;
    return t;
  };
  /**
   * The next size up a column's tube, on its top gasket: what is left of z, if z may stand on the size under it, as much
   * as goes under T and within `room` kg. How many went on.
   */
  const topUp = (t: Tube, root: Tube, z: TSize, T: number, room: number, left: Int32Array, zl: Int32Array, most = Infinity): number => {
    const under = t.segs[t.segs.length - 1]?.l.z;
    if (!under || under === z || !onTo(z, under) || t.segs.some((x) => !x.l.proto.stack)) return 0;
    if (!t.segs.some((x) => x.l.z === z) && kinds(t.segs) >= maxSizes) return 0;
    // (a D-stack only on the floor: a nested stack stays of one size)
    if (t !== root) return 0;
    const was = { segs: t.segs.map((x) => ({ ...x })), n: t.n, kg: t.kg };
    const put = pile(t, root, z, T, room, left, zl, 0, t.n + most);
    // (what stands in its bore still under all it reaches, in every size of it it passes, and laid out afresh in its
    // narrowest bore: else as it was)
    const plan = put > 0 && t.kids.length ? inBore(boreOf(t) / 2, t.discs) : t.plan;
    if (put > 0 && (!plan || !kidsOK(t))) {
      for (let i = 0; i < t.segs.length; i++) {
        const add = t.segs[i].n - (was.segs[i]?.n ?? 0);
        left[t.segs[i].l.i] += add;
        zl[t.segs[i].l.z.i] += add;
      }
      t.segs = was.segs;
      t.n = was.n;
      t.kg = was.kg;
      t.h = ownH(t.segs);
      return 0;
    }
    if (plan) t.plan = plan;
    return put;
  };
  /** How many of size z a column would take on top (tried, then undone). */
  const roomFor = (r: Tube, z: TSize, T: number, room: number, left: Int32Array, zl: Int32Array): number => {
    const was = { segs: r.segs.map((x) => ({ ...x })), n: r.n, kg: r.kg, plan: r.plan };
    const k = topUp(r, r, z, T, room, left.slice(), zl.slice());
    r.segs = was.segs;
    r.n = was.n;
    r.kg = was.kg;
    r.plan = was.plan;
    r.h = ownH(r.segs);
    return k;
  };
  /**
   * What is left of size z on columns of a size it may stand on (`stackPct`), only where it saves stacks of its own:
   * on as few of them as take it (the roomiest first), so it stands in no more places than its own stacks would be.
   * `roomOf`: the kg a column may still take. How many went on.
   */
  const onColumns = (cols: Tube[], z: TSize, T: number, roomOf: (r: Tube) => number, left: Int32Array, zl: Int32Array): number => {
    if (mix <= 0 || !z.stack || zl[z.i] <= 0) return 0;
    const N = zl[z.i];
    const most = Math.max(1, mostUnder(Math.max(0, ...z.lines.filter((l) => left[l.i] > 0).map((l) => l.body)), Math.min(T, slimCap(z))));
    const need = Math.ceil(N / most - 1e-9);
    const caps = cols
      .filter((r) => r.segs[r.segs.length - 1].l.z !== z && onTo(z, r.segs[r.segs.length - 1].l.z))
      .map((r) => ({ r, cap: roomFor(r, z, T, roomOf(r), left, zl) }))
      .filter((c) => c.cap > 0)
      .sort((a, b) => b.cap - a.cap);
    let best: { m: number; own: number } | null = null;
    let sum = 0;
    for (let m = 1; m <= Math.min(need, caps.length); m++) {
      sum += caps[m - 1].cap;
      const own = Math.ceil(Math.max(0, N - sum) / most - 1e-9);
      if (m + own <= need && own < need && (!best || own < best.own)) best = { m, own };
    }
    if (!best) return 0;
    let put = 0;
    for (const { r } of caps.slice(0, best.m)) put += topUp(r, r, z, T, roomOf(r), left, zl);
    return put;
  };

  /**
   * Fills a crate with inside `inner` from what is left: the biggest gasket on its floor, then each size into the bores
   * that take it and onto the floor. Null if the biggest does not stand in it.
   */
  const fill = (box: StdSize | null, inner: { L: number; W: number; H: number }, cap: { kg: number; first: number }, pool: Int32Array, mode: Mode): Crt | null => {
    const T = inner.H - top;
    const left = pool.slice();
    const zl = zOf(left);
    const lead = sizes.find((z) => zl[z.i] > 0);
    if (!lead || lead.od + 2 * wall > Math.min(inner.L, inner.W) + E || T <= 0) return null;
    // (a free size: square, as wide as its biggest gasket allows)
    const fl = free ? floorOf(sideFor(lead.od)) : 0;
    const floor = new MaxRects({ x: 0, y: 0, w: free ? fl : inner.L - 2 * wall + gap, h: free ? fl : inner.W - 2 * wall + gap });
    const cols: Col[] = [];
    const open: Tube[] = []; // the tubes with a bore, tightest first
    const rootOf = new Map<Tube, Tube>();
    let kg = 0;
    const openBore: number[] = [];
    const opens = (t: Tube) => {
      if (!t.z.host || !sectionsOf(t).length) return;
      const b = boreOf(t);
      let i = open.length;
      while (i > 0 && openBore[i - 1] > b) i--;
      open.splice(i, 0, t);
      openBore.splice(i, 0, b);
    };
    const make = (z: TSize, high = T) => makeTube(z, high, cap.kg - kg, left, zl, kg <= E ? cap.first : 0);
    const onFloor = (z: TSize) => {
      // first on columns of a size it may stand on, where that saves stacks of its own; then floors of its own
      const was = cols.reduce((a, c) => a + c.root.kg, 0);
      // (the crate's weight as it is at each column: what is put on one is not room for the next)
      const crateNow = () => kg + cols.reduce((a, c) => a + c.root.kg, 0) - was;
      if (onColumns(cols.map((c) => c.root), z, T, (r) => cap.kg - crateNow() + r.kg, left, zl) > 0) kg += cols.reduce((a, c) => a + c.root.kg, 0) - was;
      if (zl[z.i] <= 0 || kg >= cap.kg - E) return;
      while (zl[z.i] > 0 && kg < cap.kg - E) {
        const spot = floor.find(z.od + gap, z.od + gap, false, 'corner');
        if (!spot) return;
        const t = make(z);
        if (!t) return;
        floor.place(spot);
        cols.push({ root: t, x: wall + spot.x, y: wall + spot.y });
        rootOf.set(t, t);
        kg += t.kg;
        opens(t);
      }
    };
    const inBores = (z: TSize) => {
      if (!z.nests || !open.length) return;
      // the bores that take it, tightest first (a road: roomiest first); tubes put in open bores for the sizes after
      const list = open.filter((h) => goesInT(z, h));
      if (mode.roomy) list.reverse();
      for (const h of list) {
        const root = rootOf.get(h)!;
        while (zl[z.i] > 0 && kg < cap.kg - E) {
          const t = nestIn(h, root, z, T, cap.kg - kg, left, zl);
          if (!t) break;
          rootOf.set(t, root);
          kg += t.kg;
          opens(t);
        }
        if (zl[z.i] <= 0 || kg >= cap.kg - E) return;
      }
    };
    // (`save`: a size a bigger one still to come would take in its bore stands on no floor here)
    const saved = (z: TSize) => sizes.some((h) => zl[h.i] > 0 && goesIn(z, h));
    onFloor(lead);
    if (!cols.length) return null;
    const kgBy = mode.heavy ? sizes.map((z) => z.lines.reduce((a, l) => a + left[l.i] * l.kg, 0)) : null;
    const order = kgBy ? [...sizes].sort((a, b) => kgBy[b.i] - kgBy[a.i] || b.od - a.od) : sizes;
    for (const z of order) {
      if (kg >= cap.kg - E) break;
      if (zl[z.i] <= 0) continue;
      inBores(z);
      if (zl[z.i] > 0 && !(mode.save && saved(z))) onFloor(z);
    }
    return { box, inner, cols, kg, env: cols.reduce((a, c) => a + envOf(c.root), 0), after: left };
  };

  /** The columns on the floor of box b (the widest first), or null if they do not all go in, under its lid and limit. */
  const placeIn = (cols: Col[], b: StdSize): Col[] | null => {
    const inner = inOf(b);
    const T = inner.H - top;
    const cap = capB(b);
    const kg = cols.reduce((a, c) => a + kgOf(c.root), 0);
    const alone = cols.length === 1 && cols[0].root.segs.length === 1 && cols[0].root.segs[0].n === 1 && !cols[0].root.kids.length;
    if (kg > (alone ? cap.first : cap.kg) + E) return null;
    if (cols.some((c) => c.root.z.od + 2 * wall > Math.min(inner.L, inner.W) + E || colH(c.root) > T + E)) return null;
    const floor = new MaxRects({ x: 0, y: 0, w: inner.L - 2 * wall + gap, h: inner.W - 2 * wall + gap });
    const out: Col[] = [];
    for (const c of [...cols].sort((a, x) => x.root.z.od - a.root.z.od)) {
      const spot = floor.find(c.root.z.od + gap, c.root.z.od + gap, false, 'corner');
      if (!spot) return null;
      floor.place(spot);
      out.push({ root: c.root, x: wall + spot.x, y: wall + spot.y });
    }
    return out;
  };
  /**
   * Free sizes: the tightest whole-inch box in the range round the columns — its height from the tallest of them, its
   * floor the least of the widths that take them: at each width the columns laid out widest first, as close to one
   * end as they go, and the length they need. Null if none in the range takes them.
   */
  /** The columns laid on the floor of a square crate `side` inches across, the widest first, as close to one corner as they go; null if not all go. */
  const layOn = (cols: Col[], side: number): Col[] | null => {
    // (into the corner first; failing that, each into the free space it fills most closely)
    for (const how of ['corner', 'fit'] as const) {
      const floor = new MaxRects({ x: 0, y: 0, w: floorOf(side), h: floorOf(side) });
      const at: Col[] = [];
      for (const c of [...cols].sort((a, x) => x.root.z.od - a.root.z.od)) {
        const d = c.root.z.od + gap;
        const spot = floor.find(d, d, false, how);
        if (!spot) break;
        floor.place(spot);
        at.push({ root: c.root, x: wall + spot.x, y: wall + spot.y });
      }
      if (at.length === cols.length) return at;
    }
    return null;
  };
  /**
   * The shape of a crate of several stacks, as a packer builds it: stacks of like size side by side (the narrowest at
   * least `band` of the widest's OD), level (the lowest at least `level` of the tallest), and the crate no longer than
   * `flatMost` times its height — not a flat tray of many low stacks, hard to lift and to stack. A crate of one stack
   * is as its stack is.
   */
  const band = Math.min(1, Math.max(0, s.sizeBand ?? 0));
  /** Stacks side by side of one of the packers' groups (`sizeGroups`, on): big, or medium and small; off, within `sizeBand` of the widest. */
  const sizeGroups = s.sizeGroups !== false;
  const level = Math.min(1, Math.max(0, s.stackLevel ?? 0));
  const flatMost = Math.max(0, s.crateFlat ?? 0);
  const tallMost = Math.max(0, s.crateTall ?? 0);
  /** Stacks level: the lowest at least `stackLevel` of the tallest, or within `stackEven` mm of it (a packer evens that much with cardboard). */
  const even = Math.max(0, s.stackEven ?? 25);
  const levelOK = (lo: number, hi: number) => lo >= level * hi - E || hi - lo <= even + E;
  const shapeOK = (cols: Col[], box: StdSize | null): boolean => {
    if (box && tallAt(Math.max(box.L, box.W), box.H)) return false;
    if (cols.length < 2) return true;
    // (a leftover — a stack no higher than `stackEven`, a gasket or a few — stands beside any: never a crate of its own
    // for the others' sake; the level and the group asked of the rest)
    const rest = cols.filter((c) => colH(c.root) > even + E);
    let lo = Infinity;
    let hi = 0;
    let nar = Infinity;
    let wid = 0;
    for (const c of rest) {
      const h = colH(c.root);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
      nar = Math.min(nar, c.root.z.od);
      wid = Math.max(wid, c.root.z.od);
    }
    if (rest.length > 1 && (!levelOK(lo, hi) || (sizeGroups ? rest.some((c) => grp(c.root) !== grp(rest[0].root)) : nar < band * wid - E))) return false;
    return !(box && flatAt(Math.max(box.L, box.W), box.H));
  };
  /** A crate `side` by `H` inches too tall: over a foot high and higher than `tallMost` times its side (hard to lift, it tips). */
  function tallAt(side: number, H: number) {
    return tallMost > 0 && H > 12 + 1e-9 && H > tallMost * side + 1e-9;
  }
  /** A crate `side` by `H` inches too flat — where a crate that wide can be made high enough at all (else it is as it must be). */
  function flatAt(side: number, H: number) {
    return flatMost > 0 && side > flatMost * H + 1e-9 && side <= flatMost * (range?.maxH ?? 0) + 1e-9;
  }
  /** A square box `side` inches across for the columns: as high as the tallest asks, within the weight and density limits, of a packer's shape; null if none. */
  const boxFor = (cols: Col[], side: number): StdSize | null => {
    if (!range) return null;
    const tall = Math.max(...cols.map((c) => colH(c.root)));
    const H = Math.max(range.minH, Math.ceil((tall + top + baseWood) / IN - 1e-9));
    if (H > range.maxH) return null;
    if (!shapeOK(cols, { L: side, W: side, H })) return null;
    const kg = cols.reduce((a, c) => a + kgOf(c.root), 0);
    const alone = cols.length === 1 && cols[0].root.segs.length === 1 && cols[0].root.segs[0].n === 1 && !cols[0].root.kids.length;
    const box = { L: side, W: side, H };
    const cap = capB(box);
    return kg > (alone ? cap.first : cap.kg) + E ? null : box;
  };
  /**
   * Free sizes: the least square box in the range round the columns (from side `from`, no wider than `to` nor than
   * their biggest gasket allows): its floor the least that takes them, its height from the tallest. Null if none.
   */
  const tight = (cols: Col[], from = 0, to = Infinity, slack = slackIn): { box: StdSize; cols: Col[] } | null => {
    if (!range || !cols.length) return null;
    const od = Math.max(...cols.map((c) => c.root.z.od));
    const least = Math.max(range.minS, from, Math.ceil((od + 2 * wall + 2 * sideWood) / IN - 1e-9));
    for (let W = least; W <= Math.min(to, sideFor(od, slack)); W++) {
      const at = layOn(cols, W);
      if (!at) continue;
      const box = boxFor(cols, W);
      if (box) return { box, cols: at };
    }
    return null;
  };
  /** The same columns in the smallest box that takes them: the tightest free size, or the smallest on the list (the lowest of its floor). */
  const shrink = (c: Crt): Crt => {
    if (!c.box) return c;
    if (free) {
      const t = tight(c.cols);
      return t ? { ...c, box: t.box, inner: inOf(t.box), cols: t.cols } : c;
    }
    const was = volOf(c.box);
    for (const b of boxes) {
      if (volOf(b) >= was - 1e-6) break;
      const cols = placeIn(c.cols, b);
      if (cols) return { ...c, box: b, inner: inOf(b), cols };
    }
    return c;
  };

  /** A crate made to measure round the biggest gasket left, which no box takes: its bore filled as any other. */
  const madeFor = (pool: Int32Array): Crt => {
    const zl = zOf(pool);
    const lead = sizes.find((z) => zl[z.i] > 0)!;
    const T = Math.max(tallest, ...lead.lines.filter((l) => pool[l.i] > 0).map((l) => l.one));
    const inner = { L: lead.od + 2 * wall, W: lead.od + 2 * wall, H: T + top };
    const r = fill(null, inner, { kg: s.crateMaxKg, first: Infinity }, pool, MODES[0])!;
    // (one column: the floor is the gasket's own square)
    return r;
  };

  /** The frontier of the boxes that take size z: none other is at least as long, as wide and as high. */
  const frontier = (z: TSize, left: Int32Array) => {
    const low = Math.min(...z.lines.filter((l) => left[l.i] > 0).map((l) => l.one));
    const ok = boxes.filter((b) => {
      const i = inOf(b);
      return Math.min(i.L, i.W) >= z.od + 2 * wall - E && i.H - top >= low - E;
    });
    const dims = (b: StdSize) => {
      const i = inOf(b);
      return [Math.max(i.L, i.W), Math.min(i.L, i.W), i.H];
    };
    if (free) {
      // (one floor at every height: the highest, and two lower)
      const hs = ok.map((b) => b.H);
      const pickH = new Set([0.35, 0.65, 1].map((q) => hs[Math.min(hs.length - 1, Math.floor(q * (hs.length - 1)))]));
      return { all: ok, front: ok.filter((b) => pickH.has(b.H)) };
    }
    return {
      all: ok,
      front: ok.filter((b) => {
        const d = dims(b);
        return !ok.some((o) => {
          if (o === b) return false;
          const e = dims(o);
          return e[0] >= d[0] - E && e[1] >= d[1] - E && e[2] >= d[2] - E && (e[0] > d[0] + E || e[1] > d[1] + E || e[2] > d[2] + E);
        });
      }),
    };
  };

  /**
   * The ways to make the next crate from what is left, at most k: a box that takes it all (the smallest), else the one
   * that takes the most, the heaviest, and the smallest that take nearly as much — each in the smallest box that holds it.
   */
  const ways = (left: Int32Array, k: number, wide: boolean): Crt[] => {
    const zl = zOf(left);
    const lead = sizes.find((z) => zl[z.i] > 0)!;
    const { all, front } = frontier(lead, left);
    if (!all.length) return [madeFor(left)];
    const tryBoxes = wide ? all : front;
    const modes = wide ? MODES : MODES.slice(0, 2);
    const got: Crt[] = [];
    const seen = new Set<number>();
    for (const b of tryBoxes)
      for (const m of modes) {
        const r = fill(b, inOf(b), capB(b), left, m);
        if (!r) continue;
        const key = keyOf(r.after);
        if (seen.has(key)) {
          // (the same gaskets taken: the smaller box is kept)
          const o = got.findIndex((x) => keyOf(x.after) === key);
          const sr = shrink(r);
          if (o >= 0 && volOf(sr.box!) < volOf(got[o].box!) - 1e-6) got[o] = sr;
          continue;
        }
        seen.add(key);
        got.push(shrink(r));
      }
    if (!got.length) return [madeFor(left)];
    const done = got.filter((c) => empty(c.after));
    const vol = (c: Crt) => (c.box ? volOf(c.box) : Infinity);
    if (done.length) return [done.reduce((a, c) => (vol(c) < vol(a) - 1e-6 ? c : a))];
    const most = Math.max(...got.map((c) => c.env));
    const smallest = (xs: Crt[]) => xs.reduce((a, c) => (vol(c) < vol(a) - 1e-6 ? c : a));
    const picks = [
      got.reduce((a, c) => (c.env > a.env + 1e-6 || (Math.abs(c.env - a.env) <= 1e-6 && vol(c) < vol(a)) ? c : a)),
      got.reduce((a, c) => (c.kg > a.kg + 1e-6 || (Math.abs(c.kg - a.kg) <= 1e-6 && c.env > a.env) ? c : a)),
      smallest(got.filter((c) => c.env >= most * 0.85 - 1e-6)),
      smallest(got.filter((c) => c.env >= most * 0.7 - 1e-6)),
      smallest(got.filter((c) => c.env >= most * 0.5 - 1e-6)),
    ];
    const out: Crt[] = [];
    for (const p of picks) if (out.length < k && !out.includes(p)) out.push(p);
    return out;
  };

  type Road = { left: Int32Array; steps: Crt[]; vol: number; lb: number };
  /** The crates for `pool`: a beam search, `width` roads kept at each crate. */
  const solve = (pool: Int32Array, width: number, wide: boolean, deadline: number): Crt[] => {
    let beam: Road[] = [{ left: pool, steps: [], vol: 0, lb: bound(pool) }];
    let best: Road | null = null;
    while (beam.length) {
      const next: Road[] = [];
      for (const r of beam) {
        if (empty(r.left)) {
          if (!best || r.steps.length < best.steps.length || (r.steps.length === best.steps.length && (ownOf(r.steps) < ownOf(best.steps) || (ownOf(r.steps) === ownOf(best.steps) && r.vol < best.vol)))) best = r;
          continue;
        }
        // (past the time allowed: one way only, the first)
        const w = ways(r.left, now() > deadline ? 1 : width, wide);
        for (const c of w) next.push({ left: c.after, steps: [...r.steps, c], vol: r.vol + (c.box ? volOf(c.box) : c.inner.L * c.inner.W * c.inner.H), lb: bound(c.after) });
      }
      // the same gaskets left by two roads: the cheaper goes on
      const seen = new Map<number, Road>();
      for (const r of next) {
        const k = keyOf(r.left);
        const o = seen.get(k);
        if (!o || r.steps.length < o.steps.length || (r.steps.length === o.steps.length && r.vol < o.vol)) seen.set(k, r);
      }
      beam = [...seen.values()]
        .filter((r) => !best || r.steps.length + r.lb <= best.steps.length)
        .sort((a, b) => a.steps.length + a.lb - (b.steps.length + b.lb) || a.vol - b.vol)
        .slice(0, width);
    }
    return best!.steps;
  };

  const crateKg = (c: Crt) => c.cols.reduce((a, x) => a + kgOf(x.root), 0);
  const capFor = (c: Crt) => (c.box ? capB(c.box) : { kg: s.crateMaxKg, first: Infinity });
  /** How full a crate is: by weight or by its stacks' space, whichever is more. */
  const load = (c: Crt) => Math.max(crateKg(c) / Math.max(capFor(c).kg, 1e-9), c.env / (c.inner.L * c.inner.W * c.inner.H));
  const volCrt = (c: Crt) => (c.box ? volOf(c.box) : c.inner.L * c.inner.W * c.inner.H);

  /**
   * Large neighbourhood search: a few crates (the emptiest, with others) emptied and their columns — each with all that
   * is nested in it, untouched — crated again by a wider search; kept if fewer crates, or as many with the weight and
   * space gathered into fewer (Σ load²), or the same in less volume. Until the bound, or nothing better for a while, or
   * the time.
   */
  const improve = (start: Crt[], lb: number, deadline: number, long = false): Crt[] => {
    let cur = start;
    const rand = rng(cur.length * 7919 + lines.length);
    let stale = 0;
    const most = long ? Infinity : 40 + 4 * cur.length;
    for (let it = 0; cur.length > lb && stale < most && now() < deadline; it++) {
      report();
      const byLoad = cur.map((c, i) => ({ i, l: load(c) })).sort((a, b) => a.l - b.l);
      const k = Math.min(cur.length, 2 + (it % 3));
      const pick = new Set<number>([byLoad[0].i]);
      // the emptiest, and others: the next emptiest at first, then any at random
      for (let j = 1; pick.size < k && j < byLoad.length; j++) if (it % 2 === 0 || rand() < 0.5) pick.add(byLoad[j].i);
      while (pick.size < k) pick.add(Math.floor(rand() * cur.length));
      const gone = [...pick].map((i) => cur[i]);
      // (their columns, as nested, crated afresh: a nest is never undone)
      const sub = crateCols(
        gone.flatMap((c) => c.cols.map((x) => x.root)),
        3,
        deadline,
      );
      const sq = (cs: Crt[]) => cs.reduce((a, c) => a + load(c) ** 2, 0);
      const v = (cs: Crt[]) => cs.reduce((a, c) => a + volCrt(c), 0);
      // (as many crates: never fewer nested; more nested, or as nested with the weight gathered, or less volume)
      const nest = ownOf(sub) - ownOf(gone);
      const better =
        sub.length < gone.length || (sub.length === gone.length && (nest < 0 || (nest === 0 && (sq(sub) > sq(gone) + 1e-6 || (Math.abs(sq(sub) - sq(gone)) <= 1e-6 && v(sub) < v(gone) - 1e-6)))));
      if (better) {
        if (sub.length < gone.length) stale = 0;
        else stale++;
        cur = [...cur.filter((_, i) => !pick.has(i)), ...sub];
      } else stale++;
    }
    return cur;
  };

  /** A tube and all in its bore, copied: tried in a crate without touching the one the search goes on with. */
  const dupT = (t: Tube): Tube => ({ ...t, segs: t.segs.map((x) => ({ ...x })), kids: t.kids.map(dupT), discs: [...t.discs], plan: [...t.plan], up: t.up ? dupT(t.up) : undefined });
  /** Two stacks as one, b on a (b's lowest size on a's top one): what stands in their bores in one bore. Null if it does not go. */
  const stackOn = (a: Tube, b: Tube, T: number): Tube | null => {
    const upper = a.segs[a.segs.length - 1].l.z;
    // (a tower is left as it is)
    if (a.up || b.up) return null;
    if (!a.z.stack || !b.z.stack || !onTo(b.z, upper) || a.segs.some((x) => !x.l.proto.stack) || b.segs.some((x) => !x.l.proto.stack)) return null;
    // one size: its plain lines under its ribbed ones; sizes the bigger under
    const segs = a.z === b.z && b.segs.every((x) => x.l.z === a.z) && a.segs.every((x) => x.l.z === a.z) ? [...a.segs, ...b.segs].sort((x, y) => (x.l.proto.rib ? 1 : 0) - (y.l.proto.rib ? 1 : 0)) : [...a.segs, ...b.segs];
    if (kinds(segs) > maxSizes) return null;
    // (a D-stack only on the floor: two sizes one on another, neither standing in a bore)
    if (kinds(segs) > 1 && ((a.col && a.col !== a) || (b.col && b.col !== b))) return null;
    let t: Tube = { z: a.z, segs, n: a.n + b.n, h: 0, kg: a.kg + b.kg, kids: [...a.kids, ...b.kids], discs: [...a.discs, ...b.discs], plan: [] };
    t.h = ownH(t.segs);
    if (t.kids.length) {
      // (every one in its bore no higher than it reaches, of a size that goes in it, laid out afresh)
      if (!kidsOK(t)) return null;
      const plan = inBore(boreOf(t) / 2, t.discs);
      if (!plan) return null;
      t.plan = plan;
    }
    // (what stood in two bores of a size, now one: filled a stack at a time)
    t = refill(t);
    if (colH(t) > Tc(t, T) + E) return null;
    // (what stood in either now stands in this column)
    setCol(t, t);
    return t;
  };
  /**
   * Stacks side by side in a crate go one on another, as one tube — of one size, or a smaller size within `stackPct` on
   * a bigger — where its lid allows and what stands in their bores fits in one; the floor they free lets the crate take
   * a smaller box.
   */
  const merge = (cs: Crt[]): Crt[] =>
    cs.map((c) => {
      const T = c.inner.H - top;
      let cols = [...c.cols];
      let changed = false;
      for (let again = true; again; ) {
        again = false;
        search: for (let i = 0; i < cols.length; i++)
          for (let j = 0; j < cols.length; j++) {
            if (i === j) continue;
            const a = cols[i].root;
            const b = cols[j].root;
            if (a.h + b.h > T + E) continue;
            const t = stackOn(a, b, T);
            if (!t) continue;
            cols = cols.filter((_, k) => k !== i && k !== j);
            cols.push({ root: t, x: 0, y: 0 });
            changed = again = true;
            break search;
          }
      }
      if (!changed || !c.box) return c;
      if (free) {
        const t = tight(cols);
        if (t) return { ...c, box: t.box, inner: inOf(t.box), cols: t.cols, env: t.cols.reduce((a, x) => a + envOf(x.root), 0) };
        // (not taken: the crate as it was, what stood in its columns pointing at them again)
        for (const x of c.cols) setCol(x.root, x.root);
        return c;
      }
      const placed = placeIn(cols, c.box);
      if (!placed) return c;
      return shrink({ ...c, cols: placed, env: placed.reduce((a, x) => a + envOf(x.root), 0) });
    });

  /**
   * Last, as a packer looks the crates over: a column standing on its own that a free place in a bore takes goes in it
   * (in its own crate first, else the tightest bore anywhere, under that crate's lid and weight limit); a crate left
   * empty goes, and each crate that changed takes the smallest box that holds what it has now.
   */
  const across = (cs: Crt[]): Crt[] => {
    const changed = new Set<Crt>();
    for (const c of cs)
      for (const col of [...c.cols].sort((a, x) => x.root.z.od - a.root.z.od)) {
        const z = col.root.z;
        if (!z.nests || !c.cols.includes(col)) continue;
        // (a column of one size goes in a bore whole; one of several sizes stays where it is)
        if (col.root.segs.some((x) => x.l.z !== z)) continue;
        const kg = kgOf(col.root);
        // (in its own crate first; else the tightest bore in any other)
        const pick: { v: { t: Crt; h: Tube; plan: At[]; root: Tube } | null } = { v: null };
        const better = (t: Crt, h: Tube) => !pick.v || (pick.v.t !== c && t === c) || ((pick.v.t === c) === (t === c) && boreOf(h) < boreOf(pick.v.h) - E);
        for (const t of [c, ...cs.filter((x) => x !== c)]) {
          if (pick.v && pick.v.t === c) break;
          if (colH(col.root) > t.inner.H - top + E || (t !== c && crateKg(t) + kg > capFor(t).kg + E)) continue;
          const walk = (h: Tube, root: Tube) => {
            if (within(col.root, h)) return;
            if (goesInT(z, h) && kinds(col.root.segs) === 1 && !col.root.up && heightOK(h, z, colH(col.root)) && better(t, h)) {
              const plan = withOne(h, z);
              if (plan) {
                // (its column still under the lid with it in)
                h.kids.push(col.root);
                const ok = colH(root) <= t.inner.H - top + E;
                h.kids.pop();
                if (ok) pick.v = { t, h, plan, root };
              }
            }
            h.kids.forEach((k) => walk(k, root));
          };
          for (const o of t.cols) if (o !== col) walk(o.root, o.root);
        }
        if (!pick.v) continue;
        const { t, h, plan, root } = pick.v;
        h.kids.push(col.root);
        setCol(col.root, root);
        h.discs.push({ r: z.od / 2, g: z.g });
        h.plan = plan;
        c.cols = c.cols.filter((x) => x !== col);
        c.kg -= kg;
        t.kg += kg;
        changed.add(c).add(t);
      }
    const out: Crt[] = [];
    for (const c of cs) {
      if (!c.cols.length) continue;
      if (!changed.has(c) || !c.box) {
        out.push(c);
        continue;
      }
      // (re-laid on its floor, in the smallest box that takes it)
      const env = c.cols.reduce((a, x) => a + envOf(x.root), 0);
      const again = free ? c.cols : placeIn(c.cols, c.box);
      const was = { ...c, env, cols: again ?? c.cols };
      out.push(shrink(was));
    }
    return out;
  };

  /**
   * Nesting first: the whole order nested as one, on a floor as long as it need be — every size, the widest first,
   * into the tightest bore anywhere in the order that takes it (a road: the roomiest), tubes up to T; what no bore takes
   * stands as a column of its own; no column over the crate's weight limit. `keep`: a size's bores kept for one size,
   * until it has gone in (the tree over the bores). Null if a gasket is too thick for T.
   */
  /**
   * Nesting first, at stack height T. With `pack`, as the packers pack: a big size of no more than one stack's worth goes
   * first on a column of a bigger size it may stand on (the bigger under) — a stack of several sizes, which holds nothing
   * in its bore — and only then in a bore; medium and small sizes go in bores first, kept together nested.
   */
  const nestAll = (pool: Int32Array, T: number, roomy: boolean, keep?: Map<TSize, TSize>, spread = 1, pack = false): Tube[] | null => {
    const left = pool.slice();
    const zl = zOf(left);
    const roots: Tube[] = [];
    const rootOf = new Map<Tube, Tube>();
    const colKg = new Map<Tube, number>();
    const open: Tube[] = [];
    const openBore: number[] = [];
    const opens = (t: Tube) => {
      if (!t.z.host || !sectionsOf(t).length) return;
      const b = boreOf(t);
      let i = open.length;
      while (i > 0 && openBore[i - 1] > b) i--;
      open.splice(i, 0, t);
      openBore.splice(i, 0, b);
    };
    const kept = (h: TSize, z: TSize) => {
      const want = keep?.get(h);
      return !!want && want !== z && zl[want.i] > 0;
    };
    for (const z of sizes) {
      if (zl[z.i] <= 0) continue;
      // in bores, the tightest first (roomiest first, `roomy`) — the line kept together: put in bores only if they take
      // all of it, or so much that it needs fewer stacks of its own; else it stays whole in stacks of its own
      const inBores = () => {
        if (!z.nests || !open.length || zl[z.i] <= 0) return;
        // (the bores it goes in: each looked at once, the cheap tests first — the bore wide enough, the size under it a host)
        const list: Tube[] = [];
        for (let i = 0; i < open.length; i++) {
          if (z.od / 2 + z.g > openBore[i] / 2 + E) continue;
          const h = open[i];
          if (!goesIn(z, h.z) || kept(h.z, z) || !goesInT(z, h)) continue;
          list.push(h);
        }
        if (!list.length) return;
        const n = zl[z.i];
        // (a stack's worth in a bore: as high as it may stand there)
        const bodyZ = Math.max(...z.lines.filter((l) => left[l.i] > 0).map((l) => l.body));
        const per = (h: Tube) => {
          const r = roomIn(h, z)!;
          return Math.max(1, mostUnder(bodyZ, r.through ? r.total : r.bottom));
        };
        // (how many of it each takes, as far as needed: those not looked at, a stack's worth)
        const takes = new Map<Tube, number>();
        let room = 0;
        for (const h of list) {
          if (room >= n) break;
          const k = boreTakes(h, z, Math.ceil((n - room) / per(h))) * per(h);
          takes.set(h, k);
          room += k;
        }
        if (z.stack && room < n) {
          const most = Math.max(1, mostUnder(Math.max(0, ...z.lines.filter((l) => left[l.i] > 0).map((l) => l.body)), Math.min(T, slimCap(z))));
          if (Math.ceil((n - room) / most - 1e-9) >= Math.ceil(n / most - 1e-9)) return;
        }
        // (the line in as few bores as hold it: those that take the most of it first, the tightest of those first)
        const tk = new Map(list.map((h) => [h, Math.min(n, takes.get(h) ?? per(h))]));
        const bo = new Map(list.map((h) => [h, boreOf(h)]));
        list.sort((a, b) => tk.get(b)! - tk.get(a)! || bo.get(a)! - bo.get(b)!);
        if (roomy) list.reverse();
        for (const h of list) {
          const root = rootOf.get(h)!;
          while (zl[z.i] > 0) {
            const room = colCap(root.z.od) - colKg.get(root)!;
            if (room <= E) break;
            const t = nestIn(h, root, z, T, room, left, zl);
            if (!t) break;
            rootOf.set(t, root);
            colKg.set(root, colKg.get(root)! + t.kg);
            opens(t);
          }
          if (zl[z.i] <= 0) break;
        }
      };
      // on columns of a size it may stand on (within `stackPct`), where that saves stacks of its own (a column so made
      // holds nothing in its bore: out of the open bores)
      const onCols = () => {
        if (!(mix > 0 && z.stack && zl[z.i] > 0)) return;
        // (only columns whose top size it may stand on: a D-stack, what is in its bore kept as high as it may be)
        const on = standsOn[z.i];
        if (!on.size) return;
        const free = roots.filter((r) => on.has(r.segs[r.segs.length - 1].l.z));
        if (!free.length) return;
        const was = new Map(free.map((r) => [r, r.kg]));
        if (onColumns(free, z, T, (r) => colCap(r.z.od) - colKg.get(r)! + r.kg, left, zl) > 0)
          for (const r of free) {
            if (r.kg === was.get(r)) continue;
            colKg.set(r, colKg.get(r)! + r.kg - was.get(r)!);
            const at = open.indexOf(r);
            if (at >= 0) {
              open.splice(at, 1);
              openBore.splice(at, 1);
            }
            if (kinds(r.segs) === 1) opens(r);
          }
      };
      // (the packers: a big size of no more than one stack's worth stacked first, the bigger under)
      const few =
        pack && cls[z.i] === BIG && z.stack && zl[z.i] <= mostUnder(Math.max(0, ...z.lines.filter((l) => left[l.i] > 0).map((l) => l.body)), Math.min(T, slimCap(z)));
      if (few) {
        onCols();
        inBores();
      } else {
        inBores();
        onCols();
      }
      // what is left of it: columns of its own, as few as the lid and the weight limit allow, shared out evenly (23 that
      // need two stacks stand 12 and 11, not 16 and 7)
      const rest = z.lines.filter((l) => left[l.i] > 0);
      const restN = rest.reduce((a, l) => a + left[l.i], 0);
      const restKg = rest.reduce((a, l) => a + left[l.i] * l.kg, 0);
      // (as many to a stack as go under T, on their sheets; `spread`, a road: a size with a bore over twice as many
      // stacks, so twice the bores take what is nested)
      const most = Math.max(1, mostUnder(Math.max(0, ...rest.map((l) => l.body)), Math.min(T, slimCap(z))));
      const least = z.stack ? Math.max(1, Math.ceil(restN / most - 1e-9), Math.ceil(restKg / colCap(z.od) - 1e-9)) : 1;
      const k = z.stack && z.host ? Math.min(least * spread, restN) : least;
      const per = z.stack ? Math.ceil(restN / k - 1e-9) : 1;
      const heavy = Math.min(colCap(z.od), restKg / k + Math.max(0, ...rest.map((l) => l.kg)) - 1e-6);
      while (zl[z.i] > 0) {
        // (a gasket heavier than the crate limit stands alone)
        const t = makeTube(z, T, heavy, left, zl, Infinity, per) ?? makeTube(z, T, colCap(z.od), left, zl, Infinity);
        if (!t) return null;
        roots.push(t);
        rootOf.set(t, t);
        colKg.set(t, t.kg);
        opens(t);
      }
    }
    return roots;
  };

  const floorMost = Math.max(...boxes.map((b) => (inOf(b).L - 2 * wall + gap) * (inOf(b).W - 2 * wall + gap)));
  /**
   * The nested columns into crates, the fewest: a beam search, `width` roads; at each crate the box that takes all that
   * is left (the smallest), else the one that takes the most, the heaviest, and the smallest that take nearly as much,
   * each column on its floor (the widest first) under its lid and weight limit. A column no box takes: made to measure.
   */
  const crateCols = (roots: Tube[], width: number, deadline: number, tree = false, exact = false): Crt[] => {
    type CC = { t: Tube; side: number; tall: number; kg: number; env: number; idx: number };
    const all: CC[] = roots.map((t) => ({ t, side: t.z.od, tall: colH(t), kg: kgOf(t), env: envOf(t), idx: 0 })).sort((a, b) => b.side - a.side || b.tall - a.tall);
    all.forEach((c, i) => (c.idx = i));
    const into = (b0: StdSize, list: CC[]) => {
      const lead = list[0];
      // (a free size: square, as wide as its biggest gasket allows)
      const b = free ? { L: sideFor(lead.side), W: sideFor(lead.side), H: b0.H } : b0;
      const inner = inOf(b);
      const T = inner.H - top;
      const cap = capB(b);
      const alone = lead.t.segs.length === 1 && lead.t.segs[0].n === 1 && !lead.t.kids.length;
      if (lead.side + 2 * wall > Math.min(inner.L, inner.W) + E || lead.tall > T + E || lead.kg > (alone ? cap.first : cap.kg) + E) return null;
      const floor = new MaxRects({ x: 0, y: 0, w: inner.L - 2 * wall + gap, h: inner.W - 2 * wall + gap });
      const took: CC[] = [];
      const cols: Col[] = [];
      let kg = 0;
      let env = 0;
      const least = Math.min(...list.map((c) => c.side));
      // (the widest square the floor still holds, kept as squares go on: a wider one finds no spot, so is not looked for)
      let wide = floor.widest;
      // (stacks of like size, level with each other: each column's height, the lowest and the tallest so far; and the
      // columns stacked on each, as a packer levels a crate)
      const heights: number[] = [];
      const riders: CC[][] = [];
      let hi = lead.tall;
      // (level among the stacks over an inch: a leftover, a gasket or a few, stands beside any)
      const tallOnes = (hs: number[]) => hs.filter((h) => h > even + E);
      // (once the floor is full: how many in a row went on nothing)
      let misses = 0;
      const fits = (hs: number[]) => {
        const t = tallOnes(hs);
        return t.length < 2 || levelOK(Math.min(...t), Math.max(...t));
      };
      const onFloor = (c: CC): boolean => {
        const spot = floor.find(c.side + gap, c.side + gap, false, 'corner');
        if (!spot) return false;
        floor.place(spot);
        wide = floor.widest;
        took.push(c);
        cols.push({ root: c.t, x: wall + spot.x, y: wall + spot.y });
        heights.push(c.tall);
        riders.push([]);
        kg += c.kg;
        env += c.env;
        const t = tallOnes(heights);
        hi = t.length ? Math.max(...t) : lead.tall;
        return true;
      };
      for (const c of list) {
        if (c.tall > T + E || (took.length && kg + c.kg > cap.kg + E)) continue;
        if (c.side + 2 * wall > Math.min(inner.L, inner.W) + E) continue;
        const short = c.tall <= even + E;
        if (c !== lead && !short && (sizeGroups ? grp(c.t) !== grp(lead.t) : c.side < band * lead.side - E)) continue;
        const floorOK = wide >= least + gap - E && c.side + gap <= wide + E;
        // (a stack: beside the others where it stands level with them; a leftover: on top of one first, else beside)
        if (floorOK && !short && (c === lead || fits([...heights, c.tall])) && onFloor(c)) continue;
        if (c === lead && floorOK && onFloor(c)) continue;
        // (too low to stand level beside the others, or no floor left for it: on top of a column it may stand on, the
        // lowest such, where the crate stays level — of its own size, or smaller where the rings allow)
        if (c === lead || !cols.length || c.tall + Math.min(...heights) > T + E) {
          if (short && floorOK && c !== lead) onFloor(c);
          else if (!floorOK && ++misses > 40) break;
          continue;
        }
        // (the columns it might go on, the lowest first, by height alone; then tried, a copy made of the one tried)
        const can = cols
          .map((_, j) => j)
          .filter((j) => {
            if (heights[j] + c.tall > T + E) return false;
            const at = cols[j].root;
            const stack = !at.up && onTo(c.t.z, at.segs[at.segs.length - 1].l.z);
            return (stack || carries(topCol(at), c.t)) && fits(heights.map((h, k) => (k === j ? h + c.tall : h)));
          })
          .sort((a, b) => heights[a] - heights[b]);
        let pick = -1;
        let made: Tube | null = null;
        let madeH = 0;
        for (const j of can) {
          const at = cols[j].root;
          // (one stack with the one there, or a column of its own on it, a sheet between, where the rings carry it)
          let t2 = !at.up && onTo(c.t.z, at.segs[at.segs.length - 1].l.z) ? stackOn(dupT(at), dupT(c.t), T) : null;
          if (!t2 && carries(topCol(at), c.t)) {
            t2 = dupT(at);
            topCol(t2).up = dupT(c.t);
          }
          if (!t2) continue;
          const h2 = colH(t2);
          if (h2 > Tc(t2, T) + E || !fits(heights.map((h, k) => (k === j ? h2 : h)))) continue;
          pick = j;
          made = t2;
          madeH = h2;
          break;
        }
        if (pick < 0) {
          if (short && floorOK) onFloor(c);
          else if (!floorOK && ++misses > 40) break;
          continue;
        }
        misses = 0;
        cols[pick] = { ...cols[pick], root: made! };
        heights[pick] = madeH;
        riders[pick].push(c);
        kg += c.kg;
        env += c.env;
        const t = tallOnes(heights);
        hi = t.length ? Math.max(...t) : lead.tall;
      }
      if (took[0] !== lead) return null;
      // (no flat crate of several stacks: the last taken off again till the tightest box round the rest is not —
      // looked at only where the crate could be flat: its widest side over its height)
      if (free && flatMost > 0 && took.length > 1 && flatAt(b.L, Math.ceil((hi + top + baseWood) / IN - 1e-9)))
        while (took.length > 1 && !tight(cols)) {
          const c = took.pop()!;
          cols.pop();
          heights.pop();
          kg -= c.kg;
          env -= c.env;
          for (const r of riders.pop()!) {
            kg -= r.kg;
            env -= r.env;
          }
        }
      // (this box itself of a packer's shape, unless a tighter one round the same stacks is: it is shrunk to that)
      if (free && !shapeOK(cols, b) && !tight(cols)) return null;
      return { box: b, took: [...took, ...riders.flat()], cols, kg, env };
    };
    const lbC = (left: CC[]) =>
      left.length ? Math.max(1, Math.ceil(left.reduce((a, c) => a + c.kg, 0) / s.crateMaxKg - 1e-9), Math.ceil(left.reduce((a, c) => a + (c.side + gap) ** 2, 0) / floorMost - 1e-9)) : 0;
    type Pick = { b: StdSize; took: CC[]; cols: Col[]; kg: number; env: number; vol: number };
    const waysC = (left: CC[], k: number): Pick[] => {
      const tried: Pick[] = [];
      for (const b of boxes) {
        const r = into(b, left);
        // (the box it was packed in: for a free size, the square its biggest gasket allows)
        if (r) tried.push({ b: r.box, took: r.took, cols: r.cols, kg: r.kg, env: r.env, vol: volOf(r.box) });
      }
      if (!tried.length) return [];
      const smallest = (xs: Pick[]) => xs.reduce((a, x) => (x.vol < a.vol - 1e-6 ? x : a));
      const done = tried.filter((x) => x.took.length === left.length);
      if (done.length) return [smallest(done)];
      const most = Math.max(...tried.map((x) => x.env));
      const key = (x: Pick) => x.took.map((c) => c.idx).join(',');
      const out: Pick[] = [];
      for (const x of [
        smallest(tried.filter((x) => x.env >= most * 0.85 - 1e-6)),
        tried.reduce((a, x) => (x.env > a.env + 1e-6 || (Math.abs(x.env - a.env) <= 1e-6 && x.vol < a.vol) ? x : a)),
        tried.reduce((a, x) => (x.kg > a.kg + 1e-6 || (Math.abs(x.kg - a.kg) <= 1e-6 && x.env > a.env) ? x : a)),
        smallest(tried.filter((x) => x.env >= most * 0.7 - 1e-6)),
        smallest(tried.filter((x) => x.env >= most * 0.5 - 1e-6)),
      ])
        if (out.length < k && !out.some((o) => key(o) === key(x))) out.push(x);
      return out;
    };
    const crt = (p: Pick): Crt => shrink({ box: p.b, inner: inOf(p.b), cols: p.cols, kg: p.kg, env: p.env, after: new Int32Array(0) });
    const round = (c: CC): Crt => ({ box: null, inner: { L: c.side + 2 * wall, W: c.side + 2 * wall, H: c.tall + top }, cols: [{ root: c.t, x: wall, y: wall }], kg: c.kg, env: c.env, after: new Int32Array(0) });
    type R = { left: CC[]; steps: Crt[]; vol: number; lb: number };
    /**
     * The exact cover (an order of a few dozen columns): a pool of crates — each column the lead in turn, in every box
     * height, filled in five orders, and each column alone — and of those the fewest that take every column once, then
     * the least volume (Knuth's exact cover, searched branch and bound: the column with the fewest crates that take it
     * first; a branch dropped once its crates and the least the rest needs — by weight, by floor — are no fewer than the
     * best's). Null if it finds nothing better than `inc`.
     */
    function cover(inc: R): Crt[] | null {
      const n = all.length;
      const pos = new Map(all.map((c, i) => [c, i]));
      const fills: ((a: CC, b: CC) => number)[] = [
        (a, b) => a.idx - b.idx,
        (a, b) => b.kg - a.kg || a.idx - b.idx,
        (a, b) => b.tall - a.tall || a.idx - b.idx,
        (a, b) => a.side - b.side || a.idx - b.idx,
        (a, b) => a.tall - b.tall || a.idx - b.idx,
      ];
      const pool: { cols: number[]; c: Crt; vol: number }[] = [];
      const keys = new Set<string>();
      const add = (cols: number[], c: Crt) => {
        const key = [...cols].sort((x, y) => x - y).join(',');
        if (keys.has(key)) return;
        keys.add(key);
        pool.push({ cols, c, vol: volCrt(c) });
      };
      for (const lead of all) {
        if (now() > deadline) return null;
        for (const b of boxes)
          for (const f of fills) {
            const r = into(b, [lead, ...all.filter((c) => c !== lead).sort(f)]);
            if (r) add(r.took.map((c) => pos.get(c)!), crt({ b: r.box, took: r.took, cols: r.cols, kg: r.kg, env: r.env, vol: volOf(r.box) }));
          }
      }
      // (each column alone, too: in the least box that takes it, or made to measure)
      for (const c of all) {
        let one: Crt | null = null;
        for (const b of boxes) {
          const r = into(b, [c]);
          if (r && r.took.length === 1) {
            const k = crt({ b: r.box, took: r.took, cols: r.cols, kg: r.kg, env: r.env, vol: volOf(r.box) });
            if (!one || volCrt(k) < volCrt(one)) one = k;
          }
        }
        add([pos.get(c)!], one ?? round(c));
      }
      const by: number[][] = all.map(() => []);
      pool.forEach((p, k) => p.cols.forEach((i) => by[i].push(k)));
      for (const list of by) list.sort((x, y) => pool[y].cols.length - pool[x].cols.length || pool[x].vol - pool[y].vol);
      let bestN = inc.steps.length;
      let bestVol = inc.vol;
      let bestSet: number[] | null = null;
      const used = new Uint8Array(n);
      const chosen: number[] = [];
      let kgLeft = all.reduce((a, c) => a + c.kg, 0);
      let areaLeft = all.reduce((a, c) => a + (c.side + gap) ** 2, 0);
      let left = n;
      let vol = 0;
      let steps = 0;
      const free1 = (k: number) => pool[k].cols.every((i) => !used[i]);
      const dfs = (): boolean => {
        if ((++steps & 255) === 0 && now() > deadline) return false;
        if (!left) {
          if (chosen.length < bestN || (chosen.length === bestN && vol < bestVol - 1e-6)) {
            bestN = chosen.length;
            bestVol = vol;
            bestSet = [...chosen];
          }
          return true;
        }
        const need = chosen.length + Math.max(1, Math.ceil(kgLeft / s.crateMaxKg - 1e-9), Math.ceil(areaLeft / floorMost - 1e-9));
        if (need > bestN || (need === bestN && vol >= bestVol - 1e-6)) return true;
        // (the column with the fewest crates still open to it)
        let pick = -1;
        let fewest = Infinity;
        for (let i = 0; i < n; i++) {
          if (used[i]) continue;
          let m = 0;
          for (const k of by[i]) if (free1(k) && ++m >= fewest) break;
          if (m < fewest) {
            fewest = m;
            pick = i;
          }
        }
        if (!fewest) return true;
        for (const k of by[pick]) {
          if (!free1(k)) continue;
          const p = pool[k];
          for (const i of p.cols) {
            used[i] = 1;
            kgLeft -= all[i].kg;
            areaLeft -= (all[i].side + gap) ** 2;
          }
          left -= p.cols.length;
          vol += p.vol;
          chosen.push(k);
          const go = dfs();
          chosen.pop();
          vol -= p.vol;
          left += p.cols.length;
          for (const i of p.cols) {
            used[i] = 0;
            kgLeft += all[i].kg;
            areaLeft += (all[i].side + gap) ** 2;
          }
          if (!go) return false;
        }
        return true;
      };
      dfs();
      const set = bestSet as number[] | null;
      return set ? set.map((k) => pool[k].c) : null;
    }
    let beam: R[] = [{ left: all, steps: [], vol: 0, lb: lbC(all) }];
    let best: R | null = null;
    while (beam.length) {
      const next: R[] = [];
      for (const r of beam) {
        if (!r.left.length) {
          if (!best || r.steps.length < best.steps.length || (r.steps.length === best.steps.length && (ownOf(r.steps) < ownOf(best.steps) || (ownOf(r.steps) === ownOf(best.steps) && r.vol < best.vol)))) best = r;
          continue;
        }
        const w = waysC(r.left, now() > deadline ? 1 : width);
        if (!w.length) {
          const c = round(r.left[0]);
          next.push({ left: r.left.slice(1), steps: [...r.steps, c], vol: r.vol + volCrt(c), lb: lbC(r.left.slice(1)) });
          continue;
        }
        for (const p of w) {
          const gone = new Set(p.took);
          const rest = r.left.filter((c) => !gone.has(c));
          const c = crt(p);
          next.push({ left: rest, steps: [...r.steps, c], vol: r.vol + volCrt(c), lb: lbC(rest) });
        }
      }
      const seen = new Map<string, R>();
      for (const r of next) {
        const k = r.left.map((c) => c.idx).join(',');
        const o = seen.get(k);
        if (!o || r.steps.length < o.steps.length || (r.steps.length === o.steps.length && r.vol < o.vol)) seen.set(k, r);
      }
      beam = [...seen.values()]
        .filter((r) => !best || r.steps.length + r.lb <= best.steps.length)
        .sort((a, b) => a.steps.length + a.lb - (b.steps.length + b.lb) || a.vol - b.vol)
        .slice(0, width);
    }
    if (exact && best && all.length <= 40) {
      const ex = cover(best);
      if (ex) return ex;
    }
    if (!tree || !best) return best!.steps;
    /*
     * The tree (deep search), from the beam's plan as the one to beat. A node: the columns left; its branches: the next
     * crate, round the widest column left (some crate holds it, and taking crates in that order loses no plan), in
     * every box height, filled in four orders (as they come, heaviest first, tallest first, narrowest first) or with
     * that column alone. A branch is cut when its crates and the least the rest needs (by weight, by floor) are more
     * than the best plan's, or as many with no less volume than it can still spare (the columns' own room is the least
     * the rest takes); and when the same columns were left before with no more crates and no more volume.
     */
    let inc = { steps: best.steps, vol: best.vol };
    const memo = new Map<string, { n: number; vol: number }>();
    const own = (left: CC[]) => left.reduce((a, c) => a + c.side * c.side * c.tall, 0);
    const orders: ((a: CC, b: CC) => number)[] = [(a, b) => a.idx - b.idx, (a, b) => b.kg - a.kg || a.idx - b.idx, (a, b) => b.tall - a.tall || a.idx - b.idx, (a, b) => a.side - b.side || a.idx - b.idx];
    const picksOf = (left: CC[]): Pick[] => {
      const lead = left[0];
      const out = new Map<string, Pick>();
      const lists = [...orders.map((f) => [lead, ...left.slice(1).sort(f)]), [lead]];
      for (const b of boxes)
        for (const list of lists) {
          const r = into(b, list);
          if (!r) continue;
          const key = r.took.map((c) => c.idx).sort((x, y) => x - y).join(',') + '|' + volOf(r.box);
          if (!out.has(key)) out.set(key, { b: r.box, took: r.took, cols: r.cols, kg: r.kg, env: r.env, vol: volOf(r.box) });
        }
      // (the most promising first: what takes all that is left, the smallest; then the fullest)
      return [...out.values()].sort((x, y) => Number(y.took.length === left.length) - Number(x.took.length === left.length) || y.env - x.env || x.vol - y.vol);
    };
    let stop = false;
    const dfs = (left: CC[], steps: Crt[], vol: number) => {
      if (stop) return;
      if ((++nodes & 127) === 0) {
        report();
        if (now() > deadline) {
          stop = true;
          return;
        }
      }
      if (!left.length) {
        if (steps.length < inc.steps.length || (steps.length === inc.steps.length && vol < inc.vol - 1e-6)) inc = { steps: [...steps], vol };
        return;
      }
      const need = steps.length + lbC(left);
      if (need > inc.steps.length || (need === inc.steps.length && vol + own(left) >= inc.vol - 1e-6)) return;
      const key = left.map((c) => c.idx).join(',');
      const was = memo.get(key);
      if (was && was.n <= steps.length && was.vol <= vol + 1e-6) return;
      if (memo.size < 200000) memo.set(key, { n: steps.length, vol });
      const picks = picksOf(left);
      if (!picks.length) {
        const c = round(left[0]);
        dfs(left.slice(1), [...steps, c], vol + volCrt(c));
        return;
      }
      for (const p of picks) {
        const gone = new Set(p.took);
        const c = crt(p);
        dfs(
          left.filter((x) => !gone.has(x)),
          [...steps, c],
          vol + volCrt(c),
        );
        if (stop) return;
      }
    };
    dfs(all, [], 0);
    return inc.steps;
  };

  // the heights to nest at: a few from the list's lids, low to the highest
  const lids = [...new Set(boxes.map((b) => Math.round(inOf(b).H - top)))].filter((h) => h > 0).sort((a, b) => a - b);
  const tryH = !lids.length ? [] : [...new Set([0.15, 0.35, 0.55, 0.75, 0.9, 1].map((q) => lids[Math.min(lids.length - 1, Math.floor(q * (lids.length - 1)))]))];
  // (the deep search: those first, then every other lid, the highest first — low ones make many small columns, slow to crate)
  const tryDeep = [...tryH, ...lids.filter((h) => !tryH.includes(h)).sort((a, b) => b - a)];
  const sumVol = (cs: Crt[]) => cs.reduce((a, c) => a + volCrt(c), 0);
  /** The gaskets nested in a plan: in a bore, not standing on a floor of their own. */
  const nestedOf = (cs: Crt[]) => {
    let n = 0;
    const walk = (t: Tube, d: number) => {
      if (d > 0) for (const x of t.segs) n += x.n;
      t.kids.forEach((k) => walk(k, d + 1));
      if (t.up) walk(t.up, 0);
    };
    for (const c of cs) for (const col of c.cols) walk(col.root, 0);
    return n;
  };
  // (every plan here is the whole order nested first: no gasket a bore takes stands on a floor.) Of those, at their
  // stack heights: the fewest crates; then the most gaskets nested; then the fewest stacks of their own; then the least
  // volume
  const fewer = (a: Crt[], b: Crt[] | null) => {
    if (!b) return true;
    if (a.length !== b.length) return a.length < b.length;
    const na = nestedOf(a);
    const nb = nestedOf(b);
    if (na !== nb) return na > nb;
    return ownOf(a) < ownOf(b) || (ownOf(a) === ownOf(b) && sumVol(a) < sumVol(b) - 1e-6);
  };
  /**
   * Stacks of one size on floors of their own with nothing in their bores, one on another again up to T and the weight
   * limit (the widest first): a size spread over more stacks for its bores keeps only the ones that hold something.
   */
  const joined = (roots: Tube[], T: number): Tube[] => {
    const out: Tube[] = [];
    const bare = new Map<TSize, Tube[]>();
    for (const r of roots) {
      if (r.kids.length || !r.z.stack || r.segs.some((x) => x.l.z !== r.z)) out.push(r);
      else bare.set(r.z, [...(bare.get(r.z) ?? []), r]);
    }
    for (const list of bare.values()) {
      const segs = list.flatMap((t) => t.segs).sort((a, b) => (a.l.proto.rib ? 1 : 0) - (b.l.proto.rib ? 1 : 0) || a.l.i - b.l.i);
      const N = segs.reduce((a, x) => a + x.n, 0);
      const kg = segs.reduce((a, x) => a + x.n * x.l.kg, 0);
      const most = Math.max(1, mostUnder(Math.max(...segs.map((x) => x.l.body)), Math.min(T, slimCap(list[0].z))));
      const k = Math.max(1, Math.ceil(N / most - 1e-9), Math.ceil(kg / colCap(list[0].z.od) - 1e-9));
      if (k >= list.length) {
        out.push(...list);
        continue;
      }
      // (as few as the height and the weight allow, shared out evenly, the lines one after another)
      const z = list[0].z;
      const left = new Int32Array(lines.length);
      const zl = new Int32Array(sizes.length);
      for (const x of segs) {
        left[x.l.i] += x.n;
        zl[z.i] += x.n;
      }
      const per = Math.ceil(N / k - 1e-9);
      const heavy = Math.min(colCap(z.od), kg / k + Math.max(...segs.map((x) => x.l.kg)) - 1e-6);
      const made: Tube[] = [];
      while (zl[z.i] > 0) {
        const t = makeTube(z, T, heavy, left, zl, Infinity, per) ?? makeTube(z, T, colCap(z.od), left, zl, Infinity);
        if (!t) break;
        made.push(t);
      }
      out.push(...(zl[z.i] > 0 || made.length >= list.length ? list : made));
    }
    return out;
  };
  /**
   * Stacks of sizes that vary little stand on one another, as a packer stacks them: each column, the widest first, goes
   * on the first column of a size it may stand on (`stackPct`, the bigger under) that takes it under T and the weight
   * limit, what is nested in either laid out again in one bore; fewer columns, less floor. Nothing is taken out of a
   * bore.
   */
  const stackAlike = (roots: Tube[], T: number): Tube[] => {
    if (mix <= 0) return roots;
    const a = stackGreedy(roots.map(dupT), T);
    const b = stackMatched(roots, T);
    return b.length <= a.length ? b : a;
  };
  /**
   * The fewest stacks, as Dilworth has it: columns are linked "b stands on a" where it may (one size on another as
   * `onTo` allows, none holding anything if the sizes differ, under T and the weight limit by their own heights), and a
   * maximum matching of those links (Hopcroft–Karp) leaves the fewest chains: as many stacks as columns less the links
   * matched. Each chain is then stacked from the bottom, a new stack begun where the next would be over T, over the
   * weight limit or a fourth size.
   */
  const stackMatched = (roots: Tube[], T: number): Tube[] => {
    const cs = [...roots].sort((x, y) => y.z.od - x.z.od || colH(y) - colH(x));
    const n = cs.length;
    const topOf = (t: Tube) => t.segs[t.segs.length - 1].l.z;
    const hs = cs.map(colH);
    const kgs = cs.map(kgOf);
    // (each column's links: the columns it may stand on, the nearest in OD first, a few dozen at most)
    const under: number[][] = cs.map(() => []);
    const plain = cs.map((t) => !t.up && t.segs.every((x) => x.l.proto.stack) && t.z.stack);
    for (let j = 0; j < n; j++) {
      if (!plain[j]) continue;
      const b = cs[j];
      for (let i = 0; i < n && under[j].length < 40; i++) {
        if (i === j || !plain[i]) continue;
        const u = cs[i];
        if (!onTo(b.z, topOf(u)) || hs[i] + hs[j] > Tc(u, T) + E || kgs[i] + kgs[j] > colCap(u.z.od) + E) continue;
        under[j].push(i);
      }
      under[j].sort((x, y) => cs[x].z.od - cs[y].z.od);
    }
    // Hopcroft–Karp: uppers (j) matched to lowers (i)
    const lowOf = new Int32Array(n).fill(-1); // the column an upper stands on
    const upOf = new Int32Array(n).fill(-1); // the column standing on a lower
    const dist = new Int32Array(n);
    const bfs = () => {
      const q: number[] = [];
      let found = false;
      for (let j = 0; j < n; j++) {
        if (lowOf[j] < 0 && under[j].length) {
          dist[j] = 0;
          q.push(j);
        } else dist[j] = -1;
      }
      for (let k = 0; k < q.length; k++) {
        const j = q[k];
        for (const i of under[j]) {
          const j2 = upOf[i];
          if (j2 < 0) found = true;
          else if (dist[j2] < 0) {
            dist[j2] = dist[j] + 1;
            q.push(j2);
          }
        }
      }
      return found;
    };
    const dfs = (j: number): boolean => {
      for (const i of under[j]) {
        const j2 = upOf[i];
        if (j2 < 0 || (dist[j2] === dist[j] + 1 && dfs(j2))) {
          lowOf[j] = i;
          upOf[i] = j;
          return true;
        }
      }
      dist[j] = -1;
      return false;
    };
    while (bfs()) for (let j = 0; j < n; j++) if (lowOf[j] < 0 && under[j].length) dfs(j);
    // (a matched link may close a loop of columns on columns: the weakest link of each loop let go)
    const seen = new Int8Array(n);
    for (let j = 0; j < n; j++) {
      const path: number[] = [];
      let k = j;
      while (k >= 0 && !seen[k]) {
        seen[k] = 1;
        path.push(k);
        k = lowOf[k];
      }
      if (k >= 0 && path.includes(k)) {
        upOf[lowOf[k]] = -1;
        lowOf[k] = -1;
      }
    }
    // each chain from its bottom: stacked while it goes
    const out: Tube[] = [];
    for (let i = 0; i < n; i++) {
      if (lowOf[i] >= 0) continue;
      let cur = cs[i];
      for (let j = upOf[i]; j >= 0; j = upOf[j]) {
        const next = cs[j];
        const t = kgOf(cur) + kgOf(next) <= colCap(cur.z.od) + E ? stackOn(dupT(cur), dupT(next), T) : null;
        if (t) cur = t;
        else {
          out.push(cur);
          cur = next;
        }
      }
      out.push(cur);
    }
    return out;
  };
  /** The packers' greedy: each column, the widest first, on the first column of a size it may stand on that takes it. */
  const stackGreedy = (roots: Tube[], T: number): Tube[] => {
    // (the columns by the size on their top, and the sizes each size may stand on)
    const byTop = new Map<TSize, Tube[]>();
    const topOf = (t: Tube) => t.segs[t.segs.length - 1].l.z;
    const onSizes = new Map(sizes.map((z) => [z, sizes.filter((u) => onTo(z, u))]));
    const out: Tube[] = [];
    for (const r of [...roots].sort((a, b) => b.z.od - a.z.od || colH(b) - colH(a))) {
      let done = false;
      const kg = kgOf(r);
      for (const u of onSizes.get(r.z) ?? []) {
        const list = byTop.get(u) ?? [];
        for (let i = 0; i < list.length && !done; i++) {
          const a = list[i];
          if (a.h + r.h > T + E || kgOf(a) + kg > colCap(a.z.od) + E) continue;
          const t = stackOn(a, r, T);
          if (!t) continue;
          list.splice(i, 1);
          out[out.indexOf(a)] = t;
          byTop.set(topOf(t), [...(byTop.get(topOf(t)) ?? []), t]);
          done = true;
        }
        if (done) break;
      }
      if (done) continue;
      out.push(r);
      byTop.set(topOf(r), [...(byTop.get(topOf(r)) ?? []), r]);
    }
    return out;
  };
  /** The pool nested first at each height (bores tightest first, and roomiest first for an order of a few dozen sizes), crated: the best. */
  const viaNest = (pool: Int32Array, width: number, deadline: number, keep?: Map<TSize, TSize>, long = false): Crt[] | null => {
    let best: Crt[] | null = null;
    const few = zOf(pool).filter((n) => n > 0).length <= 60;
    if (long) {
      // every way of nesting, crated quickly; then the tree on each, the most promising first, the time shared out
      const ways: { roots: Tube[]; cs: Crt[] }[] = [];
      const all: { T: number; roomy: boolean; spread: number; pack: boolean }[] = [];
      for (const T of tryDeep) for (const pack of [true, false]) for (const roomy of [false, true]) for (const spread of [1, 2, 3]) all.push({ T, roomy, spread, pack });
      ofV = all.length;
      const quick = now() + (deadline - now()) * 0.35;
      for (const v of all) {
        if (ways.length && now() > quick) break;
        const nested = nestAll(pool, v.T, v.roomy, keep, v.spread, v.pack);
        tried++;
        if (!nested) continue;
        const roots = stackAlike(joined(nested, v.T), v.T);
        const cs = crateCols(roots, width, deadline);
        ways.push({ roots, cs });
        if (fewer(cs, best)) best = cs;
        seen(cs);
      }
      phase = 'tree';
      ways.sort((a, b) => (fewer(a.cs, b.cs) ? -1 : fewer(b.cs, a.cs) ? 1 : 0));
      for (let i = 0; i < ways.length && now() < deadline; i++) {
        // (the best way gets half the time left, the next half of what is left then, and so on)
        const until = i === ways.length - 1 ? deadline : now() + (deadline - now()) / 2;
        const cs = crateCols(ways[i].roots, width, until, true);
        if (fewer(cs, best)) best = cs;
        seen(cs);
      }
      return best;
    }
    // (the ways of nesting in rounds: every stack height the packers' way first; then the others, the bores roomiest
    // first, twice the stacks for a size with a bore. After the first round, none begun once the time is up: the best kept)
    const rounds: { pack: boolean; roomy: boolean; spread: number }[] = [{ pack: true, roomy: false, spread: 1 }, { pack: false, roomy: false, spread: 1 }, { pack: true, roomy: false, spread: 2 }, { pack: false, roomy: false, spread: 2 }];
    if (few) rounds.push({ pack: true, roomy: true, spread: 1 }, { pack: false, roomy: true, spread: 1 }, { pack: true, roomy: true, spread: 2 }, { pack: false, roomy: true, spread: 2 });
    for (let r = 0; r < rounds.length; r++) {
      if (r > 0 && best && now() > deadline) break;
      const { pack, roomy, spread } = rounds[r];
      for (const T of tryH) {
        const nested = nestAll(pool, T, roomy, keep, spread, pack);
        if (!nested) continue;
        const roots = stackAlike(joined(nested, T), T);
        const cs = crateCols(roots, width, deadline);
        if (fewer(cs, best)) best = cs;
      }
    }
    // (which size goes in a big bore: the biggest that fits, above; and, for an order of a few dozen sizes, each big
    // ring's bore kept in turn for each other size of level one or more that fits it — the 452s in the 774s, not the
    // 512s, so their own bores take the 272s — as far as the time allows)
    if (few && !keep) {
      const alts: Map<TSize, TSize>[] = [];
      for (const h of sizes) {
        if (cls[h.i] !== BIG || !h.host || pool[h.lines[0].i] === undefined) continue;
        const cands = sizes.filter((c) => levelOf[c.i] >= 1 && goesIn(c, h) && zOf(pool)[c.i] > 0).sort((a, b) => b.od - a.od);
        for (const c of cands.slice(1, 3)) alts.push(new Map([[h, c]]));
      }
      for (const k of alts.slice(0, 6))
        for (const T of tryH) {
          if (best && now() > deadline) break;
          const nested = nestAll(pool, T, false, k, 1, true);
          if (!nested) continue;
          const roots = stackAlike(joined(nested, T), T);
          const cs = crateCols(roots, width, deadline);
          if (fewer(cs, best)) best = cs;
        }
    }
    return best;
  };
  /**
   * The crates for a pool: the whole of it nested first, and the crates made round its columns. Crate by crate (which
   * may leave a gasket on a floor that a bore elsewhere would take) only if a gasket is too thick for every height.
   */
  const resolve = (pool: Int32Array, width: number, wide: boolean, deadline: number, long = false): Crt[] => viaNest(pool, width, deadline, undefined, long) ?? solve(pool, width, wide, deadline);

  /**
   * Last, as a packer looks the crates over (free sizes). The lightest crate is emptied into the others where every one
   * of its columns goes: on a column of a size it may stand on (`stackPct`), or on free floor, the crate it goes to
   * growing if need be — square, up to twice `crateSlack` wider than its biggest gasket — under the weight and density
   * limits, where it adds the least volume. Then crates of nearly one side (within 15 %, at least 3 in) are brought to one side, so
   * they stand on one another in the container, and the floor that gives is filled the same way, no crate growing.
   */
  const consolidate = (cs: Crt[], deadline: number): Crt[] => {
    if (!free || !range) return cs;
    let cur = cs.filter((c) => c.box);
    const custom = cs.filter((c) => !c.box);
    const kgCols = (cols: Col[]) => cols.reduce((a, c) => a + kgOf(c.root), 0);
    const crateOf = (cols: Col[], box: StdSize, c0: Crt): Crt => ({ ...c0, box, inner: inOf(box), cols, kg: kgCols(cols), env: cols.reduce((a, x) => a + envOf(x.root), 0) });
    const freeFloor = (cols: Col[], side: number) => floorOf(side) ** 2 - cols.reduce((a, c) => a + (c.root.z.od + gap) ** 2, 0);
    type Put = { cols: Col[]; box: StdSize; merged?: [Tube, Tube, Tube] };
    const T = range.maxH * IN - baseWood - top;
    /** A copy of a tube and all in its bore (a try leaves the column it starts from as it was). */
    const copyT = (t: Tube): Tube => ({ ...t, segs: t.segs.map((x) => ({ ...x })), kids: t.kids.map(copyT), discs: [...t.discs], plan: [...t.plan], up: t.up ? copyT(t.up) : undefined });
    const treeOf = (t: Tube, out: Tube[] = []): Tube[] => {
      out.push(t);
      t.kids.forEach((k) => treeOf(k, out));
      return out;
    };
    /** Every stack of a column no higher than it reaches in the bore round it, of a size that goes in it (on the column's sheets). */
    const sound = (root: Tube) => treeOf(root).every((t) => kidsOK(t));
    /**
     * Column b nested in a bore of column a: in the tube of it with the tightest bore that takes it, laid out with what
     * stands there, or on a stack there it may stand on — or, `evict`, in place of what stands there, which then has to
     * go elsewhere. The new column (a copy) and what was put out of it; null if b goes in no bore of a.
     */
    const nestCol = (a: Tube, b: Tube, evict = false): { root: Tube; out: Tube[] } | null => {
      const root = copyT(a);
      setCol(root, root);
      const hosts = treeOf(root)
        .filter((h) => !a.up && !b.up && goesInT(b.z, h) && kinds(b.segs) === 1 && heightOK(h, b.z, colH(b)) && (!evict || h.kids.length > 0))
        .sort((x, y) => boreOf(x) - boreOf(y));
      for (const h of hosts) {
        const was = { kids: h.kids, discs: h.discs, plan: h.plan };
        if (evict) {
          h.kids = [];
          h.discs = [];
          h.plan = [];
        }
        const plan = withOne(h, b.z);
        if (plan) {
          h.kids = [...h.kids, copyT(b)];
          h.discs = [...h.discs, { r: b.z.od / 2, g: b.z.g }];
          h.plan = plan;
          setCol(root, root);
          if (colH(root) <= Tc(root, T) + E && sound(root)) return { root, out: evict ? was.kids : [] };
        }
        h.kids = was.kids;
        h.discs = was.discs;
        h.plan = was.plan;
        setCol(root, root);
        // (or on a stack already in that bore that it may stand on, the two no higher than the bore round them reaches)
        if (evict) continue;
        for (let k = 0; k < h.kids.length; k++) {
          const kid = h.kids[k];
          const t = stackOn(kid, copyT(b), T);
          if (!t) continue;
          h.kids = h.kids.map((x, j) => (j === k ? t : x));
          setCol(root, root);
          if (colH(root) <= Tc(root, T) + E && sound(root)) return { root, out: [] };
          h.kids = was.kids;
          setCol(root, root);
        }
      }
      return null;
    };
    /** Column `col` into a crate (its columns, its side): in a bore of one of its columns, on one, else on its floor (growing, if `grow`). */
    const into1 = (cols: Col[], side: number, col: Col, grow: boolean): Put | null => {
      if (kgCols(cols) + kgOf(col.root) > s.crateMaxKg + E) return null;
      // (nesting first: in a bore it takes no floor)
      for (let i = 0; i < cols.length; i++) {
        const n = nestCol(cols[i].root, col.root);
        if (!n) continue;
        const next = cols.map((c, k) => (k === i ? { ...c, root: n.root } : c));
        const box = boxFor(next, side);
        if (box) return { cols: next, box };
      }
      for (let i = 0; i < cols.length; i++) {
        const a = cols[i].root;
        if (a.h + col.root.h > T + E || !onTo(col.root.z, a.segs[a.segs.length - 1].l.z)) continue;
        const t = stackOn(a, col.root, T);
        if (!t) continue;
        const next = cols.map((c, k) => (k === i ? { ...c, root: t } : c));
        const box = boxFor(next, side);
        if (box) return { cols: next, box, merged: [a, col.root, t] };
        // (undone: each column as it was)
        setCol(a, a);
        setCol(col.root, col.root);
      }
      if (col.root.z.od + 2 * wall + 2 * sideWood > (grow ? range.maxW : side) * IN + E) return null;
      // (a crate grows, if it must, to twice the room a crate is made with round its biggest gasket: to take a whole
      // crate's columns, so as to save that crate — still square, as the works' widest box was, 35 in round its gasket)
      const t = tight([...cols, col], side, grow ? Infinity : side, 2 * slackIn);
      return t ? { cols: t.cols, box: t.box } : null;
    };
    const harmonize = (list: Crt[]): Crt[] => {
      const rows = list.map((c) => ({ c, side: c.box!.L, cap: sideFor(Math.max(...c.cols.map((x) => x.root.z.od))) })).sort((a, b) => b.side - a.side);
      // (a crate that shares its side with another already stands on it in the container: it keeps its side)
      const shared = new Map<number, number>();
      for (const r of rows) shared.set(r.side, (shared.get(r.side) ?? 0) + 1);
      const done = new Set<Crt>();
      const out = new Map<Crt, Crt>();
      for (const r of rows) {
        if (done.has(r.c)) continue;
        const V = r.side;
        const tol = Math.max(3, Math.round(V * 0.15));
        const group = rows.filter((q) => !done.has(q.c) && q.side <= V && V - q.side <= tol && q.cap >= V && (q.side === V || shared.get(q.side)! < 2));
        if (group.length < 2) {
          done.add(r.c);
          continue;
        }
        for (const q of group) {
          done.add(q.c);
          if (q.side === V) continue;
          const laid = layOn(q.c.cols, V);
          const box = laid && boxFor(q.c.cols, V);
          if (laid && box) out.set(q.c, crateOf(laid, box, q.c));
        }
      }
      return list.map((c) => out.get(c) ?? c);
    };
    /**
     * Column `col` (of crate `from`) nested in a bore of a column of another crate in place of what stands there, and
     * that put out, column by column, in a bore, on a column or on the floor of any crate but `from` — the cheapest
     * home for each. The crates so changed (on `states`), or null (and every try undone).
     */
    const eject = (from: Crt, col: Col, states: Map<Crt, Put>, grow: boolean): { states: Map<Crt, Put>; merged: [Tube, Tube, Tube][] } | null => {
      const stateOf = (t: Crt, local: Map<Crt, Put>) => local.get(t) ?? states.get(t) ?? { cols: t.cols, box: t.box! };
      for (const t of cur) {
        if (t === from) continue;
        const st = stateOf(t, new Map());
        for (let i = 0; i < st.cols.length; i++) {
          if (now() > deadline) return null;
          const n = nestCol(st.cols[i].root, col.root, true);
          if (!n) continue;
          const next = st.cols.map((c, k) => (k === i ? { ...c, root: n.root } : c));
          const box = boxFor(next, st.box.L);
          if (!box || kgCols(next) > s.crateMaxKg + E) continue;
          const local = new Map<Crt, Put>([[t, { cols: next, box }]]);
          const merged: [Tube, Tube, Tube][] = [];
          let ok = true;
          for (const out of [...n.out].sort((a, x) => x.z.od - a.z.od)) {
            setCol(out, out);
            const one: Col = { root: out, x: 0, y: 0 };
            let home: { t: Crt; v: Put; cost: number } | null = null;
            for (const u of cur) {
              if (u === from) continue;
              const su = stateOf(u, local);
              const v = into1(su.cols, su.box.L, one, grow);
              if (!v) continue;
              const cost = volOf(v.box) - volOf(su.box) + freeFloor(v.cols, v.box.L) * 1e-9;
              if (!home || cost < home.cost) {
                if (home?.v.merged) {
                  setCol(home.v.merged[0], home.v.merged[0]);
                  setCol(home.v.merged[1], home.v.merged[1]);
                }
                home = { t: u, v, cost };
              } else if (v.merged) {
                setCol(v.merged[0], v.merged[0]);
                setCol(v.merged[1], v.merged[1]);
              }
            }
            if (!home) {
              ok = false;
              break;
            }
            if (home.v.merged) {
              setCol(home.v.merged[2], home.v.merged[2]);
              merged.push(home.v.merged);
            }
            local.set(home.t, home.v);
          }
          if (ok) return { states: local, merged };
          for (const [a, b] of merged) {
            setCol(a, a);
            setCol(b, b);
          }
          for (const u of local.keys()) for (const x of stateOf(u, new Map()).cols) setCol(x.root, x.root);
        }
      }
      return null;
    };
    for (let pass = 0; pass < 2; pass++) {
      const grow = pass === 0;
      for (const c of [...cur].sort((a, b) => crateKg(a) - crateKg(b) || volCrt(a) - volCrt(b))) {
        if (now() > deadline) break;
        report();
        if (!cur.includes(c)) continue;
        const states = new Map<Crt, Put>();
        const merged: [Tube, Tube, Tube][] = [];
        let ok = true;
        for (const col of [...c.cols].sort((a, x) => x.root.z.od - a.root.z.od)) {
          let home: { t: Crt; v: Put; cost: number } | null = null;
          for (const t of cur) {
            if (t === c) continue;
            const st = states.get(t) ?? { cols: t.cols, box: t.box! };
            if (kgCols(st.cols) + kgOf(col.root) > s.crateMaxKg + E) continue;
            const v = into1(st.cols, st.box.L, col, grow);
            if (!v) continue;
            // (the least volume added, then the least floor left over)
            const cost = volOf(v.box) - volOf(st.box) + freeFloor(v.cols, v.box.L) * 1e-9;
            if (!home || cost < home.cost) {
              if (home?.v.merged) {
                setCol(home.v.merged[0], home.v.merged[0]);
                setCol(home.v.merged[1], home.v.merged[1]);
              }
              home = { t, v, cost };
            } else if (v.merged) {
              setCol(v.merged[0], v.merged[0]);
              setCol(v.merged[1], v.merged[1]);
            }
            if (home && home.cost <= 1e-6) break;
          }
          // (no room anywhere: in a bore taken by others, they then going elsewhere — the next best, restacked)
          if (!home) {
            const e = eject(c, col, states, grow);
            if (e) {
              for (const [t, v] of e.states) states.set(t, v);
              merged.push(...e.merged);
              continue;
            }
          }
          if (!home) {
            ok = false;
            break;
          }
          // (the column it went on and it, one column: what stands in them in it — after the tries undone)
          if (home.v.merged) setCol(home.v.merged[2], home.v.merged[2]);
          states.set(home.t, home.v);
          if (home.v.merged) merged.push(home.v.merged);
        }
        if (!ok) {
          for (const [a, b] of merged) {
            setCol(a, a);
            setCol(b, b);
          }
          // (and every column of the crates it would have gone to, as it stands)
          for (const t of states.keys()) for (const x of t.cols) setCol(x.root, x.root);
          continue;
        }
        // (the crate is gone: its columns stand in the others)
        cur = [...cur.filter((x) => x !== c && !states.has(x)), ...[...states].map(([t, v]) => crateOf(v.cols, v.box, t))];
      }
      if (pass === 0) cur = harmonize(cur);
    }
    // a crate whose side no other shares shrinks to the least that holds it (no floor to spare); then alike again
    const count = new Map<number, number>();
    for (const c of cur) count.set(c.box!.L, (count.get(c.box!.L) ?? 0) + 1);
    cur = cur.map((c) => {
      if (count.get(c.box!.L)! > 1) return c;
      const t = tight(c.cols, 0, c.box!.L);
      return t && t.box.L < c.box!.L ? crateOf(t.cols, t.box, c) : c;
    });
    cur = harmonize(cur);
    return [...cur, ...custom];
  };

  /**
   * Last, the walls drawn in round what a crate holds (free sizes): its length kept, its width the least whole inch its
   * stacks still lie in, laid out afresh from one corner — no floor left bare along a side — where every rule still holds
   * (the weight and the density, its shape).
   */
  const compact = (cs: Crt[]): Crt[] => {
    // (a crate of the same footprint as another stays so: crates of one footprint stand on one another in the container)
    const fp = (c: Crt) => (c.box ? `${Math.max(c.box.L, c.box.W)}x${Math.min(c.box.L, c.box.W)}` : '');
    const shared = new Map<string, number>();
    for (const c of cs) shared.set(fp(c), (shared.get(fp(c)) ?? 0) + 1);
    return cs.map((c) => {
      if (!free || !range || !c.box || shared.get(fp(c))! > 1) return c;
      const b = c.box;
      const L = Math.max(b.L, b.W);
      const od = Math.max(...c.cols.map((x) => x.root.z.od));
      const least = Math.max(range.minS, Math.ceil((od + 2 * wall + 2 * sideWood) / IN - 1e-9));
      const kg = c.cols.reduce((a, x) => a + kgOf(x.root), 0);
      const alone = c.cols.length === 1 && c.cols[0].root.segs.length === 1 && c.cols[0].root.segs[0].n === 1 && !c.cols[0].root.kids.length;
      for (let W = least; W < Math.min(b.L, b.W); W++) {
        const floor = new MaxRects({ x: 0, y: 0, w: floorOf(L), h: floorOf(W) });
        const at: Col[] = [];
        for (const x of [...c.cols].sort((p, q) => q.root.z.od - p.root.z.od)) {
          const spot = floor.find(x.root.z.od + gap, x.root.z.od + gap, false, 'corner');
          if (!spot) break;
          floor.place(spot);
          at.push({ root: x.root, x: wall + spot.x, y: wall + spot.y });
        }
        if (at.length < c.cols.length) continue;
        const box = { L, W, H: b.H };
        if (!shapeOK(at, box)) continue;
        const cap = capB(box);
        if (kg > (alone ? cap.first : cap.kg) + E) continue;
        return { ...c, box, inner: inOf(box), cols: at };
      }
      return c;
    });
  };

  // the search: how wide and for how long, by the size of the order
  const big1 = lines.length > 400;
  const t0 = now();
  const budget = (s.searchSec ?? 60) * 1000;
  const lb = bound(pool0);
  lbAll = lb;
  let plan: Crt[];
  /** The quick plan, in `share` ms from `from`: nested and crated, improved, gone over, chosen again (a few dozen columns), walls drawn in. */
  const quickPlan = (from: number, share: number): Crt[] => {
    let q = resolve(pool0, big1 ? 1 : 4, !big1, from + share / 3);
    q = improve(q, lb, from + share);
    q = across(merge(q));
    q = consolidate(q, now() + Math.min(10000, share / 3));
    // (a few dozen columns: their crates chosen again by the exact cover, kept if fewer, or as many in less volume)
    const cols = q.flatMap((c) => c.cols.map((x) => x.root));
    if (cols.length <= 40 && q.every((c) => c.box)) {
      const ex = crateCols(cols, 4, now() + Math.min(5000, share / 6), false, true);
      if (fewer(ex, q)) q = ex;
    }
    return compact(q);
  };
  if (deep) {
    // the deep search. First the quick plan, as the quick search makes it, in half the time: the plan to beat, so the
    // deep one is never worse. Then every way of nesting and the tree, improving, going over the crates, in the rest;
    // the better of the two plans is the plan.
    report(true);
    const quick = quickPlan(t0, budget / 2);
    seen(quick);
    const t1 = now();
    const rest = Math.max(1000, t0 + budget - t1);
    let d = resolve(pool0, big1 ? 2 : 4, !big1, t1 + rest * 0.6, true);
    seen(d);
    phase = 'improving';
    report(true);
    d = improve(d, lb, t1 + rest * 0.8, true);
    d = across(merge(d));
    seen(d);
    phase = 'tidying';
    report(true);
    d = compact(consolidate(d, Math.max(now() + 1000, t0 + budget)));
    seen(d);
    plan = fewer(d, quick) ? d : quick;
    phase = 'done';
    report(true);
  } else plan = quickPlan(t0, budget);

  // the crates
  const crates: Crate[] = [];
  plan.forEach((c, k) => crates.push(toCrate(c, k + 1)));
  if (!free) lowerLids(crates, boxes, s);
  return crates;

  function groupOf(col: Col, n: number, k: number, level = 0): Group {
    const out: Pile[] = [];
    let seq = 0;
    // the column's sheets: every stack's planes on the same ones
    const planes = planesOf(bodies(col.root, []), sheet, startsOf(col.root));
    const planeOf = (j: number) => {
      let k = 0;
      while (k + 1 < planes.from.length && planes.from[k + 1] <= j) k++;
      return k;
    };
    const put = (t: Tube, x: number, y: number, depth: number) => {
      // each gasket on its plane's sheet, after those of its stack already on that plane
      let j = 0;
      let onPlane = 0;
      let plane = -1;
      for (const { l, n: m } of t.segs) {
        let base = 0;
        let topZ = 0;
        for (let q = 0; q < m; q++, j++) {
          const k = planeOf(j);
          if (k !== plane) {
            plane = k;
            onPlane = 0;
          }
          const z0 = planes.at[k] + sheet + onPlane;
          if (q === 0) base = z0;
          topZ = z0 + l.body;
          onPlane += l.body;
        }
        const h = topZ - base;
        const p: Pile = { ...l.proto, id: `${l.proto.line}.c${n}.${k}.${++seq}`, n: m, h, kg: m * l.kg, pitch: h / m, body: l.body, k0: j - m, x, y, depth, base };
        delete p.from;
        out.push(p);
      }
      if (t.kids.length) {
        // where they stand in the bore, as finished: one in the middle, several of a size evenly round it, sizes mixed centred
        const at = finishBore(boreOf(t) / 2, t.discs, t.plan);
        t.kids.forEach((kid, i) => put(kid, x + at[i].x, y + at[i].y, depth + 1));
      }
    };
    put(col.root, 0, 0, 0);
    const h = Math.max(planes.height, ...out.map((p) => (p.base ?? 0) + p.h));
    return {
      id: `k${n}.t${k + 1}${level ? `.u${level}` : ''}`,
      side: col.root.z.od,
      h,
      kg: out.reduce((a, p) => a + p.kg, 0),
      layers: [],
      piles: out,
      noTop: true,
      tubes: true,
      card: { at: planes.at, from: planes.from, thk: sheet, every },
    };
  }

  function toCrate(c: Crt, n: number): Crate {
    const placed: PlacedGroup[] = [];
    c.cols.forEach((col, k) => {
      // (a tower: each column on the sheet over the one under it, centred on it; one carrying another carries)
      let z = 0;
      let lv = 0;
      for (let t: Tube | undefined = col.root; t; t = t.up, lv++) {
        const g = groupOf({ root: t, x: col.x, y: col.y }, n, k, lv);
        if (t.up) g.noTop = false;
        const d = (col.root.z.od - t.z.od) / 2;
        placed.push({ group: g, x: col.x + d, y: col.y + d, z });
        z += g.h;
      }
    });
    const fit: Fit = { placed, used: new Set(placed.map((p) => p.group)), net: placed.reduce((a, p) => a + p.group.kg, 0), vol: placed.reduce((a, p) => a + p.group.side ** 2 * p.group.h, 0) };
    if (c.box) {
      const b = c.box;
      const onList = listed.some((x) => x.H === b.H && ((x.L === b.L && x.W === b.W) || (x.L === b.W && x.W === b.L)));
      return { ...makeCrate(n, b, fit, s), listed: onList };
    }
    // made to measure round its one column: plank sides, skids under a heavy one, whole inches
    const net = fit.net;
    const light = net <= (s.lightKg ?? 0);
    const board = light ? s.lightBoard : s.board;
    const skid = light || net <= (s.skidKg ?? 0) ? 0 : s.skid;
    const up = (v: number) => (s.inch ? Math.ceil(v / IN - 1e-9) * IN : Math.ceil(v / 10 - 1e-9) * 10);
    const side = placed[0].group.side;
    const tall = Math.max(...placed.map((p) => p.z + p.group.h));
    const outer = { L: up(side + 2 * s.wall + 2 * board), W: up(side + 2 * s.wall + 2 * board), H: up(tall + s.top + skid + board) };
    const inner = { L: outer.L - 2 * board, W: outer.W - 2 * board, H: outer.H - skid - board };
    const at = placed.map((p) => ({ ...p, x: (inner.L - p.group.side) / 2, y: (inner.W - p.group.side) / 2 }));
    const tare = crateTare(outer, s, board, skid);
    const gross = net + tare;
    const gz = skid + board + at.reduce((a, p) => a + p.group.kg * (p.z + p.group.h / 2), 0) / Math.max(net, 1e-9);
    const piles = at.flatMap((p) => p.group.piles);
    const f1 = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
    return snapToRange(
      {
        id: `k${n}`,
        no: n,
        name: `Custom ${f1(outer.L / IN)} × ${f1(outer.W / IN)} × ${f1(outer.H / IN)} in`,
        standard: false,
        cell: side,
        a: 1,
        b: 1,
        inner,
        outer,
        board,
        skid,
        groups: at,
        net,
        tare,
        gross,
        fill: fit.vol / (inner.L * inner.W * inner.H),
        cog: { x: 0, y: 0, z: (net * gz + (tare * outer.H) / 2) / gross },
        stack: piles.every((p) => p.stack),
        rotate: piles.every((p) => p.rotate),
      },
      listed,
      s,
      deckW,
    );
  }
}
