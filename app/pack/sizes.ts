import type { Crate, Group, Pile, PlacedGroup, Settings } from '../model/types';
import { crateTare, packCrates } from './crates';
import { MaxRects } from './maxRects';
import { layerHeights } from './nest';

/**
 * Crates from a list of standard sizes, so the crate makers build the same
 * boxes again and again, instead of a new size for every order.
 *
 * Compaction comes first, at three tiers: gaskets nest (nest.ts), squares fill
 * standard boxes, and crates fill the deck (load.ts). Inside a box the squares
 * lie flat side by side; one rides on another only as a straight column (nearly
 * the same size) or as one cell of a level grid on a much bigger square, never
 * as a smaller square centred on a bigger one (a "mountain" that can tip). No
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
    columns.push({ cx: x + g.side / 2, cy: y + g.side / 2, top: g.side, h: g.h, closed: g.noTop });
    return true;
  };

  // on a square close to its own size (a column), or as one cell of a level grid on a much bigger one
  const onTop = (g: Group) => {
    let best: { c: Column; waste: number; k: number } | null = null;
    for (const c of columns) {
      if (c.closed || c.top + 1e-6 < g.side || c.h + g.h > hc + 1e-6) continue;
      if (s.onTop > 0 && g.side < s.onTop * c.top) continue;
      const split = Math.floor((c.top + pile) / (g.side + pile) + 1e-9);
      const column = g.side >= (share || 0.8) * c.top - 1e-6;
      // neither a column nor a grid: a small square centred on a big one, the start of a mountain
      if (share > 0 && !column && split < 2) continue;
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
        for (let v = 0; v < best.k; v++) subs.push({ cx: c.cx - c.top / 2 + u * (slot + pile) + slot / 2, cy: c.cy - c.top / 2 + v * (slot + pile) + slot / 2, top: slot, h: c.h, closed: false });
      columns = columns.filter((x) => x !== c).concat(subs);
      target = subs[0];
    }
    placed.push({ group: g, x: target.cx - g.side / 2, y: target.cy - g.side / 2, z: target.h });
    target.h += g.h;
    target.top = g.side;
    if (g.noTop) target.closed = true;
    return true;
  };

  // the lowest stack from each one on: once nothing left could still go in, stop looking
  const lowest = new Array<number>(groups.length);
  for (let i = groups.length - 1, m = Infinity; i >= 0; i--) lowest[i] = m = Math.min(m, groups[i].h);
  const full = (i: number) => {
    const side = groups[groups.length - 1].side + pile; // sorted largest first: the last is the narrowest
    if (floor.largest >= side * side - 1e-6) return false;
    return columns.every((c) => c.closed || c.h + lowest[i] > hc + 1e-6);
  };

  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const tooMuch = used.size ? net + g.kg > caps.kg + 1e-6 || filled + vol(g) > room + 1e-6 || (alone && g.side < 0.8 * lead) : g.kg > caps.first + 1e-6;
    if (g.h > hc + 1e-6 || tooMuch) {
      if (i === 0) break; // the box is chosen for the first square: no use going on without it
      continue;
    }
    const ok = flat ? onFloor(g) || onTop(g) : onTop(g) || onFloor(g);
    if (!ok) {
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
  const f1 = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  return {
    id: `k${n}`,
    no: n,
    name: `${f1(b.L)} × ${f1(b.W)} × ${f1(b.H)} in`,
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
    const made = packCrates(left, s, deckW)[0];
    const taken = new Set(made.groups.map((p) => p.group));
    crates.push(snapToRange({ ...made, id: `k${crates.length + 1}`, no: crates.length + 1, name: `Custom ${made.name}`, standard: false }, boxes, s, deckW));
    left = left.filter((g) => !taken.has(g));
  }

  // floor to spare: a family of like stacks (the same host line with the same lines nested in it) has its gaskets
  // re-divided over more, lower stacks of the same layout, side by side, when that gives a smaller standard box, or
  // the same box with lower stacks (three tall stacks in a 2 x 2 box become four lower ones: no empty cell)
  if (s.resplit) {
    const pile = s.sizeGap ?? s.pile;
    const topOf = (placed: PlacedGroup[]) => Math.max(...placed.map((pg) => pg.z + pg.group.h));
    for (let k = 0; k < crates.length; k++) {
      const c = crates[k];
      if (!c.standard) continue;
      const floorUsed = c.groups.filter((pg) => pg.z < 1e-6).reduce((a, pg) => a + (pg.group.side + pile) ** 2, 0);
      const free = c.inner.L * c.inner.W - floorUsed;
      const key = (g: Group) => `${g.piles[0].line}#${[...new Set(g.piles.map((q) => q.line))].sort().join('|')}`;
      const families = new Map<string, Group[]>();
      for (const pg of c.groups) {
        const g = pg.group;
        if (g.noTop || !g.piles.every((q) => q.stack) || Math.max(...g.piles.map((q) => q.n)) < 2) continue;
        families.set(key(g), [...(families.get(key(g)) ?? []), g]);
      }
      const volNow = c.outer.L * c.outer.W * c.outer.H;
      const highNow = topOf(c.groups);
      let best: { b: StdSize; fit: Fit; vol: number; high: number } | null = null;
      for (const fam of families.values()) {
        if (free < (fam[0].side + pile) ** 2) continue; // no room on the floor for one more of these
        const template = fam.reduce((a, g) => (g.piles.length > a.piles.length ? g : a));
        // every piece of the family, by line; how many stacks of each line the template has
        const pieces = new Map<string, number>();
        for (const g of fam) for (const q of g.piles) pieces.set(q.line, (pieces.get(q.line) ?? 0) + q.n);
        const slots = new Map<string, number>();
        for (const q of template.piles) slots.set(q.line, (slots.get(q.line) ?? 0) + 1);
        if ([...pieces.keys()].some((l) => !slots.has(l))) continue; // a line the template has no place for
        const others = c.groups.filter((pg) => !fam.includes(pg.group)).map((pg) => pg.group);
        for (let m = fam.length + 1; m <= fam.length + 4; m++) {
          // the family's pieces of each line shared out evenly over m stacks x that line's places in the template
          const share = new Map([...pieces].map(([l, n]) => [l, { n, places: m * slots.get(l)!, given: 0 }]));
          // every stack of the layout keeps at least one piece, or a nested ring would lose the ring it sits in
          if ([...share.values()].some((e) => e.n < e.places)) continue;
          const fresh: Group[] = [];
          for (let j = 0; j < m; j++) {
            const piles: Pile[] = [];
            for (const t of template.piles) {
              const e = share.get(t.line)!;
              const base = Math.floor(e.n / e.places);
              const n = base + (e.given < e.n - base * e.places ? 1 : 0);
              e.given++;
              if (!n) continue;
              const pitch = t.pitch ?? t.thk + s.sheet;
              piles.push({ ...t, id: `${t.id}.r${k}.${j + 1}`, n, h: +(n * pitch).toFixed(2), kg: (t.kg / t.n) * n });
            }
            if (!piles.length || piles[0].line !== template.piles[0].line) continue;
            const layers = layerHeights(piles, s.sheet);
            fresh.push({ id: `${template.id}.r${k}.${j + 1}`, side: template.side, h: +layers.reduce((a, x) => a + x, 0).toFixed(2), kg: piles.reduce((a, q) => a + q.kg, 0), layers, piles, noTop: false });
          }
          if (fresh.reduce((a, g) => a + g.piles.reduce((b, q) => b + q.n, 0), 0) !== [...pieces.values()].reduce((a, n) => a + n, 0)) continue;
          const all = [...others, ...fresh].sort((a, x) => x.side - a.side || x.h - a.h);
          for (const b of boxes) {
            const v = b.L * b.W * b.H * IN ** 3;
            if (v > volNow + 1e-6) break; // smallest first: none bigger than now
            const fit = bestFit(all, b, capsOf(b));
            if (!fit || fit.used.size !== all.length) continue;
            const high = topOf(fit.placed);
            const better = v < volNow - 1e-6 ? !best || v < best.vol - 1e-6 || (Math.abs(v - best.vol) < 1e-6 && high < best.high - 1) : !best ? high < highNow - 1 : best.vol >= volNow - 1e-6 && high < best.high - 1;
            if (better) best = { b, fit, vol: v, high };
            break; // the smallest box that takes them all, for this split
          }
        }
      }
      if (best) crates[k] = { ...makeCrate(c.no, best.b, best.fit, s), id: c.id, no: c.no };
    }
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
  return crates;
}
