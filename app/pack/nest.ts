import { canRotate, canStack, type Group, type Line, type Pile, type Settings } from '../model/types';

/**
 * Height one gasket of a line takes in a stack: the gasket (a spiral wound
 * one at least OD × `bow`, as it does not lie flat) and its share of the
 * cardboard — a `sheet` square to every `sheetEvery` gaskets, but a 3-ply
 * corrugated square (`card`) under every kammprofile and double jacketed one.
 */
export function pitchOf(g: Pick<Line, 'family' | 'od' | 'thk'>, s: Settings): number {
  const thk = g.thk > 0 ? g.thk : 3;
  const body = g.family === 'SPW' ? Math.max(thk, g.od * (s.bow ?? 0)) : thk;
  if (g.family === 'KAM' || g.family === 'DJ') return body + (s.card ?? s.sheet);
  return body + s.sheet / Math.max(1, Math.round(s.sheetEvery ?? 1));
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
      out.push({ id: `${g.id}.${k + 1}`, line: g.id, od: g.od, bore: g.bore, thk, pitch: layer, h: +(n * layer).toFixed(2), n, kg: n * g.kg, x: 0, y: 0, depth: 0, stack, rotate: canRotate(g), ...(g.rib ? { rib: true } : {}), size: g.size ?? 0 });
    }
  }
  return out;
}

/** The height of each layer of a group: the tallest pitch (gasket and cardboard) of the stacks that still have a piece on that layer. */
export function layerHeights(piles: Pile[], sheet: number): number[] {
  const count = Math.max(0, ...piles.map((p) => p.n));
  const out = new Array<number>(count);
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

/**
 * Nests stacks inside the bores of bigger ones: a stack inside a stack, one
 * gasket inside each gasket of the stack round it, on the same cardboard, so a
 * nested stack has as many gaskets as the stack round it at most, never more,
 * and stands no taller than it.
 *
 * Lines go largest first. Each stack, as it is made, fills its bore with the
 * largest line that fits: as many stacks of it as the bore takes, `pile` apart
 * and `ring` (a small gasket: `ringSmall`) clear of the bore, then spread out so
 * those gaps come out alike: one in the centre, two or three or more evenly
 * round it. Each nested stack fills its own bore in turn; free places left in a
 * bore go to the next smaller lines. Only gaskets over `nestFrom` inches nest,
 * inside and round (`nestSmall`: smaller ones may go inside, never round), and
 * a nested gasket is at least `nestStep` smaller in OD.
 *
 * What is left of a line after the bigger bores are full is stacked on its own
 * (no taller than `maxPile`, evenly) and fills its own bores the same way. Every
 * stack not nested starts a group: a cardboard square as wide as its OD,
 * carrying it and everything nested in it, layer by layer.
 */
export function nest(piles: Pile[], s: Settings): Group[] {
  // the lines, from their stacks: the pieces to place, and one stack as the pattern
  interface Kind {
    proto: Pile;
    left: number;
    kgEach: number;
    pitch: number;
    seq: number;
  }
  const byLine = new Map<string, Kind>();
  for (const p of piles) {
    const k = byLine.get(p.line);
    if (k) k.left += p.n;
    else byLine.set(p.line, { proto: p, left: p.n, kgEach: p.kg / Math.max(1, p.n), pitch: p.pitch ?? p.thk + s.sheet, seq: 0 });
  }
  const kinds = [...byLine.values()].sort((a, b) => b.proto.od - a.proto.od || a.proto.bore - b.proto.bore);
  const odStep = s.nestStep ?? 0;
  const make = (k: Kind, n: number): Pile => ({ ...k.proto, id: `${k.proto.line}.${++k.seq}`, n, h: +(n * k.pitch).toFixed(2), kg: n * k.kgEach, x: 0, y: 0, depth: 0 });
  const even = (total: number, count: number) => Array.from({ length: count }, (_, i) => Math.floor(total / count) + (i < total % count ? 1 : 0));
  const inside = new Map<Pile, { pile: Pile; x: number; y: number }[]>();

  const fill = (host: Pile) => {
    if (!s.nest || !host.stack || host.rib || (s.nestMax > 0 && host.od > s.nestMax) || !bigEnough(host, s)) return;
    const B = host.bore / 2;
    const kids: Pile[] = [];
    let r = 0;
    let g = 0;
    let room = 0;
    for (const k of kinds) {
      if (k.left <= 0 || !k.proto.stack || !mayNest(k.proto, s) || k.proto.od > host.od - odStep + 1e-6) continue;
      // places sized for the largest line in the bore; a smaller line takes the free ones
      const rk = r || k.proto.od / 2;
      const gk = Math.max(g, nestGap(k.proto, s), s.pile);
      const fits = boreRoom(B, rk, gk);
      if (fits <= kids.length) continue;
      // one gasket inside each gasket of the stack round it, and (thicker gaskets) no taller than it
      const per = Math.min(host.n, Math.floor(host.h / k.pitch + 1e-9));
      if (per < 1) continue;
      r = rk;
      g = gk;
      room = fits;
      const take = Math.min(room - kids.length, Math.ceil(k.left / per));
      const made = even(Math.min(k.left, take * per), take).map((n) => make(k, n));
      for (const p of made) k.left -= p.n;
      kids.push(...made);
      // each one's own bore first: deeper nesting before smaller lines take this bore's free places
      for (const p of made) fill(p);
      if (kids.length >= room) break;
    }
    if (!kids.length) return;
    const at = spread(kids.length, B, r, g);
    inside.set(host, kids.map((p, i) => ({ pile: p, ...at[i] })));
  };

  const groups: Group[] = [];
  for (const k of kinds) {
    if (k.left <= 0) continue;
    const per = k.proto.stack ? Math.max(1, Math.floor(s.maxPile / k.pitch + 1e-9)) : 1;
    for (const n of even(k.left, Math.ceil(k.left / per))) {
      const root = make(k, n);
      k.left -= n;
      fill(root);
      // the group: the root and all it holds, placed from the root's centre down
      const all: Pile[] = [];
      const walk = (p: Pile, x: number, y: number, depth: number) => {
        p.x = x;
        p.y = y;
        p.depth = depth;
        all.push(p);
        for (const c of inside.get(p) ?? []) walk(c.pile, x + c.x, y + c.y, depth + 1);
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
        noTop: all.some((p) => !p.stack),
      });
    }
  }
  return groups;
}
