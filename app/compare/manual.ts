import type { Crate, Line, Pile, PlacedGroup, Plan, Settings } from '../model/types';
import { makePlan } from '../pack/plan';
import { layerHeights, makePiles, nest } from '../pack/nest';
import { makeCrate, packByHand, packStandard, type StdSize } from '../pack/sizes';

/** A box on an order's packing check list (inches, as written: L × B, and the height). */
export interface PlBox {
  no: number;
  L: number;
  B: number;
  H: number;
  pcs: number;
  kg: number | null;
}
/** An order as the works packed it: its packing check list, without the customer. */
export interface PlOrder {
  prn: string;
  split: string;
  why?: string;
  boxes: PlBox[];
  lines: { sl: number; desc: string; qty: number; uom: string; box: string }[];
  doubts: string[];
}

/** The boxes with a size: a roll or a bundle sent without a box has none. */
export const boxed = (o: PlOrder) => o.boxes.filter((b) => b.L > 0 && b.B > 0 && b.H > 0);

const range = (t: string) => {
  const [a, b] = t.split('-').map(Number);
  return Array.from({ length: Math.max(0, b - a + 1) }, (_, k) => a + k);
};
/** The boxes a check-list row names: "2", "1,3", "1-3". */
export const boxesOf = (b: string) =>
  b
    .split(/[,\s/]+/)
    .flatMap((t) => (/^\d+-\d+$/.test(t) ? range(t) : [Number(t)]))
    .filter((n) => n > 0);

/**
 * How many pieces of each line went into each box. A line in one box: all of it. A line spread over several (the
 * check list names them, not how many went in each): the boxes' own piece counts settle it where they can, box by
 * box; what they leave open is shared out over its boxes by the room they still have.
 */
export function shares(o: PlOrder): { byBox: Map<number, Map<number, number>>; loose: number[] } {
  const nos = new Set(o.boxes.map((b) => b.no));
  const byBox = new Map<number, Map<number, number>>(o.boxes.map((b) => [b.no, new Map()]));
  const room = new Map<number, number>(o.boxes.map((b) => [b.no, b.pcs || 0]));
  const put = (box: number, sl: number, n: number) => {
    if (n <= 0) return;
    const m = byBox.get(box)!;
    m.set(sl, (m.get(sl) ?? 0) + n);
    room.set(box, (room.get(box) ?? 0) - n);
  };
  const loose: number[] = [];
  const open: { sl: number; left: number; boxes: number[] }[] = [];
  for (const l of o.lines) {
    let bs = boxesOf(l.box).filter((n) => nos.has(n));
    if (!bs.length && o.boxes.length === 1) bs = [o.boxes[0].no];
    if (!bs.length) loose.push(l.sl);
    else if (bs.length === 1) put(bs[0], l.sl, l.qty);
    else open.push({ sl: l.sl, left: l.qty, boxes: bs });
  }
  // a box with one spread line still open in it takes as many of it as it has room for
  for (let changed = true; changed; ) {
    changed = false;
    for (const no of nos) {
      const touching = open.filter((x) => x.left > 0 && x.boxes.includes(no));
      if (touching.length !== 1) continue;
      const x = touching[0];
      const n = Math.min(x.left, Math.max(0, room.get(no) ?? 0));
      if (x.boxes.filter((b) => b !== no && open.some((y) => y.left > 0 && y.boxes.includes(b))).length === 0) {
        // its last box: the rest goes here
        put(no, x.sl, x.left);
        x.left = 0;
      } else {
        put(no, x.sl, n);
        x.left -= n;
      }
      x.boxes = x.boxes.filter((b) => b !== no);
      changed = true;
    }
  }
  for (const x of open) {
    if (x.left <= 0) continue;
    const w = x.boxes.map((b) => Math.max(0, room.get(b) ?? 0));
    const tot = w.reduce((a, v) => a + v, 0);
    let left = x.left;
    x.boxes.forEach((b, i) => {
      const n = i === x.boxes.length - 1 ? left : Math.min(left, Math.round(tot ? (x.left * w[i]) / tot : x.left / x.boxes.length));
      put(b, x.sl, n);
      left -= n;
    });
  }
  // a box over its own piece count while a box no line names stands empty (a check list typed "1" on every row): the
  // excess goes to those boxes, whole lines first, as their piece counts take it
  const named = new Set(o.lines.flatMap((l) => boxesOf(l.box)));
  const spare = o.boxes.filter((b) => !named.has(b.no) && (b.pcs || 0) > 0);
  for (const box of o.boxes) {
    let excess = -(room.get(box.no) ?? 0);
    if (excess <= 0 || !spare.length || !box.pcs) continue;
    const m = byBox.get(box.no)!;
    const lines = [...m.entries()].sort((a, b) => b[1] - a[1]);
    const moves: [number, number][] = [];
    for (const [sl, n] of lines) if (n <= excess) { moves.push([sl, n]); excess -= n; }
    for (const [sl, n] of lines) if (excess > 0 && !moves.some((x) => x[0] === sl)) { const k = Math.min(n - 1, excess); if (k > 0) { moves.push([sl, k]); excess -= k; } }
    for (const [sl, n] of moves) {
      m.set(sl, (m.get(sl) ?? 0) - n);
      if (!m.get(sl)) m.delete(sl);
      room.set(box.no, (room.get(box.no) ?? 0) + n);
      let left = n;
      for (const sp of spare) {
        const k = Math.min(left, Math.max(0, room.get(sp.no) ?? 0));
        put(sp.no, sl, k);
        left -= k;
      }
      if (left > 0) put(spare[spare.length - 1].no, sl, left);
    }
  }
  return { byBox, loose };
}

/** Ways to lay a box's contents out, each a little looser than the one before, and what each gives up. */
function tries(inner: number): { why: string; s: Partial<Settings> }[] {
  const tight: Partial<Settings> = { wall: 10, pile: 5, ring: 15, ringSmall: 15, nestStep: 0, top: 0, sizeTop: 0, sizeGap: undefined, nestFrom: 0, nestSmall: true };
  return [
    { why: '', s: {} },
    { why: '', s: { byHand: false } },
    { why: 'tighter gaps than the works’ rules', s: tight },
    { why: 'tighter gaps than the works’ rules', s: { ...tight, byHand: false } },
    { why: 'tighter gaps, and different sizes on one another', s: { ...tight, byHand: false, mixSizes: true, mixFrom: 0, stackShare: 0.3, maxPile: inner } },
  ];
}

const IN = 25.4;

/**
 * The last resort, as a packer does it with a box the rules call too small: the gaskets are round, so a stack goes
 * wherever it rests lowest — into the free ring of a bigger gasket's bore (whatever size is in there already), into a
 * corner the squares would not have left, or on top of what stands there — `gap` clear of the rest and of the walls.
 * A stack that fits nowhere at its height is halved and tried again; what fits nowhere even a gasket at a time is
 * left out.
 */
function drop(stacks: Pile[], inner: { L: number; W: number; H: number }, gap: number, sheet: number): { placed: PlacedGroup[]; left: Pile[] } {
  const placed: PlacedGroup[] = [];
  const left: Pile[] = [];
  const centre = (g: PlacedGroup) => ({ x: g.x + g.group.side / 2, y: g.y + g.group.side / 2 });
  const heightOf = (piles: Pile[]) => layerHeights(piles, sheet).reduce((a, x) => a + x, 0);
  const step = Math.max(8, Math.min(inner.L, inner.W) / 90);
  const queue = [...stacks].sort((a, b) => b.od - a.od || b.n - a.n);
  let seq = 0;
  // the squares by where they are, in cells of 50 mm, so a place is checked only against its neighbours
  const CELL = 50;
  const cols = Math.max(1, Math.ceil(inner.L / CELL));
  const rows = Math.max(1, Math.ceil(inner.W / CELL));
  const cells: PlacedGroup[][] = Array.from({ length: cols * rows }, () => []);
  const clampC = (v: number, n: number) => Math.max(0, Math.min(n - 1, Math.floor(v / CELL)));
  const register = (g: PlacedGroup) => {
    for (let j = clampC(g.y, rows); j <= clampC(g.y + g.group.side, rows); j++) for (let i = clampC(g.x, cols); i <= clampC(g.x + g.group.side, cols); i++) cells[j * cols + i].push(g);
  };
  let stamp = 0;
  const seen = new Map<PlacedGroup, number>();
  const near = (x: number, y: number, reach: number): PlacedGroup[] => {
    stamp++;
    const out: PlacedGroup[] = [];
    for (let j = clampC(y - reach, rows); j <= clampC(y + reach, rows); j++)
      for (let i = clampC(x - reach, cols); i <= clampC(x + reach, cols); i++)
        for (const g of cells[j * cols + i])
          if (seen.get(g) !== stamp) {
            seen.set(g, stamp);
            out.push(g);
          }
    return out;
  };
  /** The lowest place for stack p: in a bore, or on the floor or what stands there; or none. */
  const find = (p: Pile) => {
    const r = p.od / 2;
    /** Where it would rest with its middle at (x, y): on the floor or on what is under it, or in a square's bore. */
    const grown = new Map<PlacedGroup, number>();
    const restAt = (x: number, y: number): { z: number; host: PlacedGroup | null; depth: number } | null => {
      let z = 0;
      let host: PlacedGroup | null = null;
      let depth = 0;
      for (const g of near(x, y, r + gap)) {
        const c = centre(g);
        // (a square well away: nothing to do with it)
        if (Math.abs(x - c.x) >= g.group.side / 2 + r + gap || Math.abs(y - c.y) >= g.group.side / 2 + r + gap) continue;
        // against each gasket of the square: clear outside it, or clear inside its bore
        let inside = false;
        let clash = false;
        let d0 = 0;
        for (const q of g.group.piles) {
          const dx = x - c.x - q.x;
          const dy = y - c.y - q.y;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d >= q.od / 2 + r + gap - 1e-6) continue;
          if (d + r + gap <= q.bore / 2 + 1e-6) {
            if (q === g.group.piles[0]) inside = true;
            d0++;
            continue;
          }
          clash = true;
        }
        if (inside && !clash) {
          // in its bore, on its floor: only if it rises no higher than the square, or nothing stands on it
          if (!grown.has(g)) grown.set(g, heightOf([...g.group.piles, p]));
          const top = g.z + Math.max(g.group.h, grown.get(g)!);
          if (top > inner.H + 1e-6) return null;
          if (top > g.z + g.group.h + 1e-6) {
            const above = placed.some((o) => o !== g && o.z >= g.z + g.group.h - 1e-6 && Math.abs(centre(o).x - c.x) < (o.group.side + g.group.side) / 2 && Math.abs(centre(o).y - c.y) < (o.group.side + g.group.side) / 2);
            if (above) return null;
          }
          if (g.z > z || !host) {
            z = Math.max(z, g.z);
            host = g;
            depth = d0;
          }
        } else if (clash) z = Math.max(z, g.z + g.group.h);
      }
      if (host && z > host.z + 1e-6) host = null; // it rests on something else after all
      if (!host && z + p.h > inner.H + 1e-6) return null;
      return { z, host, depth };
    };
    let best: { x: number; y: number; z: number; host: PlacedGroup | null; depth: number } | null = null;
    // first in the bores: the lowest square, the tightest bore that takes it, the first free place in its ring
    const hosts = placed.filter((g) => g.group.piles[0].bore / 2 >= r + gap - 1e-6).sort((a, b) => a.z - b.z || a.group.piles[0].bore - b.group.piles[0].bore);
    bores: for (const g of hosts) {
      const c = centre(g);
      const R = g.group.piles[0].bore / 2 - r - gap;
      const st = Math.max(3, R / 6);
      const n = Math.floor(R / st + 1e-9);
      for (let j = -n; j <= n; j++)
        for (let i = -n; i <= n; i++) {
          const x = c.x + i * st;
          const y = c.y + j * st;
          if ((i * i + j * j) * st * st > (R + 1e-6) ** 2) continue;
          const at = restAt(x, y);
          if (at?.host) {
            best = { x, y, ...at };
            break bores;
          }
        }
    }
    if (!best) {
      // then the floor and the tops of the squares, row by row: the first place on the floor is the one
      const xs: number[] = [];
      const ys: number[] = [];
      for (let x = r; x <= inner.L - r + 1e-6; x += step) xs.push(x);
      for (let y = r; y <= inner.W - r + 1e-6; y += step) ys.push(y);
      if (inner.L - r > r) xs.push(inner.L - r);
      if (inner.W - r > r) ys.push(inner.W - r);
      for (const g of placed) {
        // the middle of every square, to stand on it
        xs.push(centre(g).x);
        ys.push(centre(g).y);
      }
      xs.sort((a, b) => a - b);
      ys.sort((a, b) => a - b);
      search: for (const y of ys)
        for (const x of xs) {
          const at = restAt(x, y);
          if (!at || at.host) continue;
          if (!best || at.z < best.z - 1e-6) best = { x, y, ...at };
          if (at.z < 1e-6) break search;
        }
    }
    return best as { x: number; y: number; z: number; host: PlacedGroup | null; depth: number } | null;
  };
  while (queue.length) {
    const p = queue.shift()!;
    const r = p.od / 2;
    const best = find(p);
    if (!best) {
      // (not one of it fits anywhere: no use halving it)
      if (p.n > 1 && find({ ...p, n: 1, h: p.pitch ?? p.h / p.n })) {
        // half the stack, twice
        const a = Math.ceil(p.n / 2);
        const per = p.n > 0 ? p.kg / p.n : 0;
        const pitch = p.pitch ?? p.h / Math.max(1, p.n);
        for (const n of [a, p.n - a]) queue.unshift({ ...p, id: `${p.id}.${++seq}`, n, h: +(n * pitch).toFixed(2), kg: n * per });
        queue.sort((a2, b) => b.od - a2.od || b.n - a2.n);
      } else left.push(p);
      continue;
    }
    if (best.host) {
      const g = best.host;
      const c = centre(g);
      g.group.piles.push({ ...p, x: best.x - c.x, y: best.y - c.y, depth: best.depth });
      g.group.layers = layerHeights(g.group.piles, sheet);
      g.group.h = +g.group.layers.reduce((a, x) => a + x, 0).toFixed(2);
      g.group.kg += p.kg;
      g.group.noTop = g.group.noTop || p.n > g.group.piles[0].n;
    } else {
      const own = { ...p, x: 0, y: 0, depth: 0 };
      const layers = layerHeights([own], sheet);
      const g: PlacedGroup = {
        group: { id: `d${placed.length + 1}`, side: p.od, h: +layers.reduce((a, x) => a + x, 0).toFixed(2), kg: p.kg, layers, piles: [own], noTop: !p.stack },
        x: best.x - r,
        y: best.y - r,
        z: best.z,
      };
      placed.push(g);
      register(g);
    }
  }
  return { placed, left };
}

/**
 * One box of the check list, at its own size, with what the check list puts in it. The check list does not say where
 * each stack stood, so the box is laid out by the planner's rules, as tight as it has to be to take it all; a box that
 * does not take it even so shows the rest standing on top, above its lid.
 */
export function packBox(lines: Line[], box: PlBox, s: Settings, deckW: number): { crate: Crate; why: string; over: number; written: boolean } {
  const size: StdSize = { L: box.L, W: box.B, H: box.H };
  const base: Settings = { ...s, crateMaxKg: Infinity, maxDensity: 0, lightKg: 0, crateSizes: [size], useSizes: true };
  const innerH = box.H * IN - (s.sizeBase ?? 25);
  const piles = makePiles(lines, base);
  let last: Crate[] = [];
  let why = '';
  for (const t of tries(innerH)) {
    const st: Settings = { ...base, ...t.s };
    if (!piles.length) break;
    const cs = st.byHand === false ? packStandard(nest(makePiles(lines, st), st), st, deckW, [size]) : packByHand(makePiles(lines, st), st, deckW, [size]);
    last = cs;
    why = t.why;
    if (cs.length === 1 && cs[0].standard !== false) break;
  }
  if (piles.length && !(last.length === 1 && last[0].standard !== false)) {
    // the rules' layouts do not take it: drop the stacks in, round, as tall as the box allows
    // (as close as the packers put them: a few mm round a nested gasket and between stacks)
    const loose: Settings = { ...base, ...tries(innerH)[2].s, ring: 3, ringSmall: 3, pile: 3, wall: 3 };
    const inner = { L: box.L * IN - 2 * (s.sizeWall ?? 12), W: box.B * IN - 2 * (s.sizeWall ?? 12), H: innerH - (loose.sizeTop ?? loose.top ?? 0) };
    const st: Settings = { ...loose, maxPile: inner.H };
    const d = drop(makePiles(lines, st), { ...inner, L: inner.L, W: inner.W }, loose.pile, st.sheet);
    if (d.placed.length) {
      const fit = { placed: d.placed, used: new Set(d.placed.map((p) => p.group)), net: d.placed.reduce((a, p) => a + p.group.kg, 0), vol: d.placed.reduce((a, p) => a + p.group.side ** 2 * p.group.h, 0) };
      const c = makeCrate(1, size, fit, base);
      // what fits nowhere stands on top, above the lid
      const rest = new Map<string, Pile>();
      for (const q of d.left) {
        const m = rest.get(q.line);
        if (m) rest.set(q.line, { ...m, n: m.n + q.n, h: +(m.h + q.h).toFixed(2), kg: m.kg + q.kg });
        else rest.set(q.line, { ...q });
      }
      const over = rest.size ? drop([...rest.values()], { ...inner, H: Infinity }, loose.pile, st.sheet).placed.map((p) => ({ ...p, z: p.z + inner.H })) : [];
      last = over.length ? [c, { ...c, groups: over }] : [c];
      why = 'as close as the packers put them, different sizes on one another';
    }
  }
  const outer = { L: box.L * IN, W: box.B * IN, H: box.H * IN };
  let crate: Crate;
  let over = 0;
  if (!last.length) {
    // nothing the planner can read: the box, empty
    const inner = { L: outer.L - 2 * (s.sizeWall ?? 12), W: outer.W - 2 * (s.sizeWall ?? 12), H: innerH };
    crate = { id: '', no: 0, name: '', cell: 0, a: 1, b: 1, inner, outer, groups: [], net: 0, tare: 0, gross: 0, fill: 0, cog: { x: 0, y: 0, z: outer.H / 2 }, stack: true, rotate: true, standard: true };
  } else {
    // the box that is the check list's: the first one at its size; what went into more boxes stands above its lid
    const own = last.filter((c) => c.standard !== false && Math.abs(c.outer.L - outer.L) < 1 && Math.abs(c.outer.W - outer.W) < 1);
    const first = own[0] ?? last[0];
    const rest = last.filter((c) => c !== first);
    const groups: PlacedGroup[] = [...first.groups];
    let z = first.inner.H;
    for (const c of rest) {
      const top = Math.max(0, ...c.groups.map((g) => g.z + g.group.h));
      const above = c.groups.every((g) => g.z >= first.inner.H - 1e-6); // already set above the lid
      if (above) z = 0;
      for (const g of c.groups) groups.push({ ...g, z: g.z + z });
      over += c.groups.reduce((a, g) => a + g.group.piles.reduce((x, p) => x + p.n, 0), 0);
      z += top;
    }
    const net = groups.reduce((a, g) => a + g.group.kg, 0);
    crate = { ...first, outer, groups, net, gross: first.tare + net, stack: !rest.length && first.stack };
    if (rest.length) why = 'does not take it all even so';
  }
  crate.id = `b${box.no}`;
  crate.no = box.no;
  crate.name = `${box.L} × ${box.B} × ${box.H} in`;
  crate.standard = true;
  // the weight the works wrote down, where the planner's weight of the gaskets in it does not already outweigh it
  const written = !!box.kg && box.kg >= crate.net;
  if (written) {
    crate.gross = box.kg!;
    crate.tare = box.kg! - crate.net;
  }
  return { crate, why, over, written };
}

/** The crates of an order as its check list packed them: one to a box, numbered as the check list numbers them. */
export function manualCrates(o: PlOrder, good: Line[], s: Settings, deckW: number): { crates: Crate[]; notes: string[] } {
  const { byBox, loose } = shares(o);
  const bySl = new Map<string, Line>();
  for (const g of good) if (!bySl.has(g.sl)) bySl.set(g.sl, g);
  const notes: string[] = [];
  const crates: Crate[] = [];
  const tight: number[] = [];
  const mixed: number[] = [];
  const overflow: string[] = [];
  const empty: number[] = [];
  const unread: string[] = [];
  const light: string[] = [];
  for (const box of [...boxed(o)].sort((a, b) => a.no - b.no)) {
    const m = byBox.get(box.no)!;
    const lines: Line[] = [];
    let missing = 0;
    for (const [sl, n] of m) {
      const g = bySl.get(String(sl));
      if (g) lines.push({ ...g, qty: n });
      else missing += n;
    }
    const { crate, why, over, written } = packBox(lines, box, s, deckW);
    crates.push(crate);
    if (box.kg && !written) light.push(`box ${box.no} (${box.kg} kg written, ${Math.round(crate.net)} kg of gaskets by the planner)`);
    if (!m.size) empty.push(box.no);
    else if (!lines.length) unread.push(`box ${box.no}`);
    else if (missing) unread.push(`${missing} pcs in box ${box.no}`);
    if (over) overflow.push(`box ${box.no} (${over} pcs above the lid)`);
    else if (why.includes('one another')) mixed.push(box.no);
    else if (why) tight.push(box.no);
  }
  notes.push('The packing check list gives each box’s size, weight and contents, not where each stack stood: each box is laid out here by the planner, at its own size, with what the check list puts in it.');
  if (tight.length) notes.push(`Box ${tight.join(', ')}: ${tight.length === 1 ? 'takes' : 'take'} its contents only with tighter gaps than the works’ rules (10 mm to the walls, 5 mm between stacks).`);
  if (mixed.length) notes.push(`Box ${mixed.join(', ')}: ${mixed.length === 1 ? 'takes' : 'take'} its contents only packed closer still (a few mm round a nested gasket and between stacks), different sizes standing on one another.`);
  if (overflow.length) notes.push(`Does not take its contents by any of these rules: ${overflow.join(', ')}; the rest is drawn standing on top.`);
  if (empty.length) notes.push(`Box ${empty.join(', ')}: the check list names no line in ${empty.length === 1 ? 'it' : 'them'}; ${empty.length === 1 ? 'it is' : 'they are'} shown empty.`);
  if (unread.length) notes.push(`Not drawn (lines the planner cannot read): ${unread.join(', ')}.`);
  if (loose.length) notes.push(`SL ${loose.join(', ')}: no box on the check list; left out.`);
  const sizeless = o.boxes.filter((b) => !boxed(o).includes(b)).map((b) => b.no);
  if (sizeless.length) notes.push(`Box ${sizeless.join(', ')}: no size on the check list (sent without a box); left out.`);
  const recorded = boxed(o).filter((b) => b.kg).length;
  if (recorded) notes.push(`Crate weights are the check list’s gross weights${recorded < o.boxes.length || light.length ? ' where it gives them' : ''}.`);
  if (light.length) notes.push(`The check list weighs less than the planner’s weight of the gaskets in ${light.join(', ')}: the planner’s weights are used there (its weight for those lines is likely off).`);
  return { crates, notes };
}

/** The whole plan of an order as the works packed it: the check list's boxes, loaded on the vehicles as the planner's. */
export function manualPlan(o: PlOrder, lines: Line[], s: Settings): Plan {
  return makePlan(lines, s, { pack: (good, _piles, deckW) => manualCrates(o, good, s, deckW), keepNumbers: true });
}
