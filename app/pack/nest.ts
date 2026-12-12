import { canRotate, canStack, type Group, type Line, type Pile, type Settings } from '../model/types';

/**
 * Height one gasket of a line takes in a stack: the gasket (a spiral wound
 * one at least OD × `bow`, as it does not lie flat) and its share of the
 * cardboard — a `sheet` square to every `sheetEvery` gaskets, but a 3-ply
 * corrugated square (`card`) under every kammprofile and double jacketed one.
 */
export function pitchOf(g: Pick<Line, 'family' | 'od' | 'thk'>, s: Settings): number {
  // (a kammprofile or double jacketed gasket has its own card under it, and no share of the sheets)
  if (g.family === 'KAM' || g.family === 'DJ') return bodyOf(g, s);
  return bodyOf(g, s) + s.sheet / Math.max(1, Math.round(s.sheetEvery ?? 1));
}

/** One gasket's own height in a stack, without the cardboard sheets: under a kammprofile or double jacketed one, its own corrugated card. */
export function bodyOf(g: Pick<Line, 'family' | 'od' | 'thk'>, s: Settings): number {
  const thk = g.thk > 0 ? g.thk : 3;
  const body = g.family === 'SPW' ? Math.max(thk, g.od * (s.bow ?? 0)) : thk;
  return g.family === 'KAM' || g.family === 'DJ' ? body + (s.card ?? s.sheet) : body;
}

/**
 * Splits each line into stacks no taller than `maxPile`, evenly: 100 pieces
 * that make 1.3 stacks become two of 50, not 77 and 23. A stack is n gaskets
 * on cardboard squares, so its height is n × the pitch above. A line
 * marked not stackable gives one gasket per stack: nothing may go on it.
 */
export function makePiles(lines: Line[], s: Settings): Pile[] {
  const out: Pile[] = [];
  for (const g of lines) {
    if (!(g.qty > 0) || !(g.od > 0)) continue;
    const thk = g.thk > 0 ? g.thk : 3;
    const layer = pitchOf(g, s);
    const stack = canStack(g);
    const per = stack ? Math.max(1, Math.floor(s.maxPile / layer + 1e-9)) : 1;
    const count = Math.ceil(g.qty / per);
    const base = Math.floor(g.qty / count);
    let extra = g.qty - base * count;
    for (let k = 0; k < count; k++) {
      const n = base + (extra-- > 0 ? 1 : 0);
      out.push({ id: `${g.id}.${k + 1}`, line: g.id, od: g.od, bore: g.bore, thk, pitch: layer, body: bodyOf(g, s), h: +(n * layer).toFixed(2), n, kg: n * g.kg, x: 0, y: 0, depth: 0, stack, rotate: canRotate(g), ...(g.rib ? { rib: true } : {}), size: g.size ?? 0, family: g.family });
    }
  }
  return out;
}

/** The layer above a stack's last piece: its count, and the layer it starts on (a line on another one, in one stack). */
export const topLayer = (p: Pick<Pile, 'n' | 'from'>) => (p.from ?? 0) + p.n;

/** The height of each layer of a group: the tallest pitch (gasket and cardboard) of the stacks that have a piece on that layer. */
export function layerHeights(piles: Pile[], sheet: number): number[] {
  const count = Math.max(0, ...piles.map(topLayer));
  const out = new Array<number>(count);
  if (piles.every((p) => !p.from)) {
    // (every stack from the floor of the square: a layer has what the layers above it have, and more)
    const byN = [...piles].sort((a, b) => b.n - a.n);
    let i = 0;
    let thickest = 0;
    for (let k = count - 1; k >= 0; k--) {
      while (i < byN.length && byN[i].n > k) {
        const p = byN[i++];
        thickest = Math.max(thickest, p.pitch ?? p.thk + sheet);
      }
      out[k] = thickest;
    }
    return out;
  }
  out.fill(0);
  for (const p of piles) {
    const t = p.pitch ?? p.thk + sheet;
    for (let k = p.from ?? 0; k < topLayer(p); k++) out[k] = Math.max(out[k], t);
  }
  return out;
}

/**
 * A gasket over `nestFrom` inches nominal (one given in mm: a bore wider than
 * that pipe, 6" pipe being 168.3 mm). Only these nest: they go inside bigger
 * ones and take smaller ones in their bore. With `nestSmall`, smaller gaskets
 * may go inside them too, but never take anything themselves.
 */
export function bigEnough(p: Pick<Pile, 'size' | 'bore'>, s: Pick<Settings, 'nestFrom'>): boolean {
  const from = s.nestFrom ?? 0;
  return !from || (p.size ? p.size > from : p.bore > (from + 0.625) * 25.4);
}

/** Clear room, radially, between a nested gasket's OD and the bore it stands in: `ring`, or `ringSmall` for a small gasket. */
export function nestGap(p: Pick<Pile, 'size' | 'bore'>, s: Pick<Settings, 'nestFrom' | 'ring' | 'ringSmall'>): number {
  return bigEnough(p, s) ? s.ring : (s.ringSmall ?? s.ring);
}

/** May `p` go inside some bigger gasket at all? */
export function mayNest(p: Pick<Pile, 'size' | 'bore'>, s: Pick<Settings, 'nestFrom' | 'nestSmall'>): boolean {
  return bigEnough(p, s) || !!s.nestSmall;
}

/**
 * How many circles of radius r fit in a bore of radius B, g apart and g clear of
 * the bore, laid out ring by ring from the outside in (the last, if too small
 * for a ring of two, one in the centre); and those rings.
 */
function rings(B: number, r: number, g: number): { rho: number; m: number }[] {
  const out: { rho: number; m: number }[] = [];
  for (let rho = B - r - g; rho >= -1e-9; rho -= 2 * r + g) {
    if (rho < r + g / 2 - 1e-9) {
      out.push({ rho: 0, m: 1 });
      break;
    }
    out.push({ rho, m: Math.floor(Math.PI / Math.asin(Math.min(1, (r + g / 2) / rho)) + 1e-9) });
  }
  return out;
}

/** How many stacks of radius r fit in a bore of radius B with at least g between them and to the bore. */
export function boreRoom(B: number, r: number, g: number): number {
  return rings(B, r, g).reduce((a, x) => a + x.m, 0);
}

/**
 * Where n stacks of radius r stand in a bore of radius B: spread out as far as
 * they go, so the gap between neighbours and the gap to the bore come out alike
 * (the widest gap at which n still fit: one in the centre; two, three, four ...
 * evenly round a ring; more in rings inside it). Relative to the bore's centre.
 */
export function spread(n: number, B: number, r: number, g: number): { x: number; y: number }[] {
  if (n <= 0) return [];
  let lo = g;
  let hi = B;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (boreRoom(B, r, mid) >= n) lo = mid;
    else hi = mid;
  }
  const out: { x: number; y: number }[] = [];
  let left = n;
  rings(B, r, lo).forEach((ring, j) => {
    const k = Math.min(ring.m, left);
    if (k <= 0) return;
    left -= k;
    const start = j % 2 ? Math.PI / k : 0;
    for (let i = 0; i < k; i++) {
      const a = start + (2 * Math.PI * i) / k;
      out.push({ x: ring.rho * Math.cos(a), y: ring.rho * Math.sin(a) });
    }
  });
  return out;
}

/** A gasket to lay out in a bore, as a disc on the crate's floor plan: its radius and the clear space it keeps. */
export interface Disc {
  r: number;
  g: number;
}
type At = { x: number; y: number };

/** Where circle a (centre, radius) meets circle b: none, or two points. */
function meet(ax: number, ay: number, ar: number, bx: number, by: number, br: number): At[] {
  const dx = bx - ax;
  const dy = by - ay;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d < 1e-9 || d > ar + br + 1e-9 || d < Math.abs(ar - br) - 1e-9) return [];
  const a = (ar * ar - br * br + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, ar * ar - a * a));
  const mx = ax + (a * dx) / d;
  const my = ay + (a * dy) / d;
  return [
    { x: mx + (h * dy) / d, y: my - (h * dx) / d },
    { x: mx - (h * dy) / d, y: my + (h * dx) / d },
  ];
}

/**
 * Discs one after another into a bore of radius B, each where it stands furthest out (against the bore, then against
 * those already in), so the middle is left for the next; `at` holds those already placed. Null if one does not go.
 */
function wallFirst(B: number, discs: Disc[], at: At[]): At[] | null {
  const out = [...at];
  for (let i = at.length; i < discs.length; i++) {
    const { r, g } = discs[i];
    const R = B - g - r; // how far out its middle may go
    if (R < -1e-6) return null;
    const need = (j: number) => r + discs[j].r + Math.max(g, discs[j].g);
    const ok = (p: At) => Math.hypot(p.x, p.y) <= R + 1e-6 && out.every((q, j) => Math.hypot(p.x - q.x, p.y - q.y) >= need(j) - 1e-6);
    const cands: At[] = [{ x: 0, y: 0 }];
    if (R > 1e-6) {
      for (let k = 0; k < 8; k++) cands.push({ x: R * Math.sin((2 * Math.PI * k) / 8), y: -R * Math.cos((2 * Math.PI * k) / 8) });
      out.forEach((q, j) => cands.push(...meet(0, 0, R, q.x, q.y, need(j))));
      for (let j = 0; j < out.length; j++) for (let k = j + 1; k < out.length; k++) cands.push(...meet(out[j].x, out[j].y, need(j), out[k].x, out[k].y, need(k)));
    }
    // furthest out first (then lowest, then leftmost): the first that is clear of all is the place
    const ranked = cands
      .map((p) => ({ p, d: Math.hypot(p.x, p.y) }))
      .filter((c) => c.d <= R + 1e-6)
      .sort((a, b) => b.d - a.d || a.p.y - b.p.y || a.p.x - b.p.x);
    const best = ranked.find((c) => ok(c.p));
    if (!best) return null;
    out.push(best.p);
  }
  return out;
}

/**
 * The discs moved together so the smallest circle round them all (with their clear space) is centred in the bore:
 * the group sits in the middle, every gap kept (all of them inside the bore, the circle round them is too).
 */
function centred(B: number, discs: Disc[], at: At[]): At[] {
  if (at.length < 2) return at.map(() => ({ x: 0, y: 0 }));
  // the circle round them, by stepping towards the furthest one (Bădoiu–Clarkson)
  let cx = at.reduce((a, p) => a + p.x, 0) / at.length;
  let cy = at.reduce((a, p) => a + p.y, 0) / at.length;
  for (let t = 1; t <= 400; t++) {
    let far = -1;
    let fx = 0;
    let fy = 0;
    at.forEach((p, i) => {
      const dx = p.x - cx;
      const dy = p.y - cy;
      const d = Math.hypot(dx, dy);
      const R = discs[i].r + discs[i].g;
      if (d + R > far) {
        far = d + R;
        fx = d > 1e-9 ? p.x + (dx / d) * R : p.x + R;
        fy = d > 1e-9 ? p.y + (dy / d) * R : p.y;
      }
    });
    cx += (fx - cx) / (t + 1);
    cy += (fy - cy) / (t + 1);
  }
  const moved = at.map((p) => ({ x: p.x - cx, y: p.y - cy }));
  return moved.every((p, i) => Math.hypot(p.x, p.y) + discs[i].r + discs[i].g <= B + 1e-6) ? moved : at;
}

const alike = (discs: Disc[]) => discs.every((d) => Math.abs(d.r - discs[0].r) <= 0.5 && Math.abs(d.g - discs[0].g) <= 0.5);

/**
 * The floor plan of a bore of radius B while it is being filled: where each disc stands (its middle, from the bore's),
 * every one its clear space `g` from the bore and from each neighbour (the larger of the two), or null if they do not
 * all go in. Several of one size: evenly round the middle (`spread`, as many as go); sizes mixed: the widest first,
 * each as far out as it goes, against the bore or the ones already in, leaving the middle for the next. `at`, the
 * places of all but the last, is kept if the last finds room among them; else all are laid out afresh.
 */
export function inBore(B: number, discs: Disc[], at?: At[]): At[] | null {
  const n = discs.length;
  if (!n) return [];
  if (alike(discs)) return n <= boreRoom(B, discs[0].r, discs[0].g) ? spread(n, B, discs[0].r, discs[0].g) : null;
  // (the discs with half their clear space round them cannot overlap, and must lie in the bore less half the least)
  const least = Math.min(...discs.map((d) => d.g));
  if (discs.reduce((a, d) => a + (d.r + d.g / 2) ** 2, 0) > (B - least / 2) ** 2 + 1e-6) return null;
  if (n > 40) return null; // (sizes mixed: forty stacks to a bore at most)
  if (at && at.length === n - 1) {
    const more = wallFirst(B, discs, at);
    if (more) return more;
    // laid out afresh only while they are few
    if (n > 8) return null;
  }
  const order = discs.map((_, i) => i).sort((a, b) => discs[b].r - discs[a].r || a - b);
  const laid = wallFirst(
    B,
    order.map((i) => discs[i]),
    [],
  );
  if (!laid) return null;
  const back: At[] = new Array(n);
  order.forEach((i, k) => (back[i] = laid[k]));
  return back;
}

/**
 * The finished plan of a full bore: one disc in the middle; several of one size evenly round it (the gaps to each other
 * and to the bore alike); sizes mixed as laid, the group centred in the bore.
 */
export function finishBore(B: number, discs: Disc[], at: At[]): At[] {
  if (discs.length && alike(discs) && discs.length <= boreRoom(B, discs[0].r, discs[0].g)) return spread(discs.length, B, discs[0].r, discs[0].g);
  return centred(B, discs, at);
}

/**
 * Nests stacks inside the bores of bigger ones: a stack inside a stack, one
 * gasket inside each gasket of the stack round it, on the same cardboard, so a
 * nested stack has no more gaskets than the stack round it, nor stands taller:
 * except in the only stack of its size, whose bore takes a full stack
 * (`maxPile`), and which then carries nothing on top.
 *
 * Stacks of one gasket size (one line or several lines of that size) are
 * filled together, alike: each bore of the size takes the same lines in the
 * same places, their pieces shared out over all of them. So stacks of a size
 * may stand on one another with nothing of another size over a nested ring.
 * The places: as many stacks as the bore has room for, of the widest line that
 * goes in whole (so needs no floor of its own) or, failing that, of the line
 * that fills it most, `pile` apart and `ring` (a small gasket: `ringSmall`) clear of the
 * bore, then spread out so those gaps come out alike: one in the centre; two,
 * three or more evenly round it. Nested stacks fill their own bores the same
 * way, first; free places left go to the next smaller lines. Only gaskets over
 * `nestFrom` inches nest, inside and round (`nestSmall`: smaller ones may go
 * inside, never round), and a nested gasket is at least `nestStep` smaller in
 * OD.
 *
 * What is left of a line after the bigger bores are full is stacked on its own
 * (no taller than `maxPile`, evenly). Every stack not nested starts a group: a
 * cardboard square as wide as its OD, carrying it and everything nested in it,
 * layer by layer.
 */
export function nest(piles: Pile[], s: Settings): Group[] {
  // the lines, from their stacks: the pieces to place, and one stack as the pattern
  interface Kind {
    proto: Pile;
    left: number;
    kgEach: number;
    pitch: number;
    seq: number;
    size: string;
  }
  const byLine = new Map<string, Kind>();
  for (const p of piles) {
    const k = byLine.get(p.line);
    if (k) k.left += p.n;
    else byLine.set(p.line, { proto: p, left: p.n, kgEach: p.kg / Math.max(1, p.n), pitch: p.pitch ?? p.thk + s.sheet, seq: 0, size: `${p.od.toFixed(1)}x${p.bore.toFixed(1)}` });
  }
  const kinds = [...byLine.values()].sort((a, b) => b.proto.od - a.proto.od || a.proto.bore - b.proto.bore);
  const odStep = s.nestStep ?? 0;
  const make = (k: Kind, n: number): Pile => ({ ...k.proto, id: `${k.proto.line}.${++k.seq}`, n, h: +(n * k.pitch).toFixed(2), kg: n * k.kgEach, x: 0, y: 0, depth: 0 });
  const even = (total: number, count: number) => Array.from({ length: count }, (_, i) => Math.floor(total / count) + (i < total % count ? 1 : 0));
  const inside = new Map<Pile, { pile: Pile; x: number; y: number }[]>();

  /** Fills the bores of `hosts`, stacks of one gasket size, alike. */
  const fill = (hosts: Pile[]) => {
    const h0 = hosts[0];
    if (!s.nest || !hosts.length || !h0.stack || h0.rib || (s.nestMax > 0 && h0.od > s.nestMax) || !bigEnough(h0, s)) return;
    const B = h0.bore / 2;
    // places, in order, each a line and its stack in each host (null: none in that host)
    const places: (Pile | null)[][] = [];
    let r = 0;
    let g = 0;
    for (;;) {
      // the gasket size the bore does most for, all its lines together (the first one sizes the places; a later one
      // must go in a place that size). A place holds one line; a line too long for one place takes several.
      let best: { rk: number; gk: number; room: number; rows: { k: Kind; per: number[]; n: number }[]; vol: number } | null = null;
      const seen = new Set<string>();
      for (const k0 of kinds) {
        if (seen.has(k0.size)) continue;
        seen.add(k0.size);
        if (!k0.proto.stack || !mayNest(k0.proto, s) || k0.proto.od > h0.od - odStep + 1e-6) continue;
        if (r && k0.proto.od / 2 > r + 1e-6) continue;
        const lines = kinds.filter((k) => k.size === k0.size && k.left > 0 && k.proto.stack).sort((a, b) => b.left - a.left);
        if (!lines.length) continue;
        const rk = r || k0.proto.od / 2;
        const gk = Math.max(g, nestGap(k0.proto, s), s.pile);
        const room = boreRoom(B, rk, gk);
        let free = room - places.length;
        if (free <= 0) continue;
        const rows: { k: Kind; per: number[]; n: number }[] = [];
        let all = true;
        let vol = 0;
        for (const k of lines) {
          // one gasket inside each gasket of the stack round it, and (thicker gaskets) no taller than it; but the
          // only stack of its size takes a full stack in its bore, as tall as a stack may be: nothing of its size
          // will stand on it, and a short stack of big gaskets would leave its bore all but empty
          const full = Math.floor(s.maxPile / k.pitch + 1e-9);
          const per = hosts.map((h) => Math.max(Math.min(h.n, Math.floor(h.h / k.pitch + 1e-9)), hosts.length === 1 ? full : 0));
          const cap = per.reduce((a, x) => a + x, 0);
          let rest = k.left;
          while (cap >= 1 && rest > 0 && free > 0) {
            const n = Math.min(rest, cap);
            rows.push({ k, per, n });
            rest -= n;
            free--;
            vol += n * k.pitch * k.proto.od ** 2;
          }
          if (rest > 0) all = false;
        }
        if (!rows.length) continue;
        // a size that goes in whole frees its place on the floor: the widest such first; failing that, the most volume
        const score = (all ? k0.proto.od ** 2 * 1e9 : 0) + vol;
        if (!best || score > best.vol * 1.001) best = { rk, gk, room, rows, vol: score };
      }
      if (!best) break;
      r = best.rk;
      g = best.gk;
      for (const { k, per, n } of best.rows) {
        // the pieces shared out over the hosts, each in proportion to what it holds
        const cap = per.reduce((a, x) => a + x, 0);
        const got = per.map((c) => Math.floor((n / cap) * c + 1e-9));
        let rest = n - got.reduce((a, x) => a + x, 0);
        for (const i of per.map((_, i) => i).sort((a, b) => per[b] - per[a])) {
          if (rest <= 0) break;
          if (got[i] < per[i]) {
            got[i]++;
            rest--;
          }
        }
        const row = hosts.map((_, i) => (got[i] > 0 ? make(k, got[i]) : null));
        for (const p of row) if (p) k.left -= p.n;
        places.push(row);
        // each one's own bore first: deeper nesting before other sizes take this bore's free places
        fill(row.filter((p): p is Pile => !!p));
      }
      if (places.length >= best.room) break;
    }
    if (!places.length) return;
    const at = spread(places.length, B, r, g);
    hosts.forEach((h, i) => {
      const kids = places.map((row, j) => (row[i] ? { pile: row[i]!, ...at[j] } : null)).filter((x): x is { pile: Pile; x: number; y: number } => !!x);
      if (kids.length) inside.set(h, kids);
    });
  };

  const groups: Group[] = [];
  const done = new Set<string>();
  for (const k0 of kinds) {
    if (done.has(k0.size)) continue;
    done.add(k0.size);
    // every line of this size: their stacks are filled together
    const roots: Pile[] = [];
    for (const k of kinds.filter((x) => x.size === k0.size && x.left > 0)) {
      const per = k.proto.stack ? Math.max(1, Math.floor(s.maxPile / k.pitch + 1e-9)) : 1;
      for (const n of even(k.left, Math.ceil(k.left / per))) roots.push(make(k, n));
      k.left = 0;
    }
    fill(roots.filter((p) => p.stack));
    for (const root of roots) {
      // the group: the root and all it holds, placed from the root's centre down
      const all: Pile[] = [];
      let tall = false; // a stack nested taller than the one round it: nothing stands on this square
      const walk = (p: Pile, x: number, y: number, depth: number) => {
        p.x = x;
        p.y = y;
        p.depth = depth;
        all.push(p);
        for (const c of inside.get(p) ?? []) {
          if (c.pile.h > p.h + 1e-6 || c.pile.n > p.n) tall = true;
          walk(c.pile, x + c.x, y + c.y, depth + 1);
        }
      };
      walk(root, 0, 0, 0);
      const layers = layerHeights(all, s.sheet);
      groups.push({
        id: `g${groups.length + 1}`,
        side: root.od,
        h: +layers.reduce((a, b) => a + b, 0).toFixed(2),
        kg: all.reduce((a, p) => a + p.kg, 0),
        layers,
        piles: all,
        noTop: tall || all.some((p) => !p.stack),
      });
    }
  }
  return groups;
}
