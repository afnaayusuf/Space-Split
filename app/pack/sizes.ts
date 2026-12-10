import type { Crate, Group, Pile, PlacedGroup, Settings } from '../model/types';
import { crateTare, mayStackOn, packCrates, ringsOf, topOf, type Ring } from './crates';
import { MaxRects } from './maxRects';
import { layerHeights, nestGap } from './nest';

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

interface Fit {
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
const insideOf = (b: StdSize, s: Settings) => ({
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
function densityCap(outer: { L: number; W: number; H: number }, s: Settings): number {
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

function makeCrate(n: number, b: StdSize, fit: Fit, s: Settings): Crate {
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
function snapToRange(c: Crate, boxes: StdSize[], s: Settings, deckW: number): Crate {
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
  // level and floored: every crate laid out again so its columns stand level and spread over the floor, in the
  // smallest standard box where that can be done (see levelLayout); a crate it cannot improve stays as it was
  if (s.level) {
    // crates of one size stay one size: the smallest box in which every one of them lies level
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
        // in their own box only if it makes them lower (or as low and more level)
        if (v >= volNow - 1e-6 && !same.some((c, i) => better(fits[i]!.placed, c.groups))) break;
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
    // last, a crate that still has a column sticking up goes into the smallest box where it lies level, a new size or
    // not, up to twice its volume: small squares stand only on the floor or on their own size, and a tight box can
    // leave them no floor to spread over (across the history and 1 000 random PRNs this costs under 0.5 % of volume)
    for (let k = 0; k < crates.length; k++) {
      const c = crates[k];
      if (!c.standard || !sticksUp(c.groups)) continue;
      const volNow = c.outer.L * c.outer.W * c.outer.H;
      // the level the rest of the crate stands at: the tall columns come down to it, nothing is spread thinner
      const tops = columnTops(c.groups).sort((a, b) => a - b);
      const level = tops[Math.floor(tops.length / 2)];
      for (const b of boxes) {
        const v = b.L * b.W * b.H * IN ** 3;
        if (v > volNow * 2 + 1e-6) break;
        if (nameOf(b) === c.name) continue;
        const fit = levelLayout(c, b, s, insideOf, capsOf, level);
        if (!fit || sticksUp(fit.placed)) continue;
        crates[k] = { ...makeCrate(c.no, b, fit, s), id: c.id, no: c.no };
        break;
      }
    }
  }
  if (s.lowLids) {
    // a crate whose stacks stand far below its lid: the same floor, the lowest height on the list over them (a custom
    // crate on the range), never denser than `maxDensity`
    const heights = [...new Set(boxes.map((b) => b.H))].sort((a, b) => a - b);
    for (let k = 0; k < crates.length; k++) {
      const c = crates[k];
      if (!c.standard) continue;
      const tall = Math.max(...c.groups.map((p) => p.z + p.group.h));
      const need = tall + (s.sizeTop ?? s.top) + (s.sizeBase ?? 25);
      const H = heights.find((h) => h * IN >= need - 1e-6);
      if (H === undefined || H * IN >= c.outer.H - 1e-6) continue;
      const b = { L: c.outer.L / IN, W: c.outer.W / IN, H };
      const outer = { L: b.L * IN, W: b.W * IN, H: H * IN };
      if (c.gross > ((s.maxDensity || Infinity) * (outer.L * outer.W * outer.H)) / 1e9) continue;
      const fit = { placed: c.groups, used: new Set(c.groups.map((p) => p.group)), net: c.net, vol: c.groups.reduce((a, p) => a + p.group.side ** 2 * p.group.h, 0) };
      const f1 = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
      crates[k] = { ...makeCrate(c.no, b, fit, s), id: c.id, no: c.no, standard: false, name: `Custom ${f1(b.L)} × ${f1(b.W)} × ${f1(H)} in` };
    }
  }
  return crates;
}

/** A column more than a quarter, and more than 15 mm, above the crate's middle column. */
export function sticksUp(placed: PlacedGroup[]): boolean {
  const tops = columnTops(placed).sort((a, b) => a - b);
  const top = tops[tops.length - 1];
  const mid = tops[Math.floor(tops.length / 2)];
  return tops.length > 1 && top > mid * 1.25 && top > mid + 15;
}

// ---------------------------------------------------------------------------------------------- level layout

/** The top of each column: every square on the floor, with what stands on it (in the order of the floor squares). */
function columnTops(placed: PlacedGroup[]): number[] {
  return placed
    .filter((p) => p.z < 1e-6)
    .map((f) => Math.max(f.z + f.group.h, ...placed.filter((g) => g.z > 1e-6 && g.x >= f.x - 1 && g.y >= f.y - 1 && g.x + g.group.side <= f.x + f.group.side + 1 && g.y + g.group.side <= f.y + f.group.side + 1).map((g) => g.z + g.group.h)));
}

/**
 * Whether layout a is better than b in the same box: its highest top lower (the empty space under the level line,
 * floor left bare included, is that top times the floor less the gaskets, which are the same), or as high and more
 * level (less air above its lower columns).
 */
function better(a: PlacedGroup[], b: PlacedGroup[]): boolean {
  const x = unevenness(a);
  const y = unevenness(b);
  return x.top < y.top - 1 || (x.top <= y.top + 1 && x.air < y.air * 0.98 - 1);
}

/**
 * How level a crate's columns stand: the highest top, and the air above the lower columns up to it (each column's
 * floor area times how far its top is below the highest), in mm³. Level columns have no such air.
 */
function unevenness(placed: PlacedGroup[]): { top: number; air: number } {
  const floor = placed.filter((p) => p.z < 1e-6);
  const tops = columnTops(placed);
  const top = Math.max(0, ...tops);
  return { top, air: floor.reduce((a, f, i) => a + f.group.side * f.group.side * (top - tops[i]), 0) };
}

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
 * A crate's squares laid out again in box b, level and spread over the floor; null if they cannot be.
 *
 * The squares fall into families (a line, or a host line with the same lines nested in its bore, in the same
 * places): each family is a tower of layers that may be cut into squares at any layer, its nested rings going with
 * their host's layers pro rata, no square higher than `maxPile`. Families whose sides are within `stackShare` of
 * each other form a size class. For a level line T, the classes are laid widest first, each filled up to T: on the
 * highest surface that can take it (the top of a column already started, of nearly its own size), and on a new floor
 * cell, as wide as the family, only when no surface can. So every column reaches T but the last. Fewer floor cells as T
 * rises, so the lowest T that fits is found by bisection; of that layout and the one at full height, the lower (then
 * the more level) is kept. Squares that carry nothing (non-stackable gaskets) stand alone on the floor.
 */
function levelLayout(
  c: Crate,
  b: StdSize,
  s: Settings,
  insideOf: (b: StdSize, s: Settings) => { L: number; W: number; H: number },
  capsOf: (b: StdSize) => Caps,
  minT = 0,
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


  // size classes: the widest family left and every family at least `share` of its side
  const order = [...fams].sort((a, b) => b.side - a.side || b.pitch - a.pitch);
  const classes: Family[][] = [];
  for (const f of order) {
    const cls = classes.find((k) => f.side >= share * k[0].side - 1e-6);
    if (cls) cls.push(f);
    else classes.push([f]);
  }
  const kgAll = c.groups.reduce((a, pg) => a + pg.group.kg, 0);

  /**
   * Every square laid out under a level line T, or null if it cannot be. The squares that carry nothing go on the
   * floor first. Then the size classes, widest first, each filled up to T: on the highest surface that can take it
   * first (the top of a column already started, of nearly its own size), and on a new floor cell only when no surface
   * can. So every column reaches the level line but the last.
   */
  const layout = (inner: { L: number; W: number }, T: number): PlacedGroup[] | null => {
    const floor = new MaxRects({ x: 0, y: 0, w: inner.L - 2 * wall + gap, h: inner.W - 2 * wall + gap });
    // pieces of each slot of each family not yet laid out
    const left = new Map(fams.map((f) => [f, [...f.count]]));
    const out: PlacedGroup[] = [];
    // surfaces squares may stand on: a free top (side, height) at x, y (corner)
    let surfaces: { x: number; y: number; side: number; bore: number; rings: Ring[]; z: number }[] = [];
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
    for (const cls of classes) {
      for (const f of cls) {
        let pos = 0;
        while (pos < f.layers) {
          // the surface: the highest one this class can stand on with room for a layer, or a new floor cell
          let best: (typeof surfaces)[number] | null = null;
          for (const sf of surfaces) {
            if (T - sf.z < f.pitch - 1e-6) continue;
            // only a straight column: on a square of nearly its own size, never on a much bigger one; a small gasket
            // only on its own size
            const column = mayStackOn({ side: f.side, bore: f.template[0].bore, rings: ringsOf(f.template) }, sf, share, s);
            if (column && (!best || sf.z > best.z)) best = sf;
          }
          if (!best) {
            // a new column, as wide as the family that starts it
            const at = cell(f.side);
            if (!at) return null;
            best = { ...at, side: f.side, bore: f.template[0].bore, rings: ringsOf(f.template), z: 0 };
            surfaces.push(best);
          }
          // as many layers as fit under T, at most maxPile in one square
          const m = Math.min(f.layers - pos, maxLayers(f.pitch), Math.floor((T - best.z) / f.pitch + 1e-9));
          if (m <= 0) {
            // this surface cannot take a cut of this family: close it and look again
            const closed = best;
            surfaces = surfaces.filter((x) => x !== closed);
            if (closed.z === 0) return null; // not even a fresh floor cell
            continue;
          }
          // the host ring takes these m layers; each nested ring its share of what is left of it, in proportion to the
          // layers its own host gets here, one inside each gasket round it and no taller than that stack
          const rest = left.get(f)!;
          const got = f.template.map(() => 0);
          f.template.forEach((t, slot) => {
            const h = f.host[slot];
            if (h < 0) got[slot] = Math.min(rest[slot], m);
            else if (got[h] > 0) {
              const pt = t.pitch ?? t.thk + s.sheet;
              const ph = f.template[h].pitch ?? f.template[h].thk + s.sheet;
              const share = Math.ceil((rest[slot] * got[h]) / (rest[h] + got[h]) - 1e-9);
              got[slot] = Math.min(rest[slot], share, got[h], Math.floor((got[h] * ph) / pt + 1e-9));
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
          // centred on the square below
          const off = (best.side - f.side) / 2;
          out.push({ group: g, x: best.x + off, y: best.y + off, z: best.z });
          if (best.z + g.h > T + 1e-6) return null;
          // the column's top is the next surface: as wide as this square
          const next = { x: best.x + off, y: best.y + off, side: f.side, bore: f.template[0].bore, rings: ringsOf(piles), z: best.z + g.h };
          surfaces = surfaces.filter((x) => x !== best);
          surfaces.push(next);
          pos += m;
        }
        // nested rings the layers could not hold: not this level line
        if (left.get(f)!.some((n) => n > 0)) return null;
      }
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
  if (Tmax < Math.max(lowest, minT) - 1e-6 || fixed.some((g) => g.h > Tmax + 1e-6)) return null;
  const at = (T: number) => {
    const placed = layout(inner, T);
    return placed && pieces(placed.map((p) => p.group)) === all ? placed : null;
  };
  if (!at(Tmax)) return null;
  // the lowest level line that still fits: bisection (more floor cells as T falls)
  // (no lower than `minT`: a crate moved to a roomier box keeps its stacks' height, not thinned out over the floor)
  let lo = Math.max(lowest, minT);
  let hi = Tmax;
  if (at(lo)) hi = lo;
  else
    for (let it = 0; it < 24 && hi - lo > 0.5; it++) {
      const mid = (lo + hi) / 2;
      if (at(mid)) hi = mid;
      else lo = mid;
    }
  // of the lowest line and the full height, the better: lower, then more level
  const placed = [at(hi)!, at(Tmax)!].reduce((a, x) => (better(x, a) ? x : a));
  return { placed, used: new Set(placed.map((p) => p.group)), net: placed.reduce((a, p) => a + p.group.kg, 0), vol: placed.reduce((a, p) => a + p.group.side * p.group.side * p.group.h, 0) };
}
