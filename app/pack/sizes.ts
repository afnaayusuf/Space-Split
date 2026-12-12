import type { Crate, Group, Pile, PlacedGroup, Settings } from '../model/types';
import { crateTare, mayStackOn, packCrates, ringsOf, topOf, type Ring, type Top } from './crates';
import { MaxRects } from './maxRects';
import { bigEnough, boreRoom, finishBore, inBore, layerHeights, mayNest, nest, nestGap, topLayer } from './nest';

/**
 * Crates from a list of standard sizes, so the crate makers build the same
 * boxes again and again, instead of a new size for every order.
 *
 * Compaction comes first, at three tiers: gaskets nest (nest.ts), squares fill
 * standard boxes, and crates fill the deck (load.ts). Inside a box the squares
 * lie flat side by side; one rides on another only as a straight column (nearly
 * the same size), never a smaller square on a bigger one, alone or side by side
 * (a small stack goes on the floor, on its own size, or inside a bigger one). No
 * box is heavier than `maxDensity` allows for its size.
 *
 * Each crate is the smallest standard box that takes everything left, or failing
 * that, the one taking the most. With `uniform`, crates that came out one size
 * then have their contents shared out evenly over that many crates of that size,
 * alike in weight and fill, at no cost in volume. A square too big for every
 * standard box gets a crate made to
 * measure (`standard: false`), its sides rounded up to sizes already on the list
 * where the list goes that far; beyond it (an outlier) it stays as made.
 */

const IN = 25.4;
export interface StdSize {
  L: number; // outside, inches
  W: number;
  H: number;
}

interface Column {
  cx: number;
  cy: number;
  top: number;
  bore: number;
  rings?: Ring[];
  h: number;
  closed: boolean;
}

export interface Fit {
  placed: PlacedGroup[];
  used: Set<Group>;
  net: number;
  vol: number;
}

interface Caps {
  kg: number; // most a box may carry once it has one square
  first: number; // most its first square may weigh (the density limit: a single stack heavier than crateMaxKg is allowed, a too-dense box is not)
  room: number; // most gasket volume in it
}

const vol = (g: Group) => g.side * g.side * g.h;

/** For each place in a list of squares, the lowest, lightest and smallest square from there on; kept while the list is tried in box after box. */
const suffixes = new WeakMap<Group[], { lowest: Float64Array; lightest: Float64Array; smallest: Float64Array }>();
function suffixOf(groups: Group[]) {
  let out = suffixes.get(groups);
  if (out && out.lowest.length === groups.length) return out;
  const n = groups.length;
  out = { lowest: new Float64Array(n), lightest: new Float64Array(n), smallest: new Float64Array(n) };
  for (let i = n - 1, m = Infinity, k = Infinity, v = Infinity; i >= 0; i--) {
    out.lowest[i] = m = Math.min(m, groups[i].h);
    out.lightest[i] = k = Math.min(k, groups[i].kg);
    out.smallest[i] = v = Math.min(v, vol(groups[i]));
  }
  suffixes.set(groups, out);
  return out;
}

/** What of `groups` (largest first) fits in a box `inner`, laid out `flat` or stacked. */
function fitInto(groups: Group[], inner: { L: number; W: number; H: number }, s: Settings, flat: boolean, caps: Caps): Fit {
  // a big gasket's box carries only squares close to its size: smaller ones go in a box of their own
  const lead = groups[0]?.side ?? 0;
  const alone = (s.sizeAlone ?? 0) > 0 && lead >= s.sizeAlone!;
  // room left in a box: no more than `sizeFill` of its inside in gaskets
  const room = Math.min(caps.room, (s.sizeFill ?? 0) > 0 ? s.sizeFill! * inner.L * inner.W * inner.H : Infinity);
  // standard boxes are packed as the works packs them, closer than a crate made to measure
  const pile = s.sizeGap ?? s.pile;
  const wall = s.sizeGap ?? s.wall;
  const hc = inner.H - (s.sizeTop ?? s.top);
  const share = s.stackShare ?? 0;
  const floor = new MaxRects({ x: 0, y: 0, w: inner.L - 2 * wall + pile, h: inner.W - 2 * wall + pile });
  let columns: Column[] = [];
  const placed: PlacedGroup[] = [];
  const used = new Set<Group>();
  let net = 0;
  let filled = 0;

  const onFloor = (g: Group) => {
    const spot = floor.find(g.side + pile, g.side + pile, false, 'corner');
    if (!spot) return false;
    floor.place(spot);
    const x = wall + spot.x;
    const y = wall + spot.y;
    placed.push({ group: g, x, y, z: 0 });
    columns.push({ cx: x + g.side / 2, cy: y + g.side / 2, top: g.side, bore: topOf(g).bore, rings: ringsOf(g.piles), h: g.h, closed: g.noTop });
    return true;
  };

  // on a square close to its own size (a column); with no `stackShare`, also side by side on a much bigger one
  const onTop = (g: Group) => {
    let best: { c: Column; waste: number; k: number } | null = null;
    for (const c of columns) {
      if (c.closed || c.top + 1e-6 < g.side || c.h + g.h > hc + 1e-6) continue;
      if (s.onTop > 0 && g.side < s.onTop * c.top) continue;
      const split = Math.floor((c.top + pile) / (g.side + pile) + 1e-9);
      const column = g.side >= (share || 0.8) * c.top - 1e-6;
      // on top of another square only as a straight column, nearly its size: never a smaller one on a much bigger one,
      // and a small gasket only on its own size
      if (share > 0 && !column) continue;
      if (!mayStackOn(topOf(g), { side: c.top, bore: c.bore, rings: c.rings }, 0, s)) continue;
      const direct = column || split < 2;
      const waste = direct ? c.top - g.side : (c.top + pile) / split - pile - g.side;
      if (!best || waste < best.waste - 1e-6 || (Math.abs(waste - best.waste) < 1e-6 && c.h < best.c.h)) best = { c, waste, k: direct ? 1 : split };
    }
    if (!best) return false;
    let target = best.c;
    if (best.k > 1) {
      const c = best.c;
      const slot = (c.top + pile) / best.k - pile;
      const subs: Column[] = [];
      for (let u = 0; u < best.k; u++)
        for (let v = 0; v < best.k; v++) subs.push({ cx: c.cx - c.top / 2 + u * (slot + pile) + slot / 2, cy: c.cy - c.top / 2 + v * (slot + pile) + slot / 2, top: slot, bore: c.bore, h: c.h, closed: false });
      columns = columns.filter((x) => x !== c).concat(subs);
      target = subs[0];
    }
    placed.push({ group: g, x: target.cx - g.side / 2, y: target.cy - g.side / 2, z: target.h });
    target.h += g.h;
    target.top = g.side;
    target.bore = topOf(g).bore;
    target.rings = ringsOf(g.piles);
    if (g.noTop) target.closed = true;
    return true;
  };

  // the lowest stack from each one on: once nothing left could still go in, stop looking
  // and the lightest and the smallest: once even they would be too much, nothing further goes in
  const { lowest, lightest, smallest } = suffixOf(groups);
  // (the answer holds while nothing more is placed and the lowest stack left is the same)
  let fullAt = -1;
  let fullLow = NaN;
  let fullWas = false;
  const full = (i: number) => {
    if (placed.length === fullAt && lowest[i] === fullLow) return fullWas;
    fullAt = placed.length;
    fullLow = lowest[i];
    const side = groups[groups.length - 1].side + pile; // sorted largest first: the last is the narrowest
    fullWas = floor.largest < side * side - 1e-6 && columns.every((c) => c.closed || c.h + lowest[i] > hc + 1e-6);
    return fullWas;
  };
  // a square that found no place: one like it (same side, height, lid) later finds none either, as the box only fills up
  const failed = new Set<number>();
  const keyOf = (g: Group) => Math.round(g.side * 100) * 1e7 + Math.round(g.h * 100) * 2 + (g.noTop ? 1 : 0);

  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (used.size && (net + lightest[i] > caps.kg + 1e-6 || filled + smallest[i] > room + 1e-6)) break;
    const tooMuch = used.size ? net + g.kg > caps.kg + 1e-6 || filled + vol(g) > room + 1e-6 || (alone && g.side < 0.8 * lead) : g.kg > caps.first + 1e-6;
    if (g.h > hc + 1e-6 || tooMuch) {
      if (i === 0) break; // the box is chosen for the first square: no use going on without it
      continue;
    }
    const key = keyOf(g);
    const ok = !failed.has(key) && (flat ? onFloor(g) || onTop(g) : onTop(g) || onFloor(g));
    if (!ok) {
      failed.add(key);
      if (i === 0 || full(i)) break;
      continue;
    }
    used.add(g);
    net += g.kg;
    filled += vol(g);
  }
  return { placed, used, net, vol: filled };
}

/** A standard box's inside: its sides and its floor and lid take `sizeWall` and `sizeBase`. */
export const insideOf = (b: StdSize, s: Settings) => ({
  L: b.L * IN - 2 * (s.sizeWall ?? 12),
  W: b.W * IN - 2 * (s.sizeWall ?? 12),
  H: b.H * IN - (s.sizeBase ?? 25),
});

/** The wood of a box: light boxes thin-sided on no skids, heavier ones in plank on skids. */
function wood(outer: { L: number; W: number; H: number }, net: number, s: Settings) {
  const light = net <= (s.lightKg ?? 0);
  const board = light ? s.lightBoard : s.board;
  const skid = light || net <= (s.skidKg ?? 0) ? 0 : s.skid;
  return { board, skid, tare: crateTare(outer, s, board, skid) };
}

/** Most gaskets a box of this outside size may hold without going over `maxDensity`, its own wood included. */
export function densityCap(outer: { L: number; W: number; H: number }, s: Settings): number {
  if (!(s.maxDensity ?? 0)) return Infinity;
  const allowed = (s.maxDensity! * outer.L * outer.W * outer.H) / 1e9; // kg, gross
  const heavy = allowed - wood(outer, Infinity, s).tare;
  const light = Math.min(s.lightKg ?? 0, allowed - wood(outer, 0, s).tare);
  return Math.max(heavy, light, 0);
}

/** A standard size's name, as crates carry it: "35 × 35 × 8 in". */
const nameOf = (b: StdSize) => {
  const f1 = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  return `${f1(b.L)} × ${f1(b.W)} × ${f1(b.H)} in`;
};

export function makeCrate(n: number, b: StdSize, fit: Fit, s: Settings): Crate {
  const outer = { L: b.L * IN, W: b.W * IN, H: b.H * IN };
  const inner = insideOf(b, s);
  const net = fit.net;
  const { board, skid, tare } = wood(outer, net, s);
  const gross = net + tare;
  const at = (f: (p: PlacedGroup) => number) => fit.placed.reduce((t, p) => t + p.group.kg * f(p), 0) / Math.max(net, 1e-9);
  const side = (outer.L - inner.L) / 2;
  const gx = side + at((p) => p.x + p.group.side / 2) - outer.L / 2;
  const gy = side + at((p) => p.y + p.group.side / 2) - outer.W / 2;
  const gz = (outer.H - inner.H) / 2 + at((p) => p.z + p.group.h / 2);
  const piles = fit.placed.flatMap((p) => p.group.piles);
  return {
    id: `k${n}`,
    no: n,
    name: nameOf(b),
    standard: true,
    cell: Math.max(...fit.placed.map((p) => p.group.side)),
    a: 1,
    b: 1,
    inner,
    outer,
    board,
    skid,
    groups: fit.placed,
    net,
    tare,
    gross,
    fill: fit.vol / (inner.L * inner.W * inner.H),
    cog: { x: (net * gx) / gross, y: (net * gy) / gross, z: (net * gz + (tare * outer.H) / 2) / gross },
    stack: piles.every((p) => p.stack),
    rotate: piles.every((p) => p.rotate),
  };
}

/**
 * A crate made to measure, its outside rounded up to sides and heights already on
 * the standard list, so a custom crate is a decent step on the range, not a size
 * of its own; beyond the list's largest it stays as made (an outlier).
 */
export function snapToRange(c: Crate, boxes: StdSize[], s: Settings, deckW: number): Crate {
  const sides = [...new Set(boxes.flatMap((b) => [b.L, b.W]))].sort((a, b) => a - b);
  const heights = [...new Set(boxes.map((b) => b.H))].sort((a, b) => a - b);
  const up = (mm: number, list: number[]) => {
    const v = list.find((x) => x * IN >= mm - 1e-6);
    return v === undefined ? mm : v * IN;
  };
  const outer = { L: up(c.outer.L, sides), W: up(c.outer.W, sides), H: up(c.outer.H, heights) };
  // never rounded past what goes across a deck: a side that fitted keeps fitting
  if (Math.min(outer.L, outer.W) > deckW + 1e-6 && Math.min(c.outer.L, c.outer.W) <= deckW + 1e-6) {
    if (c.outer.W <= c.outer.L) outer.W = c.outer.W;
    else outer.L = c.outer.L;
  }
  const dL = outer.L - c.outer.L;
  const dW = outer.W - c.outer.W;
  const dH = outer.H - c.outer.H;
  if (dL < 1e-6 && dW < 1e-6 && dH < 1e-6) return c;
  const inner = { L: c.inner.L + dL, W: c.inner.W + dW, H: c.inner.H + dH };
  const tare = crateTare(outer, s, c.board ?? s.board, c.skid ?? s.skid);
  const net = c.net;
  const gross = net + tare;
  // the gaskets stay where they are from the inside corner, so their centre of gravity, measured from the
  // crate's middle, moves back by half the growth; the wood's stays in the middle (crates.ts: cog = net·g / gross)
  const n = Math.max(net, 1e-9);
  const gx = (c.cog.x * c.gross) / n - dL / 2;
  const gy = (c.cog.y * c.gross) / n - dW / 2;
  const gz = (c.cog.z * c.gross - (c.tare * c.outer.H) / 2) / n;
  const cog = { x: (net * gx) / gross, y: (net * gy) / gross, z: (net * gz + (tare * outer.H) / 2) / gross };
  const vol = c.fill * c.inner.L * c.inner.W * c.inner.H;
  const f1 = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  return { ...c, outer, inner, tare, gross, cog, fill: vol / (inner.L * inner.W * inner.H), name: `Custom ${f1(outer.L / IN)} × ${f1(outer.W / IN)} × ${f1(outer.H / IN)} in` };
}

/**
 * With `lowLids`: a crate whose stacks stand far below its lid keeps its floor and takes the lowest height on the list
 * over them (a custom crate on the range), never denser than `maxDensity`.
 */
export function lowerLids(crates: Crate[], boxes: StdSize[], s: Settings) {
  if (!s.lowLids) return;
  const heights = [...new Set(boxes.map((b) => b.H))].sort((a, b) => a - b);
  for (let k = 0; k < crates.length; k++) {
    const c = crates[k];
    if (!c.standard) continue;
    const tall = Math.max(...c.groups.map((p) => p.z + p.group.h));
    const need = tall + (s.sizeTop ?? s.top) + (s.sizeBase ?? 25);
    // (the lowest height over them that is not too dense: the next one up if the lowest is)
    const H = heights.find((h) => h * IN >= need - 1e-6 && h * IN < c.outer.H - 1e-6 && c.gross <= ((s.maxDensity || Infinity) * c.outer.L * c.outer.W * h * IN) / 1e9);
    if (H === undefined) continue;
    const b = { L: c.outer.L / IN, W: c.outer.W / IN, H };
    const fit = { placed: c.groups, used: new Set(c.groups.map((p) => p.group)), net: c.net, vol: c.groups.reduce((a, p) => a + p.group.side ** 2 * p.group.h, 0) };
    const f1 = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
    crates[k] = { ...makeCrate(c.no, b, fit, s), id: c.id, no: c.no, standard: false, name: `Custom ${f1(b.L)} × ${f1(b.W)} × ${f1(H)} in` };
  }
}

/** Packs the squares into standard sizes; a square no standard box takes gets a crate made to measure. */
export function packStandard(groups: Group[], s: Settings, deckW: number, sizes: StdSize[]): Crate[] {
  // a box must go across the deck (its short side), or no vehicle could carry it
  const boxes = [...sizes]
    .filter((b) => b.L > 0 && b.W > 0 && b.H > 0 && Math.min(b.L, b.W) * IN <= deckW + 1e-6)
    .sort((a, b) => a.L * a.W * a.H - b.L * b.W * b.H);
  const outerOf = (b: StdSize) => ({ L: b.L * IN, W: b.W * IN, H: b.H * IN });
  const capsOf = (b: StdSize, extra?: Partial<Caps>): Caps => {
    const dense = densityCap(outerOf(b), s);
    return { kg: Math.min(s.crateMaxKg, dense, extra?.kg ?? Infinity), first: dense, room: extra?.room ?? Infinity };
  };
  const bestFit = (list: Group[], b: StdSize, caps: Caps): Fit | null => {
    const inner = insideOf(b, s);
    if (inner.L <= 0 || inner.W <= 0 || inner.H <= 0) return null;
    let best: Fit | null = null;
    for (const flat of [true, false]) {
      const fit = fitInto(list, inner, s, flat, caps);
      if (!fit.used.has(list[0])) continue;
      if (!best || fit.vol > best.vol + 1e-6 || (Math.abs(fit.vol - best.vol) < 1e-6 && fit.used.size > best.used.size)) best = fit;
    }
    return best;
  };

  const sizeOf = (c: Crate): StdSize => ({ L: c.outer.L / IN, W: c.outer.W / IN, H: c.outer.H / IN });
  let left = [...groups].sort((a, b) => b.side - a.side || b.h - a.h);
  const crates: Crate[] = [];
  const add = (b: StdSize, fit: Fit) => {
    crates.push(makeCrate(crates.length + 1, b, fit, s));
    left = left.filter((g) => !fit.used.has(g));
  };

  while (left.length) {
    // the smallest box that takes everything left; failing that, the one taking the most
    let best: { b: StdSize; fit: Fit } | null = null;
    for (const b of boxes) {
      const fit = bestFit(left, b, capsOf(b));
      if (!fit) continue;
      const all = fit.used.size === left.length;
      const bestAll = best !== null && best.fit.used.size === left.length;
      const share = (f: Fit, x: StdSize) => f.vol / (x.L * x.W * x.H);
      const better = s.sizePick === 'fill' ? best !== null && share(fit, b) > share(best.fit, best.b) * 1.02 : best !== null && fit.vol > best.fit.vol * 1.02;
      if (!best || (all && !bestAll) || (!bestAll && !all && better)) best = { b, fit };
      if (best && best.fit.used.size === left.length) break; // boxes go smallest first: the first to take everything wins
    }
    if (best) {
      add(best.b, best.fit);
      continue;
    }
    // too big (or too dense) for every standard box: a crate made to measure round the biggest square, rounded up onto the range
    const made = packCrates(left, s, deckW, 1)[0];
    const taken = new Set(made.groups.map((p) => p.group));
    crates.push(snapToRange({ ...made, id: `k${crates.length + 1}`, no: crates.length + 1, name: `Custom ${made.name}`, standard: false }, boxes, s, deckW));
    left = left.filter((g) => !taken.has(g));
  }

  // uniformity: crates of one standard size alike in weight and fill, and as few sizes as compaction allows
  if (s.uniform) {
    const volOf = (b: StdSize) => b.L * b.W * b.H * IN ** 3;
    /** The squares shared out evenly over n crates of size b (weight and gasket volume each within 10 % of the mean), or null. */
    const evenly = (these: Group[], b: StdSize, n: number): Fit[] | null => {
      const list = [...these].sort((a, x) => x.side - a.side || x.h - a.h);
      const kg = list.reduce((a, g) => a + g.kg, 0);
      const space = list.reduce((a, g) => a + vol(g), 0);
      const caps = capsOf(b, { kg: Math.max(...list.map((g) => g.kg), (kg / n) * 1.1), room: Math.max(...list.map(vol), (space / n) * 1.1) });
      const out: Fit[] = [];
      let rest = list;
      for (let k = 0; k < n && rest.length; k++) {
        const f = bestFit(rest, b, caps);
        if (!f) return null;
        out.push(f);
        rest = rest.filter((g) => !f.used.has(g));
      }
      return rest.length || out.length !== n ? null : out;
    };
    const replace = (old: Crate[], b: StdSize, fits: Fit[]) => {
      const nos = old.map((c) => c.no).sort((a, x) => a - x);
      const keep = crates.filter((c) => !old.includes(c));
      const fresh = fits.map((f, k) => makeCrate(nos[k] ?? 0, b, f, s));
      crates.length = 0;
      crates.push(...keep, ...fresh);
    };
    // a smaller last crate becomes one more crate of the size before it: at most one per size, at least half that
    // size's volume, and only if its contents share out evenly over them all (so at most half a crate more per size)
    const sizes = [...new Set(crates.filter((c) => c.standard).map((c) => c.name))]
      .map((name) => crates.find((c) => c.name === name)!)
      .sort((a, x) => x.outer.L * x.outer.W * x.outer.H - a.outer.L * a.outer.W * a.outer.H);
    for (const big of sizes) {
      const b = sizeOf(big);
      const run = crates.filter((c) => c.name === big.name);
      if (!run.length) continue; // merged into a bigger size already
      const tail = crates
        .filter((c) => c.standard && c.name !== big.name && c.outer.L * c.outer.W * c.outer.H < volOf(b) && c.outer.L * c.outer.W * c.outer.H >= 0.5 * volOf(b))
        .sort((a, x) => x.outer.L * x.outer.W * x.outer.H - a.outer.L * a.outer.W * a.outer.H)[0];
      if (!tail) continue;
      const fits = evenly([...run, tail].flatMap((c) => c.groups.map((pg) => pg.group)), b, run.length + 1);
      if (fits) replace([...run, tail], b, fits);
    }
    // crates that are one size: their contents shared out evenly over that many, at no cost in volume
    for (const name of new Set(crates.filter((c) => c.standard).map((c) => c.name))) {
      const same = crates.filter((c) => c.name === name);
      if (same.length < 2) continue;
      const nets = same.map((c) => c.net);
      const fits = evenly(same.flatMap((c) => c.groups.map((pg) => pg.group)), sizeOf(same[0]), same.length);
      if (!fits) continue;
      const after = fits.map((f) => f.net);
      if (Math.max(...after) - Math.min(...after) < Math.max(...nets) - Math.min(...nets)) replace(same, sizeOf(same[0]), fits);
    }
    // numbered and named in the order they stand: biggest first
    crates.sort((a, x) => x.outer.L * x.outer.W * x.outer.H - a.outer.L * a.outer.W * a.outer.H);
    crates.forEach((c, k) => {
      c.no = k + 1;
      c.id = `k${k + 1}`;
    });
  }
  // every crate laid out again, each gasket in as few stacks as its box's height allows (see levelLayout), in the
  // smallest standard box that takes that; a crate that cannot be laid out so stays as it was
  if (s.level) {
    // crates of one size stay one size: the smallest box, no wider than theirs, that takes every one of them
    const bySize = new Map<string, Crate[]>();
    for (const c of crates) if (c.standard) bySize.set(c.name, [...(bySize.get(c.name) ?? []), c]);
    for (const same of bySize.values()) {
      const volNow = same[0].outer.L * same[0].outer.W * same[0].outer.H;
      for (const b of boxes) {
        const v = b.L * b.W * b.H * IN ** 3;
        if (v > volNow + 1e-6) break; // smallest first: none bigger than they are
        // nor wider: a flatter box of less volume would only spread the stacks thin over a bigger floor
        if (b.L * b.W * IN ** 2 > same[0].outer.L * same[0].outer.W + 1e-6) continue;
        const fits = same.map((c) => levelLayout(c, b, s, insideOf, capsOf));
        if (fits.some((f) => !f)) continue;
        same.forEach((c, i) => {
          const fresh = makeCrate(c.no, b, fits[i]!, s);
          crates[crates.indexOf(c)] = { ...fresh, id: c.id, no: c.no };
        });
        break;
      }
    }
    // then a crate on its own into a smaller box, but only one of the sizes the order already uses: more compact,
    // and no new size
    for (let k = 0; k < crates.length; k++) {
      const c = crates[k];
      if (!c.standard) continue;
      const volNow = c.outer.L * c.outer.W * c.outer.H;
      const inUse = new Set(crates.filter((x) => x.standard && x !== c).map((x) => x.name));
      for (const b of boxes) {
        const v = b.L * b.W * b.H * IN ** 3;
        if (v >= volNow - 1e-6) break;
        if (!inUse.has(nameOf(b)) || b.L * b.W * IN ** 2 > c.outer.L * c.outer.W + 1e-6) continue;
        const fit = levelLayout(c, b, s, insideOf, capsOf);
        if (!fit) continue;
        crates[k] = { ...makeCrate(c.no, b, fit, s), id: c.id, no: c.no };
        break;
      }
    }
  }
  lowerLids(crates, boxes, s);
  return crates;
}

// ------------------------------------------------------------------------------------------------ few stacks

/** One family of like squares: the same host line with the same lines nested in it, as a tower of layers. */
interface Family {
  side: number;
  pitch: number; // the tallest layer of the template: a full layer of host and nested rings
  layers: number; // layers in the tower: the host ring's pieces (a nested ring has no more than its host)
  template: Pile[]; // positions of the host and the nested rings in one square
  count: number[]; // pieces of each template slot; cut into squares, a nested slot goes with its host's layers, pro rata
  host: number[]; // for each slot, the slot whose bore it sits in (-1: the host itself)
  kg: number[]; // kg per piece of each slot
}

/**
 * A crate's squares laid out again in box b, each gasket in as few stacks as the box's height allows; null if they
 * cannot be.
 *
 * The squares fall into families (a line, or a host line with the same lines nested in its bore, in the same
 * places): each family is a tower of layers that may be cut into squares at any layer, its nested rings going with
 * their host's layers pro rata, no square higher than `maxPile`. Families that may stand on one another (one gasket
 * size, whatever the line) make one stack: all its layers go in one column if the box is high enough; if not, in
 * the fewest columns that are, shared out evenly, so 11 gaskets where 10 fit stand as 6 and 5, never as 10 and 1.
 * Squares that carry nothing (a non-stackable gasket, or a stack nested taller than the one round it) stand alone
 * on the floor as they are.
 */
function levelLayout(
  c: Crate,
  b: StdSize,
  s: Settings,
  insideOf: (b: StdSize, s: Settings) => { L: number; W: number; H: number },
  capsOf: (b: StdSize) => Caps,
): Fit | null {
  const gap = s.sizeGap ?? s.pile;
  const wall = s.sizeGap ?? s.wall;
  const top = s.sizeTop ?? s.top;
  const share = s.stackShare || 0.8;
  const maxLayers = (p: number) => Math.max(1, Math.floor(s.maxPile / p + 1e-9));

  // families from the squares; squares that carry nothing stand alone
  const fixed = c.groups.filter((pg) => pg.group.noTop || !pg.group.piles.every((q) => q.stack)).map((pg) => pg.group);
  const byKey = new Map<string, Group[]>();
  for (const pg of c.groups) {
    const g = pg.group;
    if (fixed.includes(g)) continue;
    const key = `${g.piles[0].line}#${g.piles.map((q) => `${q.line}@${Math.round(q.x)},${Math.round(q.y)}`).sort().join('|')}`;
    byKey.set(key, [...(byKey.get(key) ?? []), g]);
  }
  const fams: Family[] = [];
  for (const groups of byKey.values()) {
    const template = groups[0].piles.map((q) => ({ ...q }));
    // the slot each pile of each square stands for: same line, same place in the square
    const slotOf = (q: Pile) => template.findIndex((t) => t.line === q.line && Math.abs(t.x - q.x) < 0.5 && Math.abs(t.y - q.y) < 0.5);
    const count = template.map(() => 0);
    for (const g of groups)
      for (const q of g.piles) {
        const i = slotOf(q);
        if (i < 0) return null; // not a family after all
        count[i] += q.n;
      }
    // each slot's host: the slot one level shallower whose bore holds it
    const host = template.map((q) => (q.depth === 0 ? -1 : template.findIndex((t) => t.depth === q.depth - 1 && Math.hypot(t.x - q.x, t.y - q.y) + q.od / 2 <= t.bore / 2 - nestGap(q, s) + 0.5)));
    if (host.some((h, i) => h < 0 && template[i].depth > 0)) return null;
    const pitch = Math.max(...template.map((q) => q.pitch ?? q.thk + s.sheet));
    fams.push({ side: groups[0].side, pitch, layers: Math.max(...count), template, count, host, kg: template.map((q) => q.kg / q.n) });
  }
  if (!fams.length) return null;


  // stacks: the families that may stand on one another, widest first
  const order = [...fams].sort((a, b) => b.side - a.side || b.pitch - a.pitch);
  const topOfFamily = (f: Family) => ({ side: f.side, bore: f.template[0].bore, rings: ringsOf(f.template) });
  const stacks: Family[][] = [];
  for (const f of order) {
    const st = stacks.find((k) => k.every((x) => mayStackOn(topOfFamily(f), topOfFamily(x), share, s)));
    if (st) st.push(f);
    else stacks.push([f]);
  }
  const kgAll = c.groups.reduce((a, pg) => a + pg.group.kg, 0);

  /**
   * Every square laid out under height T, or null if it cannot be. The squares that carry nothing go on the floor
   * first. Then each stack, widest first: its layers in the fewest columns no higher than T, shared out evenly, each
   * column on a floor cell of its own.
   */
  const layout = (inner: { L: number; W: number }, T: number): PlacedGroup[] | null => {
    const floor = new MaxRects({ x: 0, y: 0, w: inner.L - 2 * wall + gap, h: inner.W - 2 * wall + gap });
    const out: PlacedGroup[] = [];
    const cell = (side: number) => {
      const spot = floor.find(side + gap, side + gap, false, 'corner');
      if (!spot) return null;
      floor.place(spot);
      return { x: wall + spot.x, y: wall + spot.y };
    };
    for (const g of [...fixed].sort((a, b) => b.side - a.side)) {
      const at = cell(g.side);
      if (!at || g.h > T + 1e-6) return null;
      out.push({ group: g, ...at, z: 0 });
    }
    let serial = 0;
    for (const st of stacks) {
      const total = st.reduce((a, f) => a + f.layers * f.pitch, 0);
      const count = st.reduce((a, f) => a + f.layers, 0);
      // the fewest columns no higher than T: the layers, family after family, shared out evenly over them
      let cols: { f: Family; m: number }[][] = [];
      for (let k = Math.max(1, Math.ceil(total / T - 1e-9)); ; k++) {
        if (k > count) return null;
        const each = total / k;
        cols = Array.from({ length: k }, () => []);
        let h = 0;
        for (const f of st)
          for (let i = 0; i < f.layers; i++) {
            const col = cols[Math.min(k - 1, Math.floor((h + f.pitch / 2) / each))];
            const run = col[col.length - 1];
            if (run && run.f === f) run.m++;
            else col.push({ f, m: 1 });
            h += f.pitch;
          }
        if (cols.every((col) => col.reduce((a, r) => a + r.m * r.f.pitch, 0) <= T + 1e-6)) break;
      }
      const left = new Map(st.map((f) => [f, [...f.count]]));
      for (const col of cols) {
        if (!col.length) continue;
        const at = cell(st[0].side);
        if (!at) return null;
        let z = 0;
        for (const run of col) {
          const f = run.f;
          // squares no higher than maxPile, alike
          const squares = Math.ceil(run.m / maxLayers(f.pitch));
          for (let q = 0; q < squares; q++) {
            const m = Math.floor(run.m / squares) + (q < run.m % squares ? 1 : 0);
            // the host ring takes these m layers; each nested ring its share of what is left of it, in proportion to
            // the layers its own host gets here, one inside each gasket round it and no taller than that stack
            const rest = left.get(f)!;
            const got = f.template.map(() => 0);
            f.template.forEach((t, slot) => {
              const h = f.host[slot];
              if (h < 0) got[slot] = Math.min(rest[slot], m);
              else if (got[h] > 0) {
                const pt = t.pitch ?? t.thk + s.sheet;
                const ph = f.template[h].pitch ?? f.template[h].thk + s.sheet;
                const part = Math.ceil((rest[slot] * got[h]) / (rest[h] + got[h]) - 1e-9);
                got[slot] = Math.min(rest[slot], part, got[h], Math.floor((got[h] * ph) / pt + 1e-9));
              }
              rest[slot] -= got[slot];
            });
            const piles: Pile[] = [];
            f.template.forEach((t, slot) => {
              const n = got[slot];
              if (n > 0) piles.push({ ...t, id: `${t.line}.v${c.no}.${++serial}`, n, h: +(n * (t.pitch ?? t.thk + s.sheet)).toFixed(2), kg: f.kg[slot] * n });
            });
            const layers = layerHeights(piles, s.sheet);
            const g: Group = { id: `${c.id}.v${serial}`, side: f.side, h: +layers.reduce((a, x) => a + x, 0).toFixed(2), kg: piles.reduce((a, q) => a + q.kg, 0), layers, piles, noTop: false };
            const off = (st[0].side - f.side) / 2;
            out.push({ group: g, x: at.x + off, y: at.y + off, z });
            z += g.h;
          }
        }
        if (z > T + 1e-6) return null;
      }
      // nested rings the layers could not hold: not in this box
      for (const f of st) if (left.get(f)!.some((n) => n > 0)) return null;
    }
    return out;
  };

  const lowest = Math.max(...fams.map((f) => f.pitch));
  const pieces = (gs: Group[]) => gs.reduce((a, g) => a + g.piles.reduce((x, q) => x + q.n, 0), 0);
  const all = pieces(c.groups.map((pg) => pg.group));
  const caps = capsOf(b);
  if (c.groups.length > 1 ? kgAll > caps.kg + 1e-6 : kgAll > caps.first + 1e-6) return null;
  const inner = insideOf(b, s);
  const Tmax = inner.H - top;
  if (Tmax < lowest - 1e-6 || fixed.some((g) => g.h > Tmax + 1e-6)) return null;
  const placed = layout(inner, Tmax);
  if (!placed || pieces(placed.map((p) => p.group)) !== all) return null;
  return { placed, used: new Set(placed.map((p) => p.group)), net: placed.reduce((a, p) => a + p.group.kg, 0), vol: placed.reduce((a, p) => a + p.group.side * p.group.side * p.group.h, 0) };
}

// --------------------------------------------------------------------------------------------------- by hand

/** A line still to pack. */
interface HandKind {
  proto: Pile;
  left: number;
  kgEach: number;
  pitch: number;
  seq: number;
}
/** A gasket size: every line of that OD and bore. */
interface HandSize {
  od: number;
  bore: number;
  kinds: HandKind[];
  left: number;
  /** The most room for stacks under the lid of any standard box that takes it. */
  tall: number;
  /** The fewest pieces a stack of it has, wherever it goes: its share of the fewest stacks the size stands in. */
  share: number;
}
/** A stack in a crate, on the floor or in a bore: one pile (or none) in each square of the floor column it is in. */
interface HandStack {
  size: HandSize;
  piles: (Pile | null)[];
  /** Centre, from the centre of the floor column. */
  x: number;
  y: number;
  depth: number;
  kids: HandStack[];
  /** Nested: the clear space it keeps from the bore and its neighbours. */
  g: number;
  /** Where its kids stand in its bore, from its middle, as laid out so far (the floor plan, 2D). */
  plan: { x: number; y: number }[];
  /** Lines of its size stood on its own in the column's top square, one on another: one tube (each with its start layer). */
  extra?: Pile[];
}
/** One nesting of the whole order, crated: at stack height H, the bores filled tightest first or (roomy) roomiest first. */
type NestRun = { crates: Crate[]; vol: number; H: number; own: number; roomy: boolean };
/** A column on a crate floor: its squares bottom up (every pile in each, the floor stack's own first), and its stack. */
interface HandColumn {
  x: number;
  y: number;
  squares: Pile[][];
  stack: HandStack;
}

/**
 * Crates packed as a packer does it, from a list of standard sizes:
 *
 * 1. the biggest gasket left picks the box (the one whose floor it and the next big ones fill best), and stands on
 *    its floor: all of it in one stack if the box is high enough, otherwise in the fewest stacks that are, alike;
 * 2. then, size by size, the smaller gaskets go inside: each into the tightest bore in the crate that takes it, as
 *    many stacks of it as the bore has room for, spread out evenly, up to the lid; a stack nested in a bore takes
 *    smaller ones in its own bore in turn. What goes in no bore stands on the floor beside, if all of it fits;
 * 3. what is left starts the next crate, its biggest gasket first.
 *
 * The works' spacing rules hold throughout: the gaps between stacks and to the walls, the clearance of a nested
 * gasket to the bore, its step in OD, and gaskets of different sizes never on one another (a stack is one size).
 * A gasket too big (or too dense) for every standard box gets a crate made to measure.
 */
export function packByHand(piles: Pile[], s: Settings, deckW: number, sizes: StdSize[]): Crate[] {
  const boxes = [...sizes].filter((b) => b.L > 0 && b.W > 0 && b.H > 0 && Math.min(b.L, b.W) * IN <= deckW + 1e-6).sort((a, b) => a.L * a.W * a.H - b.L * b.W * b.H);
  const gap = s.sizeGap ?? s.pile;
  const wall = s.sizeGap ?? s.wall;
  const top = s.sizeTop ?? s.top;
  const odStep = s.nestStep ?? 0;
  const capOf = (b: StdSize) => {
    const dense = densityCap({ L: b.L * IN, W: b.W * IN, H: b.H * IN }, s);
    return { kg: Math.min(s.crateMaxKg, dense), first: dense };
  };

  // the lines and the sizes, widest first
  const byLine = new Map<string, HandKind>();
  for (const p of piles) {
    const k = byLine.get(p.line);
    if (k) k.left += p.n;
    else byLine.set(p.line, { proto: p, left: p.n, kgEach: p.kg / Math.max(1, p.n), pitch: p.pitch ?? p.thk + s.sheet, seq: 0 });
  }
  const bySize = new Map<string, HandSize>();
  for (const k of byLine.values()) {
    const key = `${k.proto.od.toFixed(1)}x${k.proto.bore.toFixed(1)}x${k.proto.stack ? 1 : 0}`;
    const z = bySize.get(key) ?? { od: k.proto.od, bore: k.proto.bore, kinds: [], left: 0, tall: 0, share: 0 };
    z.kinds.push(k);
    z.left += k.left;
    bySize.set(key, z);
  }
  const all = [...bySize.values()].sort((a, b) => b.od - a.od || a.bore - b.bore);
  const sizeOfKind = new Map<HandKind, HandSize>(all.flatMap((z) => z.kinds.map((k) => [k, z] as [HandKind, HandSize])));
  for (const z of all)
    for (const b of boxes) {
      const inner = insideOf(b, s);
      if (inner.L >= z.od + 2 * wall - 1e-6 && inner.W >= z.od + 2 * wall - 1e-6) z.tall = Math.max(z.tall, inner.H - top);
    }
  for (const z of all) {
    const least = Math.max(1, Math.ceil(z.kinds.reduce((a, k) => a + k.left * k.pitch, 0) / Math.max(z.tall, 1) - 1e-9));
    // (a size that needs several stacks anyway: a stack in a bore may be a quarter of a full one, no less)
    z.share = Math.ceil((z.left / least) * (least > 1 ? 0.25 : 1));
  }
  /** A gasket stands in no more stacks than the highest box would need for it: no box wins by spreading it thin. */
  const thin = (z: HandSize, cols: { k: HandKind; n: number }[][]) =>
    z.kinds[0].proto.stack && cols.length > Math.max(1, Math.ceil(cols.reduce((a, c) => a + c.reduce((x, r) => x + r.n * r.k.pitch, 0), 0) / Math.max(z.tall, 1) - 1e-9));
  const kindOf = new WeakMap<Pile, HandKind>();
  const borePlans = new Map<string, { x: number; y: number }[] | null>();
  // how many stacks of one size a bore takes, in even rings (asked often: kept)
  const held = new Map<string, number>();
  const ringsHold = (B: number, r: number, g: number) => {
    const key = `${B}|${r}|${g}`;
    if (!held.has(key)) held.set(key, boreRoom(B, r, g));
    return held.get(key)!;
  };
  const make = (k: HandKind, n: number): Pile => {
    const p: Pile = { ...k.proto, id: `${k.proto.line}.${++k.seq}`, n, h: +(n * k.pitch).toFixed(2), kg: n * k.kgEach, x: 0, y: 0, depth: 0 };
    kindOf.set(p, k);
    return p;
  };
  const take = (z: HandSize, k: HandKind, n: number) => {
    k.left -= n;
    z.left -= n;
  };
  const hosts = (p: Pile) => s.nest && p.stack && !p.rib && !(s.nestMax > 0 && p.od > s.nestMax) && bigEnough(p, s);
  /** May size z go inside a gasket like p at all (never mind the room)? */
  const goesIn = (z: HandSize, p: Pick<Pile, 'od' | 'bore' | 'stack' | 'rib' | 'size'>) =>
    hosts(p as Pile) && z.kinds[0].proto.stack && mayNest(z.kinds[0].proto, s) && z.od <= p.od - odStep + 1e-6 && z.od / 2 + Math.max(nestGap(z.kinds[0].proto, s), s.pile) <= p.bore / 2 + 1e-6;

  /**
   * The columns size z would stand in under height T, with at most `kg` in them: its lines one after another, in the
   * fewest columns that high, shared out evenly (a gasket that carries nothing: one to a column). Nothing is taken yet.
   */
  const columnsFor = (z: HandSize, T: number, kg: number, first: number, colKg = Infinity): { k: HandKind; n: number }[][] => {
    const runs: { k: HandKind; n: number }[] = [];
    let room = kg;
    for (const k of z.kinds) {
      if (k.left <= 0 || k.pitch > T + 1e-6) continue;
      let n = Math.min(k.left, k.kgEach > 0 ? Math.floor(room / k.kgEach + 1e-9) : k.left);
      // one piece heavier than the crate limit still goes, alone, if the box is not too dense with it
      if (n < 1 && !runs.length && room >= kg - 1e-9 && k.kgEach <= first + 1e-6) n = 1;
      if (n < 1) continue;
      runs.push({ k, n });
      room -= n * k.kgEach;
    }
    if (!runs.length) return [];
    if (!z.kinds[0].proto.stack) return runs.flatMap((r) => Array.from({ length: r.n }, () => [{ k: r.k, n: 1 }]));
    const total = runs.reduce((a, r) => a + r.n * r.k.pitch, 0);
    // (no column heavier than `colKg`: as many more as that takes)
    const least = Math.max(1, Math.ceil(total / T - 1e-9), Math.ceil(runs.reduce((a, r) => a + r.n * r.k.kgEach, 0) / colKg - 1e-9));
    /** The runs dealt out over c columns: each column up to `to` high (the last one takes what is left). */
    const deal = (c: number, to: (j: number) => number) => {
      const cols: { k: HandKind; n: number }[][] = Array.from({ length: c }, () => []);
      let h = 0;
      let j = 0;
      for (const r of runs) {
        let left = r.n;
        while (left > 0) {
          // pieces of this run whose middle is below the column's line
          const n = j === c - 1 ? left : Math.min(left, Math.max(0, Math.floor((to(j) - h) / r.k.pitch + 0.5)));
          if (n > 0) {
            cols[j].push({ k: r.k, n });
            h += n * r.k.pitch;
            left -= n;
          }
          if (left > 0) j++;
        }
      }
      return cols.filter((col) => col.length);
    };
    // (each column under the height, and within `colKg`: lines of one size may weigh differently)
    const fitsUnder = (cols: { k: HandKind; n: number }[][]) =>
      cols.every((col) => col.reduce((a, r) => a + r.n * r.k.pitch, 0) <= T + 1e-6 && (col.length === 1 && col[0].n === 1 ? true : col.reduce((a, r) => a + r.n * r.k.kgEach, 0) <= colKg + 1e-6));
    // shared out evenly over the fewest columns; a column over the height (or the weight) by the rounding: one column more
    for (let c = least; c <= least + 4; c++) {
      const cols = deal(c, (j) => ((j + 1) * total) / c);
      if (fitsUnder(cols)) return cols;
    }
    // (lines of very different thickness): each column filled to the height in turn
    const cols: { k: HandKind; n: number }[][] = [[]];
    let h = 0;
    let w = 0;
    for (const r of runs) {
      let left = r.n;
      while (left > 0) {
        // (an empty column takes one at least, however near its thickness is to the height; none over the weight)
        const byW = r.k.kgEach > 0 ? Math.floor((colKg - w) / r.k.kgEach + 1e-9) : Infinity;
        const n = Math.min(left, Math.max(h > 0 ? 0 : 1, Math.min(Math.floor((T - h) / r.k.pitch + 1e-9), byW)));
        if (n > 0) {
          cols[cols.length - 1].push({ k: r.k, n });
          h += n * r.k.pitch;
          w += n * r.k.kgEach;
          left -= n;
        }
        if (left > 0) {
          cols.push([]);
          h = 0;
          w = 0;
        }
      }
    }
    return cols.filter((col) => col.length);
  };

  const crates: Crate[] = [];
  // what a trial took, to put back
  let log: { z: HandSize; k: HandKind; n: number }[] | null = null;
  const takeLogged = (z: HandSize, k: HandKind, n: number) => {
    take(z, k, n);
    log?.push({ z, k, n });
  };
  const custom = (lead: HandSize) => {
    // no standard box takes it: a crate made to measure round it, rounded up onto the range
    const k = lead.kinds.find((x) => x.left > 0)!;
    const per = k.proto.stack ? Math.max(1, Math.floor(s.maxPile / k.pitch + 1e-9)) : 1;
    const own: Pile[] = [];
    for (let rest = k.left; rest > 0; rest -= Math.min(per, rest)) own.push(make(k, Math.min(per, rest)));
    const made = packCrates(nest(own, { ...s, nest: false }), s, deckW, 1)[0];
    for (const pg of made.groups) for (const q of pg.group.piles) take(lead, k, q.n);
    crates.push(snapToRange({ ...made, id: `k${crates.length + 1}`, no: crates.length + 1, name: `Custom ${made.name}`, standard: false }, boxes, s, deckW));
  };

  /** A floor that is one endless row: each square after the last. */
  type Floor = Pick<MaxRects, 'find' | 'place' | 'largest'> & { clone(): Floor };
  const row = (at: number): Floor => {
    let x = at;
    return {
      find: (w: number, h: number) => ({ x, y: 0, w, h, turned: false }),
      place: (r: { w: number }) => {
        x += r.w;
      },
      get largest() {
        return Infinity;
      },
      clone: () => row(x),
    };
  };

  /** Packs box b from what is left, the biggest gasket first: the squares, or null if the biggest does not stand in it. */
  const fill = (
    b: StdSize,
    lead: HandSize,
    virt?: { inner: { L: number; W: number; H: number }; colKg: number; roomy?: boolean; keep?: Map<HandSize, HandSize> },
  ): PlacedGroup[] | null => {
    // (virt: no box, a floor as long as need be and stacks no taller than its height: the nesting of the whole order,
    // each column within `colKg`, to go in crates after. `keep`: the bores of a size kept for one size, until it has
    // gone in — a road of the search)
    const inner = virt?.inner ?? insideOf(b, s);
    const T = inner.H - top;
    if (inner.L < lead.od + 2 * wall - 1e-6 || inner.W < lead.od + 2 * wall - 1e-6 || T <= 0) return null;
    const cap = virt ? { kg: Infinity, first: Infinity } : capOf(b);
    const colKg = virt?.colKg ?? Infinity;
    const kgOf = (col: HandColumn) => col.squares.reduce((a, sq) => a + sq.reduce((x, p) => x + p.kg, 0), 0);
    // (on the long floor of the whole order's nesting the stacks just stand in a row: no need to look for room)
    const floor: Floor = virt ? row(0) : new MaxRects({ x: 0, y: 0, w: inner.L - 2 * wall + gap, h: inner.W - 2 * wall + gap });
    const columns: HandColumn[] = [];
    let kg = 0;
    const heightOf = (sq: Pile[]) => layerHeights(sq, s.sheet).reduce((a, x) => a + x, 0);

    /**
     * Stands size z on the floor, in the columns it needs: as many of them as fit ('some'), or nothing unless all of it
     * fits ('all') or at least a fair stack of it does ('fair').
     */
    const onFloor = (z: HandSize, most: 'some' | 'all' | 'fair') => {
      const cols = columnsFor(z, T, cap.kg - kg, kg > 0 ? 0 : cap.first, colKg);
      if (!cols.length || (!virt && thin(z, cols))) return;
      if (most !== 'some') {
        const trial = floor.clone();
        let n = 0;
        for (const c of cols) {
          const spot = trial.find(z.od + gap, z.od + gap, false, 'corner');
          if (!spot) break;
          trial.place(spot);
          n += c.reduce((x, r) => x + r.n, 0);
        }
        if (n < (most === 'all' ? z.left : Math.min(z.left, z.share))) return;
      }
      for (const c of cols) {
        const spot = floor.find(z.od + gap, z.od + gap, false, 'corner');
        if (!spot) return;
        floor.place(spot);
        const own = c.map((r) => make(r.k, r.n));
        for (const r of c) {
          takeLogged(z, r.k, r.n);
          kg += r.n * r.k.kgEach;
        }
        columns.push({ x: wall + spot.x, y: wall + spot.y, squares: own.map((p) => [p]), stack: { size: z, piles: own, x: 0, y: 0, depth: 0, kids: [], g: 0, plan: [] } });
      }
    };

    /** The most pieces of line k a square takes without growing past `room` (from layer `from` up: on another line). */
    const fits = (sq: Pile[], k: HandKind, room: number, from = 0) => {
      let lo = 0;
      let hi = Math.floor(room / k.pitch + 1e-9);
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (heightOf([...sq, { ...k.proto, n: mid, from }]) <= room + 1e-6) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };

    // the stacks that may still take something in their bore, tightest bore first
    let open: { col: HandColumn; st: HandStack; host: Pile }[] = [];
    const reopen = () => {
      open = [];
      for (const col of columns) {
        const walk = (st: HandStack) => {
          const host = st.piles.find((p) => p) as Pile | undefined;
          // (a stack with a ribbed gasket in any of its squares takes nothing: its ribs would lie over it — the lines stood
          // on it in its bore's tube counted too)
          if (host && hosts(host) && !st.piles.some((p) => p?.rib) && !st.extra?.some((p) => p.rib)) open.push({ col, st, host });
          st.kids.forEach(walk);
        };
        walk(col.stack);
      }
      open.sort((a, x) => a.host.bore - x.host.bore);
    };

    /**
     * Cuts square i of a column in two above its n-th layer, every stack in it with it, so that the upper part can
     * take another line in a bore. Not if a stack would be left in the upper part without the one it stands in.
     */
    const split = (col: HandColumn, i: number, n: number): boolean => {
      // (not a square with a line stood on another in it: that tube is not cut)
      if (n >= col.squares[i][0].n || col.squares[i].some((p) => p.from)) return false;
      const keeps = (st: HandStack, hostUp: boolean): boolean => {
        const up = (st.piles[i]?.n ?? 0) > n;
        return (!up || hostUp) && st.kids.every((kid) => keeps(kid, up));
      };
      if (!keeps(col.stack, true)) return false;
      const upper: Pile[] = [];
      const cut = (st: HandStack) => {
        const p = st.piles[i];
        let up: Pile | null = null;
        if (p && p.n > n) {
          const k = kindOf.get(p)!;
          up = make(k, p.n - n);
          p.n = n;
          p.h = +(n * k.pitch).toFixed(2);
          p.kg = n * k.kgEach;
          upper.push(up);
        }
        st.piles.splice(i + 1, 0, up);
        st.kids.forEach(cut);
      };
      cut(col.stack);
      col.squares.splice(i + 1, 0, upper);
      return true;
    };

    /** The floor plan of st's bore with one more disc of size z in it (clear space g), or null if it does not go. */
    const withOne = (st: HandStack, host: Pile, z: HandSize, g: number, plan = st.plan, more = 0) => {
      const discs = [...st.kids.map((k) => ({ r: k.size.od / 2, g: k.g })), ...Array.from({ length: more + 1 }, () => ({ r: z.od / 2, g }))];
      // (a bore's plan follows from its size and what went into it, in order: asked again and again as boxes are
      // tried, so kept for the order)
      const key = `${host.bore}|${discs.map((d) => `${d.r},${d.g}`).join(';')}`;
      if (!borePlans.has(key)) borePlans.set(key, inBore(host.bore / 2, discs, plan));
      return borePlans.get(key)!;
    };
    /** How many more stacks of size z go in st's bore, up to `most`. */
    const roomFor = (st: HandStack, host: Pile, z: HandSize, g: number, most: number) => {
      // (only this size in the bore: as many as the even rings take)
      if (st.kids.every((k) => Math.abs(k.size.od - z.od) <= 0.5 && Math.abs(k.g - g) <= 0.5))
        return Math.max(0, Math.min(most, ringsHold(host.bore / 2, z.od / 2, g) - st.kids.length));
      let plan = st.plan;
      let n = 0;
      // (counted up to a dozen: enough to tell whether all of it goes in)
      while (n < Math.min(most, 12)) {
        const next = withOne(st, host, z, g, plan, n);
        if (!next) break;
        plan = next;
        n++;
      }
      return n;
    };
    /** Is there room for one more stack of size z in st's bore? (Cheap tests first.) */
    const roomForOne = (st: HandStack, host: Pile, z: HandSize, g: number) => {
      const B = host.bore / 2;
      const r = z.od / 2;
      if (st.kids.every((k) => Math.abs(k.size.od - z.od) <= 0.5 && Math.abs(k.g - g) <= 0.5)) return st.kids.length < ringsHold(B, r, g);
      // the discs with half their clear space round them cannot overlap, and lie in the bore less half the least
      const least = Math.min(g, ...st.kids.map((k) => k.g));
      if (st.kids.reduce((a, k) => a + (k.size.od / 2 + k.g / 2) ** 2, 0) + (r + g / 2) ** 2 > (B - least / 2) ** 2) return false;
      return !!withOne(st, host, z, g);
    };
    /** Where in `open` (tightest bore first) the bores at least `bore` wide begin. */
    const fromBore = (bore: number) => {
      let lo = 0;
      let hi = open.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (open[mid].host.bore < bore - 1e-6) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    /** The bores size z may go in (whatever else is in them already), tightest first, if there is room in them. */
    function* boresFor(z: HandSize, from = 0) {
      const g = Math.max(nestGap(z.kinds[0].proto, s), s.pile);
      const kept = (host: Pile) => {
        const k = kindOf.get(host);
        const want = k && virt?.keep?.get(sizeOfKind.get(k)!);
        return !!want && want !== z && want.left > 0;
      };
      // (the tightest bore first; or, a road of the search, the roomiest)
      if (virt?.roomy) {
        for (let i = open.length - 1; i >= from; i--) {
          const { col, st, host } = open[i];
          if (goesIn(z, host) && !kept(host) && roomForOne(st, host, z, g)) yield { col, st, host, g };
        }
        return;
      }
      for (let i = from; i < open.length; i++) {
        const { col, st, host } = open[i];
        if (goesIn(z, host) && !kept(host) && roomForOne(st, host, z, g)) yield { col, st, host, g };
      }
    }
    /** How many of size z a free place in each of those bores takes (counted with its thickest line). */
    const placeFor = (z: HandSize, bores: { col: HandColumn; st: HandStack }[]) => {
      const k = z.kinds.filter((x) => x.left > 0).sort((a, x) => x.pitch - a.pitch)[0];
      // (what each square of a column takes does not depend on which stack's bore it is: worked out once a column)
      const perCol = new Map<HandColumn, number[]>();
      return bores.map(({ col, st }) => {
        let f = perCol.get(col);
        if (!f) {
          f = [];
          let z0 = 0;
          for (let i = 0; i < col.squares.length; i++) {
            const h = heightOf(col.squares[i]);
            f.push(fits(col.squares[i], k, i === col.squares.length - 1 ? T - z0 : h));
            z0 += h;
          }
          perCol.set(col, f);
        }
        return f.reduce((a, n, i) => a + (st.piles[i] ? n : 0), 0);
      });
    };

    /**
     * Puts size z inside the stacks of the crate: the tightest bore first, as many stacks as it has room for, its lines
     * one on another in each. A size stays together: all that is left of it goes inside here, or else only into a bore
     * that takes a fair stack of it (its share of the fewest stacks it can stand in: all of it, if that is one stack).
     */
    const inBores = (z: HandSize) => {
      if (z.left <= 0) return;
      const g = Math.max(nestGap(z.kinds[0].proto, s), s.pile);
      // the bores that take it, tightest first, from the first wide enough, until they hold all of it
      const all1 = boresFor(z, fromBore(z.od + 2 * g));
      let bores: { col: HandColumn; st: HandStack; host: Pile; g: number }[] = [];
      let each: number[] = [];
      let room = 0;
      // (stepped through by hand: a for…of left early would close it for the rest)
      for (let r = all1.next(); !r.done; r = r.value && room >= z.left ? { done: true, value: undefined } : all1.next()) {
        const b = r.value;
        const [e] = placeFor(z, [b]);
        bores.push(b);
        each.push(e);
        if (e > 0) room += e * roomFor(b.st, b.host, z, b.g, Math.ceil((z.left - room) / e));
      }
      if (!bores.length) return;
      const kgLeft = z.kinds.reduce((a, x) => a + x.left * x.kgEach, 0);
      const whole = kgLeft <= cap.kg - kg + 1e-6 && room >= z.left;
      if (!whole) {
        // a fair stack: on the whole order's long floor, its share of the fewest stacks it needs at this height
        const least = Math.max(1, Math.ceil(z.kinds.reduce((a, x) => a + x.left * x.pitch, 0) / T - 1e-9));
        const need = Math.min(z.left, virt ? Math.ceil((z.left / least) * (least > 1 ? 0.25 : 1)) : z.share);
        if ((kgLeft / z.left) * need > cap.kg - kg + 1e-6) return;
        const keep = bores.map((_, i) => each[i] >= need);
        bores = bores.filter((_, i) => keep[i]);
        each = each.filter((_, i) => keep[i]);
        if (!bores.length) return;
      }
      let changed = false;
      // (all of it going in: on into the bores beyond the ones counted, while any is left)
      function* chain() {
        yield* bores;
        if (!whole) return;
        for (let r = all1.next(); !r.done; r = all1.next()) yield r.value;
      }
      for (const { col, st, host: around, g } of chain()) {
        if (z.left <= 0) break;
        // (a bore listed before a ribbed line was stood on its stack: its ribs would lie over what goes in)
        if (st.piles.some((p) => p?.rib) || st.extra?.some((p) => p.rib)) continue;
        while (z.left > 0 && kg < cap.kg - 1e-6) {
          // a place for it in the bore, on the floor plan, among whatever stands there already
          const plan = withOne(st, around, z, g);
          if (!plan) break;
          // a stack in the bore: in each square of the column where the stack round it stands, as many as the square has
          // layers (in the top square: up to the lid); a line used up below the top of a square: the square is cut there,
          // and the next line goes on above
          const kid: HandStack = { size: z, piles: col.squares.map(() => null), x: 0, y: 0, depth: st.depth + 1, kids: [], g, plan: [] };
          st.kids.push(kid);
          let any = false;
          let z0 = 0;
          for (let i = 0; i < col.squares.length && z.left > 0 && kg < cap.kg - 1e-6; i++) {
            if (st.piles[i]) {
              const sq = col.squares[i];
              const lid = i === col.squares.length - 1 ? T - z0 : heightOf(sq);
              const host = st.piles[i]!.n;
              const room = Math.min(cap.kg - kg, colKg - kgOf(col));
              const takes = (k: HandKind) => Math.min(k.left, k.kgEach > 0 ? Math.floor(room / k.kgEach + 1e-9) : k.left, fits(sq, k, lid));
              // which line: a short one that ends below the top of the stack round it (the square is cut there and
              // the next line goes on above); otherwise the longest that goes in whole, or failing that the most of one
              const lines = z.kinds.filter((x) => x.left > 0).sort((a, x) => x.left - a.left);
              const short = lines.length > 1 ? lines[lines.length - 1] : null;
              let k = short && short.left < host && takes(short) === short.left ? short : null;
              let n = k ? k.left : 0;
              if (!k) {
                for (const x of lines) {
                  const m = takes(x);
                  if (m > n) {
                    k = x;
                    n = m;
                  }
                  if (m === x.left) break;
                }
              }
              if (k && n > 0) {
                const p = make(k, n);
                kid.piles[i] = p;
                sq.push(p);
                takeLogged(z, k, n);
                kg += p.kg;
                any = true;
                const cut = k.left <= 0 && z.left > 0 && host > n && split(col, i, n);
                if (!cut && i === col.squares.length - 1) {
                  // the top square: the size's other lines go on this one, in the same place, up to the lid — one tube
                  // in the bore, as a packer fills a stack before starting another of the size
                  let at = n;
                  while (z.left > 0 && kg < cap.kg - 1e-6) {
                    const room2 = Math.min(cap.kg - kg, colKg - kgOf(col));
                    let x: HandKind | null = null;
                    let m = 0;
                    for (const o of z.kinds.filter((o) => o.left > 0).sort((a, b) => b.left - a.left)) {
                      const can = Math.min(o.left, o.kgEach > 0 ? Math.floor(room2 / o.kgEach + 1e-9) : o.left, fits(sq, o, lid, at));
                      if (can > m) {
                        x = o;
                        m = can;
                      }
                      if (can === o.left) break;
                    }
                    if (!x || m <= 0) break;
                    const q = make(x, m);
                    q.from = at;
                    sq.push(q);
                    (kid.extra ??= []).push(q);
                    takeLogged(z, x, m);
                    kg += q.kg;
                    at += m;
                  }
                }
              }
            }
            z0 += heightOf(col.squares[i]);
          }
          if (!any) {
            st.kids.pop();
            break;
          }
          st.plan = plan;
          changed = true;
        }
      }
      if (changed) reopen();
    };

    onFloor(lead, 'some');
    if (!columns.length) return null;
    reopen();
    // size by size, widest first: inside if it goes, beside if all of it fits
    for (const z of all) {
      if (z.left <= 0 || z === lead) continue;
      if (kg >= cap.kg - 1e-6) break;
      if (open.length) inBores(z);
      if (z.left > 0 && floor.largest >= (z.od + gap) ** 2 - 1e-6) {
        const before = columns.length;
        onFloor(z, 'all');
        if (columns.length > before) reopen();
      }
    }
    // the floor still free: what is left, widest first, as much of each as fits (a fair stack of it at least)
    for (const z of all) {
      if (kg >= cap.kg - 1e-6) break;
      if (z.left > 0 && floor.largest >= (z.od + gap) ** 2 - 1e-6) onFloor(z, 'fair');
    }
    // last, as a packer looks the crate over: a stack standing on its own that would go in a bore (one put down late),
    // the biggest first, is moved into it, the tightest bore that takes it. (Not on the whole order's long floor: there
    // every size came to the bores after all the wider ones were down, and stood alone only if none took it)
    reopen();
    const alone = virt ? [] : columns.filter((c) => c.squares.length === 1 && c.squares[0].length === 1 && !c.stack.kids.length && c.stack.size.kinds[0].proto.stack).sort((a, x) => x.stack.size.od - a.stack.size.od);
    for (const c of alone) {
      const z = c.stack.size;
      const pile = c.squares[0][0];
      const g = Math.max(nestGap(z.kinds[0].proto, s), s.pile);
      for (let i = fromBore(z.od + 2 * g); i < open.length; i++) {
        const { col, st, host } = open[i];
        if (col === c || !goesIn(z, host)) continue;
        const last = col.squares.length - 1;
        if (!st.piles[last]) continue;
        const z0 = col.squares.slice(0, last).reduce((a, sq) => a + heightOf(sq), 0);
        if (heightOf([...col.squares[last], pile]) > T - z0 + 1e-6 || kgOf(col) + pile.kg > colKg + 1e-6) continue;
        const plan = withOne(st, host, z, g);
        if (!plan) continue;
        columns.splice(columns.indexOf(c), 1);
        col.squares[last].push(pile);
        st.kids.push({ size: z, piles: col.squares.map((_, i) => (i === last ? pile : null)), x: 0, y: 0, depth: st.depth + 1, kids: [], g, plan: [] });
        st.plan = plan;
        reopen();
        break;
      }
    }

    // the squares: every stack takes its place in its bore (one in the middle, several of a size evenly round it, sizes
    // mixed as laid out, the group centred), and each square of each column is built
    const placed: PlacedGroup[] = [];
    for (const col of columns) {
      const place = (st: HandStack) => {
        if (!st.kids.length) return;
        const host = st.piles.find((p) => p)!;
        const at = finishBore(
          host.bore / 2,
          st.kids.map((k) => ({ r: k.size.od / 2, g: k.g })),
          st.plan,
        );
        st.kids.forEach((kid, i) => {
          kid.x = st.x + at[i].x;
          kid.y = st.y + at[i].y;
          for (const p of [...kid.piles, ...(kid.extra ?? [])])
            if (p) {
              p.x = kid.x;
              p.y = kid.y;
              p.depth = kid.depth;
            }
          place(kid);
        });
      };
      place(col.stack);
      let z0 = 0;
      col.squares.forEach((sq, i) => {
        const layers = layerHeights(sq, s.sheet);
        const g: Group = {
          id: `k${crates.length + 1}.h${placed.length + 1}`,
          side: sq[0].od,
          h: +layers.reduce((a, x) => a + x, 0).toFixed(2),
          kg: sq.reduce((a, p) => a + p.kg, 0),
          layers,
          piles: sq,
          // nothing stands on a gasket that carries nothing, nor on a square with a stack risen above its own
          noTop: !sq[0].stack || (i === col.squares.length - 1 && sq.some((p) => topLayer(p) > sq[0].n)),
        };
        placed.push({ group: g, x: col.x, y: col.y, z: z0 });
        z0 += g.h;
      });
    }
    return placed;
  };
  const undo = () => {
    for (const t of log ?? []) {
      t.k.left += t.n;
      t.z.left += t.n;
    }
    log = null;
  };
  const envelope = (placed: PlacedGroup[]) => placed.reduce((a, p) => a + p.group.piles.reduce((x, q) => x + q.od * q.od * q.h, 0), 0);

  // fewest crates first (`fewest`): a crate costs far more than any box's volume, so each box is the one that takes the
  // most, and one box for all that is left beats several; the volume is won back after, each crate's box shrunk to the
  // smallest that takes the same. Otherwise a crate counts for a little more than its own volume (0.06 m³: with it the
  // history's orders come out in as many crates as the works packed them in)
  const each = s.fewest === false ? 0.06e9 : 1e12;
  const volOf = (b: StdSize) => b.L * b.W * b.H * IN ** 3;
  /**
   * The height comes last: the floor plan laid out, the box is the lowest on the list with that floor that takes its
   * tallest stack under the lid (and its weight).
   */
  const lowest = (b: StdSize, placed: PlacedGroup[]): StdSize => {
    const tall = Math.max(0, ...placed.map((p) => p.z + p.group.h));
    const net = placed.reduce((a, p) => a + p.group.kg, 0);
    let out = b;
    for (const x of boxes)
      if (x.L === b.L && x.W === b.W && x.H < out.H && insideOf(x, s).H - top >= tall - 1e-6 && net <= capOf(x).kg + 1e-6) out = x;
    return out;
  };

  // nesting first (`nestFirst`): the whole order nested, then the fewest crates
  if (s.nestFirst !== false) {
    const first = nestFirst();
    if (first) {
      // (the nesting was of the whole order already: nothing left for `across` to move)
      crates.push(...first);
      lowerLids(crates, boxes, s);
      return crates;
    }
  }

  // crate by crate: the biggest gasket left, in the box it does best in. Each box that takes it is packed in full to
  // see: first those that take all of that gasket; of them, the best filled, gasket (as its square) over box
  const steps: { b: StdSize | null; lead: HandSize; took: { z: HandSize; k: HandKind; n: number }[] }[] = [];
  for (;;) {
    const lead = all.find((z) => z.left > 0);
    if (!lead) break;
    let pick: StdSize | null = null;
    let best = { whole: false, score: 0 };
    const tried: { b: StdSize; whole: boolean; all: boolean; env: number; vol: number }[] = [];
    for (const b of boxes) {
      log = [];
      const placed = fill(b, lead);
      const got = { whole: lead.left <= 0, score: placed ? envelope(placed) / (volOf(lowest(b, placed)) + each) : 0 };
      if (placed) tried.push({ b, whole: got.whole, all: all.every((z) => z.left <= 0), env: envelope(placed), vol: volOf(lowest(b, placed)) });
      undo();
      if (!placed) continue;
      if (!pick || (got.whole && !best.whole) || (got.whole === best.whole && got.score > best.score * 1.001)) {
        best = got;
        pick = b;
      }
    }
    if (s.fewest !== false && tried.length) {
      // fewest crates first: a box that takes all that is left, the smallest of them; else, of the boxes that take nearly
      // the most (four fifths of it, at least), the smallest: a box a fifth bigger for the last few stacks does not save
      // a crate (on the history and Book1 this gives the fewest crates, and a fifth less volume than the box that takes
      // the very most)
      const tol = 0.2;
      const pool = tried.some((x) => x.whole) ? tried.filter((x) => x.whole) : tried;
      const done = pool.filter((x) => x.all);
      const most = Math.max(...pool.map((x) => x.env));
      const near = done.length ? done : pool.filter((x) => x.env >= most * (1 - tol) - 1e-6);
      pick = near.reduce((a, x) => (x.vol < a.vol - 1e-6 ? x : a)).b;
    }
    log = [];
    if (!pick || !fill(pick, lead)) {
      // no standard box: it will get a crate made to measure; one line of it, as that crate takes
      undo();
      log = [];
      const k = lead.kinds.find((x) => x.left > 0)!;
      takeLogged(lead, k, k.left);
      steps.push({ b: null, lead, took: log });
    } else steps.push({ b: pick, lead, took: log });
    log = null;
  }
  // then back from the last crate: wherever one box takes everything from there on, and costs less than the crates
  // planned from there (their volumes, and something for each crate), that box takes their place
  let tail: { from: number; b: StdSize } | null = null;
  let cost = 0;
  for (let i = steps.length - 1; i >= 0; i--) {
    const st = steps[i];
    for (const t of st.took) {
      t.k.left += t.n;
      t.z.left += t.n;
    }
    cost += st.b ? volOf(st.b) + each : Infinity;
    if (i === steps.length - 1 && st.b) continue; // the last crate is already the box for all that is left
    const rest = all.filter((z) => z.left > 0);
    const restKg = rest.reduce((a, z) => a + z.kinds.reduce((x, k) => x + k.left * k.kgEach, 0), 0);
    const restVol = rest.reduce((a, z) => a + z.kinds.reduce((x, k) => x + k.left * k.pitch * Math.PI * (z.od ** 2 - z.bore ** 2) * 0.25, 0), 0);
    for (const b of boxes) {
      if (volOf(b) + each >= cost) break; // smallest first: none dearer than what is planned
      const inner = insideOf(b, s);
      if (restVol > inner.L * inner.W * inner.H || (rest.length > 1 && restKg > capOf(b).kg + 1e-6)) continue;
      log = [];
      const placed = fill(b, st.lead);
      const all0 = placed !== null && all.every((z) => z.left <= 0);
      undo();
      if (all0) {
        tail = { from: i, b };
        cost = volOf(b) + each;
        break;
      }
    }
  }
  /**
   * The smallest box on the list that takes all a crate took (`took`, out of hand already): each smaller box packed with
   * that and nothing else; the first that takes it all. The pool is left as it was.
   */
  const shrink = (b: StdSize, took: { z: HandSize; k: HandKind; n: number }[], placed: PlacedGroup[]): [StdSize, PlacedGroup[]] => {
    const was = all.map((z) => ({ z, left: z.left, kinds: z.kinds.map((k) => k.left) }));
    const only = () => {
      for (const z of all) {
        z.left = 0;
        for (const k of z.kinds) k.left = 0;
      }
      for (const t of took) {
        t.k.left += t.n;
        t.z.left += t.n;
      }
    };
    let best: [StdSize, PlacedGroup[]] = [b, placed];
    const now = volOf(lowest(b, placed));
    for (const x of boxes) {
      if (volOf(x) >= now - 1e-6) break;
      only();
      const lead = all.find((z) => z.left > 0);
      if (!lead) break;
      const p = fill(x, lead);
      if (p && all.every((z) => z.left <= 0)) {
        best = [x, p];
        break;
      }
    }
    for (const w of was) {
      w.z.left = w.left;
      w.z.kinds.forEach((k, i) => (k.left = w.kinds[i]));
    }
    return best;
  };

  // and the crates are made: everything is back in hand
  const plan = tail ? [...steps.slice(0, tail.from).map((st) => st.b), tail.b] : steps.map((st) => st.b);
  for (const b of plan) {
    const lead = all.find((z) => z.left > 0);
    if (!lead) break;
    if (!b) {
      // made to measure: the whole line planned for it, in as many crates as that takes
      const k = lead.kinds.find((x) => x.left > 0)!;
      while (k.left > 0) custom(lead);
      continue;
    }
    log = [];
    let placed = fill(b, lead);
    const took = log;
    log = null;
    if (!placed) {
      custom(lead);
      continue;
    }
    let box = b;
    if (s.fewest !== false) [box, placed] = shrink(b, took, placed);
    const fit: Fit = { placed, used: new Set(placed.map((p) => p.group)), net: placed.reduce((a, p) => a + p.group.kg, 0), vol: placed.reduce((a, p) => a + p.group.side ** 2 * p.group.h, 0) };
    crates.push(makeCrate(crates.length + 1, lowest(box, placed), fit, s));
  }
  // (a crate made to measure may have taken less than planned for it: what is left gets its own, the same way)
  for (let lead = all.find((z) => z.left > 0); lead; lead = all.find((z) => z.left > 0)) custom(lead);
  across();
  lowerLids(crates, boxes, s);
  return crates;

  /**
   * Nesting first, then crating. The whole order is nested as one, on a floor as long as it need be: every gasket, the
   * widest first, into the tightest bore anywhere in the order that takes it (gaskets under 6" take none; small ones
   * still go inside with `nestSmall`), what no bore takes standing as a stack of its own; no column over the crate's
   * weight limit, nested gaskets and all. Those columns, each a disc with what is in it, then go into crates (`crateUp`),
   * the fewest. How high the stacks may stand changes how much floor they need, so it is tried at a few heights from the
   * list's boxes: the fewest crates, then the least volume. Null if some gasket stands in no stack at any of them.
   */
  function nestFirst(): Crate[] | null {
    const heights = [...new Set(boxes.map((b) => Math.round(insideOf(b, s).H - top)))].filter((h) => h > 0).sort((a, b) => a - b);
    if (!heights.length) return null; // (no box on the list goes across the deck)
    // a few heights, from low to the highest on the list
    const tryH = [...new Set([0.15, 0.35, 0.55, 0.75, 0.9, 1].map((q) => heights[Math.min(heights.length - 1, Math.floor(q * (heights.length - 1)))]))];
    const first = nestAt(tryH);
    if (!first) return null;
    const best = s.fewest === false ? first : boresTree(first, tryH);
    const out = consolidate(tubes(best.crates), best.H);
    for (const z of all) {
      z.left = 0;
      for (const k of z.kinds) k.left = 0;
    }
    return out;
  }

  /**
   * The tree over the bores. The nesting fills each bore with the tightest gasket that goes in: the least floor, but a
   * crate round a big gasket can then go out light while the heavy sizes stand in crates of their own. No plan has
   * fewer crates than the order's weight over the crate limit, ⌈kg / limit⌉ (nor fewer than its big gaskets that share
   * no floor); while the plan is above that, each light crate's big gasket is tried with its bore kept for a heavy size
   * that stands on its own in another crate (whatever would have gone in it going elsewhere) — a branch each, the three
   * most hopeful carried on (the fewest crates, then the weight in the fewest), kept for a second size and a third. A
   * plan at the bound ends it. The best plan stands; the pool is left as it was.
   */
  function boresTree(base: NestRun, tryH: number[]): NestRun {
    const cap = s.crateMaxKg;
    const bound = Math.max(1, Math.ceil(base.crates.reduce((a, c) => a + c.net, 0) / cap - 1e-9));
    if (base.crates.length <= bound || all.length > 60) return base;
    const sizeOf = (p: Pile) => {
      const k = kindOf.get(p);
      return k && sizeOfKind.get(k);
    };
    /** The branches from a plan: a light crate's big gasket, and a heavy size standing on its own elsewhere for its bore. */
    const branches = (r: NestRun, keep: Map<HandSize, HandSize>) => {
      // each size's columns standing on their own (what is nested in them too), crate by crate
      const alone = new Map<HandSize, Map<Crate, number>>();
      for (const c of r.crates)
        for (const g of c.groups) {
          const z = sizeOf(g.group.piles[0]);
          if (!z) continue;
          const m = alone.get(z) ?? new Map<Crate, number>();
          m.set(c, (m.get(c) ?? 0) + g.group.kg);
          alone.set(z, m);
        }
      const taken = new Set(keep.values());
      const out: { host: HandSize; kid: HandSize; gain: number }[] = [];
      for (const c of r.crates) {
        const room = cap - c.net;
        if (room < cap * 0.2) continue;
        const big = new Map<HandSize, Pile>();
        for (const g of c.groups) {
          const p = g.group.piles[0];
          const z = sizeOf(p);
          if (z && hosts(p) && !keep.has(z)) big.set(z, p);
        }
        for (const [host, p] of big)
          for (const kid of all) {
            if (kid === host || taken.has(kid) || keep.has(kid) || !goesIn(kid, p)) continue;
            let away = 0;
            for (const [o, kg] of alone.get(kid) ?? []) if (o !== c) away += kg;
            if (away > 0) out.push({ host, kid, gain: Math.min(away, room) });
          }
      }
      return out.sort((a, b) => b.gain - a.gain).slice(0, 4);
    };
    const heavy = (r: NestRun) => r.crates.reduce((a, c) => a + (c.net / cap) ** 2, 0);
    // (no more crates made to measure than the plan had: boxes off the list are not the way to fewer)
    const made = (r: NestRun) => r.crates.filter((c) => !c.standard).length;
    const better = (a: NestRun, b: NestRun) =>
      made(a) <= made(base) && (a.crates.length < b.crates.length || (a.crates.length === b.crates.length && (a.own < b.own || (a.own === b.own && a.vol < b.vol - 1e-6))));
    // (each branch nested at the plan's own height, its way of filling the bores; and at the next height up, for the
    // taller stack a kept bore may want)
    const up = tryH.filter((h) => h > base.H + 1e-6).sort((a, b) => a - b);
    const heights = [base.H, ...up.slice(0, 1)];
    let best = base;
    let beam: { keep: Map<HandSize, HandSize>; r: NestRun }[] = [{ keep: new Map(), r: base }];
    const seen = new Set<string>();
    let runs = 0;
    for (let depth = 0; depth < 3 && best.crates.length > bound; depth++) {
      const next: typeof beam = [];
      for (const node of beam)
        for (const b of branches(node.r, node.keep)) {
          if (runs >= 24) break;
          const keep = new Map(node.keep).set(b.host, b.kid);
          const key = [...keep].map(([h, k]) => `${all.indexOf(h)}>${all.indexOf(k)}`).sort().join(',');
          if (seen.has(key)) continue;
          seen.add(key);
          runs++;
          const r = nestAt(heights, { keep, roomy: base.roomy });
          if (!r) continue;
          next.push({ keep, r });
          if (better(r, best)) best = r;
        }
      beam = next.sort((a, b) => a.r.crates.length - b.r.crates.length || heavy(b.r) - heavy(a.r)).slice(0, 3);
    }
    return best;
  }

  /**
   * The pool as it is: nested and crated at each height, the best (the pool is left as it was); null if none takes it
   * all. `how`: the bores kept for a size (the tree over the bores), and one way of filling them only.
   */
  function nestAt(tryH: number[], how: { keep?: Map<HandSize, HandSize>; roomy?: boolean } = {}): NestRun | null {
    const start = all.map((z) => ({ z, left: z.left, kinds: z.kinds.map((k) => k.left) }));
    const reset = () => {
      for (const w of start) {
        w.z.left = w.left;
        w.z.kinds.forEach((k, i) => (k.left = w.kinds[i]));
      }
    };
    const widest = Math.max(...all.filter((z) => z.left > 0).map((z) => z.od));
    let best: NestRun | null = null;
    // the roads of the search at its root: each height, and (an order of a few dozen sizes) the bores filled tightest
    // first or roomiest first
    const ways = how.roomy !== undefined ? [how.roomy] : all.filter((z) => z.left > 0).length <= 60 ? [false, true] : [false];
    const roads = tryH.flatMap((H) => ways.map((roomy) => ({ H, roomy })));
    for (const { H, roomy } of roads) {
      reset();
      const lead = all.find((z) => z.left > 0);
      if (!lead) return { crates: [], vol: 0, H, own: 0, roomy };
      const placed = fill({ L: 0, W: 0, H: 0 }, lead, { inner: { L: 1e9, W: widest + 2 * wall + 1, H: H + top }, colKg: s.crateMaxKg, roomy, keep: how.keep });
      if (!placed || all.some((z) => z.left > 0)) continue;
      // the columns, each with what is nested in it
      const by = new Map<string, PlacedGroup[]>();
      for (const p of placed) {
        const key = `${p.x},${p.y}`;
        by.set(key, [...(by.get(key) ?? []), p]);
      }
      const cs = crateUp(
        [...by.values()].map((groups) => ({
          groups,
          side: groups[0].group.side,
          h: Math.max(...groups.map((g) => g.z + g.group.h)),
          kg: groups.reduce((a, g) => a + g.group.kg, 0),
        })),
      );
      const vol = cs.reduce((a, c) => a + c.outer.L * c.outer.W * c.outer.H, 0);
      // the fewest crates; then the fewest stacks of their own (the most nested); then the least volume
      const own = cs.reduce((a, c) => a + new Set(c.groups.filter((g) => g.z < 1e-6).map((g) => `${g.x},${g.y}`)).size, 0);
      if (!best || cs.length < best.crates.length || (cs.length === best.crates.length && (own < best.own || (own === best.own && vol < best.vol)))) best = { crates: cs, vol, H, own, roomy };
    }
    reset();
    return best;
  }

  /**
   * Crates brought together: no box left half empty when what is in it goes in with another crate's. The emptiest
   * crate first, with each other crate in turn (the emptiest first): all that is in the two nested afresh — the same
   * nesting, so a ring of one may go in a bore of the other — and crated; if it all goes in one box (the spacing rules,
   * the lid, the weight limit kept), that one box takes the place of the two. Over again until no two go together.
   */
  function consolidate(cs: Crate[], H: number): Crate[] {
    const was = all.map((z) => ({ z, left: z.left, kinds: z.kinds.map((k) => k.left) }));
    const lineOf = new Map<string, HandKind>(byLine);
    const holds = (c: Crate) => {
      const m = new Map<string, number>();
      for (const g of c.groups) for (const p of g.group.piles) m.set(p.line, (m.get(p.line) ?? 0) + p.n);
      return m;
    };
    const biggest = Math.max(...boxes.map((b) => { const i = insideOf(b, s); return i.L * i.W * i.H; }));
    const bulk = (c: Crate) => c.groups.reduce((a, g) => a + g.group.side ** 2 * g.group.h, 0);
    let list = [...cs];
    let tries = 0;
    const most = 20 + 2 * cs.length; // (a few tries a crate: enough for an order, quick for a big one)
    const together = (a: Crate, b: Crate): Crate | null => {
      if (!a.standard || !b.standard || a.net + b.net > s.crateMaxKg + 1e-6 || bulk(a) + bulk(b) > biggest) return null;
      tries++;
      for (const z of all) {
        z.left = 0;
        for (const k of z.kinds) k.left = 0;
      }
      for (const c of [a, b])
        for (const [line, n] of holds(c)) {
          const k = lineOf.get(line)!;
          k.left += n;
          all.find((z) => z.kinds.includes(k))!.left += n;
        }
      const r = nestAt([H]);
      return r && r.crates.length === 1 ? r.crates[0] : null;
    };
    for (let again = true; again && tries < most; ) {
      again = false;
      const order = [...list].sort((x, y) => x.fill - y.fill || x.net - y.net);
      // (each pair once: the two together are the same either way round)
      // (from a crate under half full: a fuller one has no room to give)
      search: for (let i = 0; i < order.length && order[i].fill < 0.5; i++)
        for (let j = i + 1; j < order.length; j++) {
          const a = order[i];
          const b = order[j];
          if (tries >= most) break search;
          const m = together(a, b);
          if (!m) continue;
          list = [...list.filter((x) => x !== a && x !== b), m];
          again = true;
          break search;
        }
    }
    for (const w of was) {
      w.z.left = w.left;
      w.z.kinds.forEach((k, i) => (k.left = w.kinds[i]));
    }
    // (numbered afresh: ids one to a crate)
    list.forEach((c, i) => {
      c.id = `k${i + 1}`;
      c.no = i + 1;
    });
    return list;
  }

  /**
   * The nested columns into crates, the fewest: crate by crate, the widest column left first, each box on the list
   * packed with as many of the columns left as its floor, lid and weight take (widest first); a box that takes all
   * that is left wins, the smallest; else, of the boxes that take nearly the most floor (four fifths of it), the
   * smallest. The crate then gets the smallest box that takes the same, and the lowest of its floor. A column no box
   * takes gets a crate made to measure round it.
   */
  function crateUp(cols: { groups: PlacedGroup[]; side: number; h: number; kg: number }[]): Crate[] {
    type Col = (typeof cols)[number];
    const out: Crate[] = [];
    const left = [...cols].sort((a, b) => b.side - a.side || b.h - a.h);
    // (what each column's bottom square would stand on others as, and what its top square carries as: kept)
    const bottomOf = new Map<Col, Top>();
    const topSq = (c: Col) => c.groups.reduce((a, g) => (g.z > a.z ? g : a));
    /**
     * Box b packed from `list` (widest first): each column on a tower already standing in the box if it may stand on
     * that tower's top square (same size, the rings in them agreeing; another size only with `mixSizes`, smaller, at
     * least `stackShare` of the side under it) and the lid allows, the tower with the smallest top it fits first, the
     * highest of those; else on the floor, if there is room. Null unless the first column goes in. `area` is what it
     * took, as gasket squares by height.
     */
    const into = (b: StdSize, list: Col[]) => {
      const inner = insideOf(b, s);
      const T = inner.H - top;
      const cap = capOf(b);
      const lead = list[0];
      if (lead.side + 2 * wall > Math.min(inner.L, inner.W) + 1e-6 || lead.h > T + 1e-6 || lead.kg > cap.kg + 1e-6) return null;
      const floor = new MaxRects({ x: 0, y: 0, w: inner.L - 2 * wall + gap, h: inner.W - 2 * wall + gap });
      const took: Col[] = [];
      const placed: PlacedGroup[] = [];
      const towers: { x: number; y: number; side: number; h: number; top: Group }[] = [];
      let kg = 0;
      let area = 0;
      const least = list[list.length - 1].side;
      const lowest1 = Math.min(...list.map((c) => c.h));
      for (const c of list) {
        const full = floor.largest < (least + gap) ** 2 - 1e-6;
        // (the floor full and no tower with room for even the lowest column left: done)
        if (full && towers.every((tw) => tw.h + lowest1 > T + 1e-6)) break;
        if (c.h > T + 1e-6 || kg + c.kg > cap.kg + 1e-6) continue;
        let onto: (typeof towers)[number] | null = null;
        if (!bottomOf.has(c)) bottomOf.set(c, topOf(c.groups.reduce((a, g) => (g.z < a.z ? g : a)).group));
        for (const tw of towers) {
          if (tw.h + c.h > T + 1e-6 || tw.top.noTop || !tw.top.piles[0].stack) continue;
          if (!mayStackOn(bottomOf.get(c)!, topOf(tw.top), s.stackShare ?? 0, s)) continue;
          if (!onto || tw.top.side < onto.top.side - 1e-6 || (Math.abs(tw.top.side - onto.top.side) <= 1e-6 && tw.h > onto.h)) onto = tw;
        }
        if (onto) {
          const d = (onto.side - c.side) / 2;
          for (const g of c.groups) placed.push({ ...g, x: onto.x + d, y: onto.y + d, z: g.z + onto.h });
          onto.h += c.h;
          onto.top = topSq(c).group;
        } else {
          if (full) continue;
          const spot = floor.find(c.side + gap, c.side + gap, false, 'corner');
          if (!spot) continue;
          floor.place(spot);
          towers.push({ x: wall + spot.x, y: wall + spot.y, side: c.side, h: c.h, top: topSq(c).group });
          for (const g of c.groups) placed.push({ ...g, x: wall + spot.x, y: wall + spot.y });
        }
        took.push(c);
        kg += c.kg;
        area += c.side ** 2 * c.h;
      }
      return took.length && took[0] === lead ? { took, placed, area } : null;
    };
    type Pick = { b: StdSize; took: Col[]; placed: PlacedGroup[]; area: number; all: boolean; vol: number };
    /** A crate made to measure round a column no standard box takes (plank sides, skids under a heavy one, whole inches). */
    const madeRound = (c: Col, n: number): Crate => {
      const light = c.kg <= (s.lightKg ?? 0);
      const board = light ? s.lightBoard : s.board;
      const skid = light || c.kg <= (s.skidKg ?? 0) ? 0 : s.skid;
      const up = (v: number) => (s.inch ? Math.ceil(v / IN - 1e-9) * IN : Math.ceil(v / 10 - 1e-9) * 10);
      const outer = { L: up(c.side + 2 * s.wall + 2 * board), W: up(c.side + 2 * s.wall + 2 * board), H: up(c.h + s.top + skid + board) };
      const inner = { L: outer.L - 2 * board, W: outer.W - 2 * board, H: outer.H - skid - board };
      const placed = c.groups.map((g) => ({ ...g, x: (inner.L - c.side) / 2, y: (inner.W - c.side) / 2 }));
      const tare = crateTare(outer, s, board, skid);
      const gross = c.kg + tare;
      const at = (f: (p: PlacedGroup) => number) => placed.reduce((a, p) => a + p.group.kg * f(p), 0) / Math.max(c.kg, 1e-9);
      const gz = skid + board + at((p) => p.z + p.group.h / 2);
      const piles = placed.flatMap((p) => p.group.piles);
      const f1 = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
      return snapToRange(
        {
          id: `k${n}`,
          no: n,
          name: `Custom ${f1(outer.L / IN)} × ${f1(outer.W / IN)} × ${f1(outer.H / IN)} in`,
          standard: false,
          cell: c.side,
          a: 1,
          b: 1,
          inner,
          outer,
          board,
          skid,
          groups: placed,
          net: c.kg,
          tare,
          gross,
          fill: placed.reduce((a, p) => a + p.group.side ** 2 * p.group.h, 0) / (inner.L * inner.W * inner.H),
          cog: { x: 0, y: 0, z: (c.kg * gz + (tare * outer.H) / 2) / gross },
          stack: piles.every((p) => p.stack),
          rotate: piles.every((p) => p.rotate),
        },
        boxes,
        s,
        deckW,
      );
    };
    /**
     * The ways to make the next crate from `left` (its widest column in it), at most `k`: a box that takes all that is
     * left (the smallest), or else the smallest of those that take nearly the most (four fifths), the one that takes the
     * most, and the smallest taking half the most at least — each a different set of columns. None: no standard box.
     */
    const ways = (left: Col[], k: number): Pick[] => {
      const tried: Pick[] = [];
      for (const b of boxes) {
        const r = into(b, left);
        if (r) tried.push({ b, ...r, all: r.took.length === left.length, vol: volOf(lowest(b, r.placed)) });
      }
      if (!tried.length) return [];
      const smallest = (xs: Pick[]) => xs.reduce((a, x) => (x.vol < a.vol - 1e-6 ? x : a));
      const done = tried.filter((x) => x.all);
      if (done.length) return [smallest(done)];
      const most = Math.max(...tried.map((x) => x.area));
      const out: Pick[] = [];
      const key = (x: Pick) => x.took.length + ':' + x.took.map((c) => cols.indexOf(c)).sort((a, b) => a - b).join(',');
      for (const x of [
        smallest(tried.filter((x) => x.area >= most * 0.8 - 1e-6)),
        tried.reduce((a, x) => (x.area > a.area + 1e-6 || (Math.abs(x.area - a.area) <= 1e-6 && x.vol < a.vol) ? x : a)),
        smallest(tried.filter((x) => x.area >= most * 0.5 - 1e-6)),
        smallest(tried.filter((x) => x.area >= most * 0.65 - 1e-6)),
      ])
        if (out.length < k && !out.some((o) => key(o) === key(x))) out.push(x);
      return out;
    };
    /** The crate of a pick: columns of one size stacked under the lid, the smallest box that takes the same, the lowest. */
    const finish = (p: Pick, n: number): Crate => {
      let pick = p;
      // the height last, here too: columns of one size side by side in the crate stand on one another, as far as its lid
      // allows (the shortest onto the one it fills closest to the lid; never onto a square something rises above)
      {
        const T = insideOf(pick.b, s).H - top;
        const merged = [...pick.took];
        const sizeOf = (c: Col) => `${c.side.toFixed(1)}x${c.groups[0].group.piles[0].bore.toFixed(1)}`;
        for (let again = true; again; ) {
          again = false;
          const byH = [...merged].sort((a, b) => a.h - b.h);
          for (const c of byH) {
            const under = (o: Col) => topSq(o).group;
            const onto = merged
              .filter(
                (o) =>
                  o !== c &&
                  sizeOf(o) === sizeOf(c) &&
                  o.h + c.h <= T + 1e-6 &&
                  !under(o).noTop &&
                  o.groups[0].group.piles[0].stack &&
                  // (the rings nested in them, one over the other, of one size)
                  mayStackOn(topOf(c.groups.reduce((a, g) => (g.z < a.z ? g : a)).group), topOf(under(o)), s.stackShare ?? 0, s),
              )
              .sort((a, b) => b.h - a.h)[0];
            if (!onto) continue;
            const up = c.groups.map((g) => ({ ...g, z: g.z + onto.h }));
            merged.splice(merged.indexOf(onto), 1, { groups: [...onto.groups, ...up].sort((a, b) => a.z - b.z), side: onto.side, h: onto.h + c.h, kg: onto.kg + c.kg });
            merged.splice(merged.indexOf(c), 1);
            again = true;
            break;
          }
        }
        if (merged.length < pick.took.length) {
          const r = into(pick.b, merged.sort((a, b) => b.side - a.side || b.h - a.h));
          if (r && r.took.length === merged.length) pick = { ...pick, took: merged, placed: r.placed, vol: volOf(lowest(pick.b, r.placed)) };
        }
      }
      // the smallest box that takes the same
      for (const b of boxes) {
        if (volOf(b) >= pick.vol - 1e-6) break;
        const r = into(b, pick.took);
        if (r && r.took.length === pick.took.length) {
          pick = { ...pick, b, placed: r.placed, vol: volOf(lowest(b, r.placed)) };
          break;
        }
      }
      const fit: Fit = { placed: pick.placed, used: new Set(pick.placed.map((x) => x.group)), net: pick.took.reduce((a, c) => a + c.kg, 0), vol: pick.placed.reduce((a, x) => a + x.group.side ** 2 * x.group.h, 0) };
      return makeCrate(n, lowest(pick.b, pick.placed), fit, s);
    };
    const without = (list: Col[], took: Col[]) => {
      const gone = new Set(took.flatMap((c) => c.groups.map((g) => g.group)));
      return list.filter((c) => !c.groups.some((g) => gone.has(g.group)));
    };

    // a search, not one guess: for an order of a few dozen columns, the crates are built along several roads at once —
    // at each crate the few best ways of making it (`ways`), the four most hopeful roads kept (the crates made, and the
    // fewest the rest could still need by weight and by floor; then the volume). A bigger order goes the first way only.
    const roads = cols.length <= 40 ? 4 : 1;
    const floorMost = Math.max(...boxes.map((b) => { const i = insideOf(b, s); return (i.L - 2 * wall + gap) * (i.W - 2 * wall + gap); }));
    const still = (list: Col[]) =>
      list.length ? Math.max(1, Math.ceil(list.reduce((a, c) => a + c.kg, 0) / s.crateMaxKg - 1e-9), Math.ceil(list.reduce((a, c) => a + (c.side + gap) ** 2, 0) / floorMost - 1e-9)) : 0;
    type Road = { left: Col[]; steps: (Pick | Col)[]; vol: number };
    let beam: Road[] = [{ left, steps: [], vol: 0 }];
    const ends: Road[] = [];
    while (beam.length) {
      const next: Road[] = [];
      for (const r of beam) {
        if (!r.left.length) {
          ends.push(r);
          continue;
        }
        const w = ways(r.left, roads);
        if (!w.length) {
          // no standard box takes the widest: made to measure round it
          next.push({ left: r.left.slice(1), steps: [...r.steps, r.left[0]], vol: r.vol });
          continue;
        }
        for (const p of w) next.push({ left: without(r.left, p.took), steps: [...r.steps, p], vol: r.vol + p.vol });
      }
      // the same columns left by two roads: the cheaper one goes on
      const seen = new Map<string, Road>();
      for (const r of next) {
        const k = r.left.map((c) => cols.indexOf(c)).join(',');
        const o = seen.get(k);
        if (!o || r.steps.length < o.steps.length || (r.steps.length === o.steps.length && r.vol < o.vol)) seen.set(k, r);
      }
      beam = [...seen.values()].sort((a, b) => a.steps.length + still(a.left) - (b.steps.length + still(b.left)) || a.vol - b.vol).slice(0, roads);
    }
    const best = ends.reduce((a, r) => (r.steps.length < a.steps.length || (r.steps.length === a.steps.length && r.vol < a.vol) ? r : a));
    for (const st of best.steps) out.push('b' in st ? finish(st, out.length + 1) : madeRound(st, out.length + 1));
    return out;
  }

  /**
   * A square's stacks with a tube more in the bore of q (its lines one on another, the clear space g round it): what is
   * nested in that bore laid out afresh with it (one in the middle, several of a size evenly round it, sizes mixed
   * centred), each place moving with all that stands there — the lines on one another and what is nested in them. New
   * piles; null if the bore has no room for it.
   */
  function boreWith(piles: Pile[], q: Pile, tube: Pile[], g: number): Pile[] | null {
    const inBoreOf = (k: Pile, d: Pile) => Math.hypot(d.x - k.x, d.y - k.y) + d.od / 2 <= k.bore / 2 + 1;
    // the places in the bore: one disc each, however many lines stand one on another there
    const places: Pile[] = [];
    for (const k of piles) if (k.depth === q.depth + 1 && inBoreOf(q, k) && !places.some((o) => Math.hypot(o.x - k.x, o.y - k.y) < 0.5)) places.push(k);
    const discs = [...places.map((k) => ({ r: k.od / 2, g: Math.max(nestGap(k, s), s.pile) })), { r: tube[0].od / 2, g }];
    const at = inBore(q.bore / 2, discs, places.map((k) => ({ x: k.x - q.x, y: k.y - q.y })));
    if (!at) return null;
    const fin = finishBore(q.bore / 2, discs, at);
    const out = piles.map((x) => ({ ...x }));
    places.forEach((k, i) => {
      const dx = q.x + fin[i].x - k.x;
      const dy = q.y + fin[i].y - k.y;
      piles.forEach((d, j) => {
        const here = d.depth === k.depth && Math.hypot(d.x - k.x, d.y - k.y) < 0.5;
        if (here || (d.depth > k.depth && Math.hypot(d.x - k.x, d.y - k.y) < k.bore / 2)) {
          out[j].x += dx;
          out[j].y += dy;
        }
      });
    });
    let from = 0;
    for (const x of tube) {
      const y: Pile = { ...x, depth: q.depth + 1, x: q.x + fin[places.length].x, y: q.y + fin[places.length].y };
      delete y.from;
      if (from) y.from = from;
      out.push(y);
      from += x.n;
    }
    return out;
  }

  /**
   * Last, over the crates of the whole order's nesting, as a packer looks them over: a column standing on its own, of
   * one gasket size (its lines one on another, nothing nested in it), that a free place in a bore would take goes in
   * there, its lines one on another as one tube — in the top square of a column, under that crate's lid, within its
   * weight; in its own crate first, then the tightest bore. What was nested in that bore is laid out afresh round it
   * (one in the middle, several of a size evenly round it, sizes mixed centred), each with what is nested in it. A
   * crate left empty goes.
   */
  function tubes(cs: Crate[]): Crate[] {
    const boxOf = (c: Crate): StdSize => ({ L: c.outer.L / IN, W: c.outer.W / IN, H: c.outer.H / IN });
    const over = (a: PlacedGroup, b: PlacedGroup) => a.x < b.x + b.group.side - 1e-6 && b.x < a.x + a.group.side - 1e-6 && a.y < b.y + b.group.side - 1e-6 && b.y < a.y + a.group.side - 1e-6;
    const changed = new Set<Crate>();
    const same = (a: Pile, b: Pile) => Math.abs(a.od - b.od) <= 0.5 && Math.abs(a.bore - b.bore) <= 0.5;
    // every bore in a column's top square, tightest first (each as its square and its place in the square's stacks)
    // (with what its places take already: the discs and half their clear space, and the least clear space among them)
    // (and the narrowest tube, with its clear space, it was found to have no room for: none wider is tried again)
    type Spot = { t: Crate; h: PlacedGroup; i: number; bore: number; area: number; least: number; full: number };
    const spots: Spot[] = [];
    const taken = (sp: Spot) => {
      const q = sp.h.group.piles[sp.i];
      sp.area = 0;
      sp.least = Infinity;
      sp.full = Infinity;
      for (const k of sp.h.group.piles)
        if (k.depth === q.depth + 1 && !k.from && Math.hypot(k.x - q.x, k.y - q.y) + k.od / 2 <= q.bore / 2 + 1) {
          const g = Math.max(nestGap(k, s), s.pile);
          sp.area += (k.od / 2 + g / 2) ** 2;
          sp.least = Math.min(sp.least, g);
        }
    };
    const addSpots = (t: Crate, h: PlacedGroup, from = 0) => {
      h.group.piles.forEach((q, i) => {
        if (i < from || !hosts(q)) return;
        // (a ribbed line stood on it, in the same place: its ribs lie over the bore)
        if (h.group.piles.some((k) => k.rib && k.depth === q.depth && Math.hypot(k.x - q.x, k.y - q.y) < 0.5)) return;
        const sp: Spot = { t, h, i, bore: q.bore, area: 0, least: Infinity, full: Infinity };
        taken(sp);
        spots.push(sp);
      });
    };
    for (const t of cs) {
      if (!t.standard) continue;
      for (const h of t.groups) if (!t.groups.some((o) => o !== h && o.z > h.z + 1e-6 && over(o, h))) addSpots(t, h);
    }
    spots.sort((a, b) => a.bore - b.bore);
    const gone = new Set<PlacedGroup>();
    for (const c of cs) {
      if (!c.standard) continue;
      // the columns of the crate: each floor square and all that stands on it
      const cols = c.groups.filter((g) => g.z < 1e-6).map((f) => c.groups.filter((g) => over(g, f)).sort((a, b) => a.z - b.z));
      const lone = cols.filter((col) => {
        const p = col[0].group.piles[0];
        return p.stack && mayNest(p, s) && col.every((g) => g.group.piles.length === 1 && same(g.group.piles[0], p) && !g.group.piles[0].from);
      });
      for (const col of lone.sort((a, b) => b[0].group.side - a[0].group.side)) {
        const p = col[0].group.piles[0];
        const kg = col.reduce((a, g) => a + g.group.kg, 0);
        const gp = Math.max(nestGap(p, s), s.pile);
        // (the tube's own height: each of its lines a layer at least as high as its pitch)
        const tall = col.reduce((a, g) => a + g.group.piles[0].n * (g.group.piles[0].pitch ?? g.group.piles[0].thk + s.sheet), 0);
        // the first bore wide enough, then on: in its own crate first, else the tightest anywhere under the weight limit
        let lo = 0;
        for (let hi = spots.length; lo < hi; ) {
          const mid = (lo + hi) >> 1;
          if (spots[mid].bore < p.od + 2 * gp - 1e-6) lo = mid + 1;
          else hi = mid;
        }
        let best: { sp: Spot; piles: Pile[] } | null = null;
        for (const own of [true, false]) {
          for (let k = lo; k < spots.length && !best; k++) {
            const sp = spots[k];
            const { t, h } = sp;
            if ((t === c) !== own || gone.has(h) || col.includes(h)) continue;
            if (t !== c && t.net + kg > capOf(boxOf(t)).kg + 1e-6) continue;
            const q = h.group.piles[sp.i];
            if (p.od > q.od - odStep + 1e-6 || p.od / 2 + gp > q.bore / 2 + 1e-6 || h.z + tall > insideOf(boxOf(t), s).H - top + 1e-6) continue;
            // (cheap first: the discs with half their clear space round them cannot overlap, and lie in the bore less half the least)
            if (sp.area + (p.od / 2 + gp / 2) ** 2 > (q.bore / 2 - Math.min(sp.least, gp) / 2) ** 2 || p.od / 2 + gp >= sp.full - 1e-6) continue;
            const piles = boreWith(h.group.piles, q, col.map((g) => g.group.piles[0]), gp);
            if (!piles) sp.full = Math.min(sp.full, p.od / 2 + gp);
            if (!piles || h.z + layerHeights(piles, s.sheet).reduce((a, x) => a + x, 0) > insideOf(boxOf(t), s).H - top + 1e-6) continue;
            // (the rings over the square under it of one size with its own, level by level: nothing moved over another)
            const under = t.groups.find((o) => o !== h && Math.abs(o.z + o.group.h - h.z) < 1e-6 && over(o, h));
            if (under && !mayStackOn(topOf({ ...h.group, piles }), topOf(under.group), s.stackShare ?? 0, s)) continue;
            best = { sp, piles };
          }
          if (best) break;
        }
        if (!best) continue;
        const { t: to, h } = best.sp;
        const was = h.group.piles.length;
        h.group.piles = best.piles;
        h.group.layers = layerHeights(h.group.piles, s.sheet);
        h.group.h = +h.group.layers.reduce((a, x) => a + x, 0).toFixed(2);
        h.group.kg += kg;
        h.group.noTop = h.group.noTop || h.group.piles.some((x) => topLayer(x) > h.group.piles[0].n);
        c.groups = c.groups.filter((x) => !col.includes(x));
        for (const g of col) gone.add(g);
        // (the tube may take something in its own bore in turn; the square's other bores hold what they did, moved)
        for (const sp of spots) if (sp.h === h) taken(sp);
        addSpots(to, h, was);
        spots.sort((a, b) => a.bore - b.bore);
        // (the weights move with it, for the next one's check)
        c.net -= kg;
        to.net += kg;
        changed.add(c).add(to);
      }
    }
    const out: Crate[] = [];
    for (const c of cs) {
      if (!changed.has(c)) {
        out.push(c);
        continue;
      }
      if (!c.groups.length) continue;
      const fit: Fit = { placed: c.groups, used: new Set(c.groups.map((x) => x.group)), net: c.groups.reduce((a, x) => a + x.group.kg, 0), vol: c.groups.reduce((a, x) => a + x.group.side ** 2 * x.group.h, 0) };
      out.push({ ...makeCrate(c.no, boxOf(c), fit, s), id: c.id, no: c.no, name: c.name });
    }
    out.forEach((c, i) => {
      c.id = `k${i + 1}`;
      c.no = i + 1;
    });
    return out;
  }

  /**
   * Last, across the crates: a stack standing alone (one line, nothing in it, nothing on or under it) that a free bore
   * in a standard crate would take — the tightest, under that crate's lid, within its weight — is moved there, and a
   * crate left empty goes. A bore takes it among what is in it already; the bore is then laid out afresh (one in the
   * middle, several of a size evenly round it, sizes mixed centred), what is nested in each moving with it.
   */
  function across() {
    const boxOf = (c: Crate): StdSize => ({ L: c.outer.L / IN, W: c.outer.W / IN, H: c.outer.H / IN });
    const over = (a: PlacedGroup, b: PlacedGroup) => a.x < b.x + b.group.side - 1e-6 && b.x < a.x + a.group.side - 1e-6 && a.y < b.y + b.group.side - 1e-6 && b.y < a.y + a.group.side - 1e-6;
    const single = (c: Crate, g: PlacedGroup) => !c.groups.some((o) => o !== g && over(o, g));
    const changed = new Set<Crate>();
    for (const c of crates) {
      if (!c.standard) continue;
      for (const g of [...c.groups].sort((a, b) => b.group.side - a.group.side)) {
        const p = g.group.piles[0];
        if (g.group.piles.length !== 1 || !p.stack || !mayNest(p, s) || !single(c, g)) continue;
        const gp = Math.max(nestGap(p, s), s.pile);
        let best: { t: Crate; h: PlacedGroup; q: Pile; piles: Pile[] } | null = null;
        for (const t of crates) {
          if (!t.standard || (t !== c && t.net + p.kg > capOf(boxOf(t)).kg + 1e-6)) continue;
          const lid = insideOf(boxOf(t), s).H - top;
          for (const h of t.groups) {
            if (h === g || !single(t, h)) continue;
            for (const q of h.group.piles) {
              if (!hosts(q) || p.od > q.od - odStep + 1e-6 || p.od / 2 + gp > q.bore / 2 + 1e-6 || (best && q.bore >= best.q.bore)) continue;
              const piles = boreWith(h.group.piles, q, [p], gp);
              if (!piles || layerHeights(piles, s.sheet).reduce((a, x) => a + x, 0) > lid + 1e-6) continue;
              best = { t, h, q, piles };
            }
          }
        }
        if (!best) continue;
        const { t: to, h, piles } = best;
        h.group.piles = piles;
        h.group.layers = layerHeights(h.group.piles, s.sheet);
        h.group.h = +h.group.layers.reduce((a, x) => a + x, 0).toFixed(2);
        h.group.kg += p.kg;
        h.group.noTop = h.group.noTop || h.group.piles.some((x) => topLayer(x) > h.group.piles[0].n);
        c.groups = c.groups.filter((x) => x !== g);
        // (the weights move with it, for the next one's check)
        c.net -= p.kg;
        to.net += p.kg;
        changed.add(c).add(to);
      }
    }
    for (let i = 0; i < crates.length; i++) {
      const c = crates[i];
      if (!changed.has(c)) continue;
      if (!c.groups.length) {
        crates.splice(i--, 1);
        continue;
      }
      const fit: Fit = { placed: c.groups, used: new Set(c.groups.map((x) => x.group)), net: c.groups.reduce((a, x) => a + x.group.kg, 0), vol: c.groups.reduce((a, x) => a + x.group.side ** 2 * x.group.h, 0) };
      crates[i] = { ...makeCrate(c.no, boxOf(c), fit, s), id: c.id, no: c.no, name: c.name };
    }
  }
}

/** The crates of an order: from the standard sizes (as a packer packs them, or square by square), or made to measure. */
export function packOrder(piles: Pile[], s: Settings, deckW: number): Crate[] {
  if (s.useSizes && s.crateSizes?.length) return s.byHand === false ? packStandard(nest(piles, s), s, deckW, s.crateSizes) : packByHand(piles, s, deckW, s.crateSizes);
  return packCrates(nest(piles, s), s, deckW);
}
