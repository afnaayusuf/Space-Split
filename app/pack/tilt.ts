import type { Crate, Settings } from '../model/types';

/**
 * The tilt test: a crate tilted by an angle θ toward a direction, as the works pack it — each stack's gaskets in wraps
 * of film (at most `wrapMax` of one line to a wrap), cardboard between wraps, buffers between stacks and against the
 * walls. Quasi-static: tilting by θ is a push of g·tan θ along the floor against g on it, so a part slides or tips at the
 * same θ as under a steady push of that many g (braking, cornering, a ship's roll).
 *
 * What holds a stack: a buffer between it and what stands beside it, as high as that is and `stackEven` (25 mm) over
 * it — the drift a packer evens with cardboard — (a neighbour stack's top; the crate wall, its full height); a nested
 * stack, the bore of the stack round it, as high as that one stands. What is above that is free. A free part — the wraps over one interface between wraps (cardboard) — goes:
 *   by sliding, when tan θ > μ (film on cardboard), off its stack onto the next;
 *   by tipping over the downhill edge of the ring it stands on, when tan θ > a / h_c — a the radius of that ring
 *   (the smaller of the two), h_c the height of the part's centre of gravity over the interface — unless the lid (or the
 *   deck above) is too close for it to turn over: its far top corner, turning about that edge, rises by
 *   √((a + R)² + h²) − h for a part h high and R wide, and wedges under the lid if the room over it is less.
 * The crate itself goes over its downhill bottom edge when tan θ > e / z_g: e from its centre of gravity to that edge,
 * along the floor, z_g its height.
 */

/** One wrap: up to `wrapMax` gaskets of one line in one stack, a body of its own. */
export interface Wrap {
  /** Its line's stack in its group (index into the group's piles), and its gaskets there (k0 to k1, not k1). */
  pile: number;
  k0: number;
  k1: number;
  /** Bottom and top, mm, from the crate's inside floor. */
  z0: number;
  z1: number;
  od: number;
  bore: number;
  kg: number;
}

/** One stack (a tube of the tube engine): its wraps bottom up, where it stands, what is round it. */
export interface TStack {
  /** The crate's group (square) it stands in, and its place in it (from the square's middle, mm). */
  g: number;
  lx: number;
  ly: number;
  depth: number;
  /** Its middle, mm from the crate's inside corner, along L (x) and W (y). */
  x: number;
  y: number;
  floor: number;
  top: number;
  /** Its widest radius. */
  r: number;
  /** The lid, or the deck over it. */
  ceiling: number;
  /** The stack whose bore it stands in (index), or null. */
  host: number | null;
  wraps: Wrap[];
}

export interface StackRisk {
  /** The tilt (degrees) at which it goes, this way; 90: it does not. */
  angle: number;
  mode: 'tip' | 'slide' | 'none';
  /** The first wrap of the part that goes (its index in the stack's wraps). */
  from: number;
  /** How high it is held (mm from the floor): what stands beside it this way, or the bore round it. */
  held: number;
  /** The interface the part goes from (mm from the floor), and the radius of the ring it stands on there. */
  z: number;
  a: number;
  /** Too close under the lid (or a deck) to turn over: it can only slide. */
  wedged: boolean;
  /** The tilt at which it would go with nothing beside it (degrees): how hard it leans on what holds it. */
  alone: number;
}

export interface TiltResult {
  /** The direction (radians in the floor: 0 along L, π/2 along W). */
  dir: number;
  stacks: StackRisk[];
  /** The tilt at which the crate itself goes over (degrees). */
  crate: number;
  /** The least of all: which stack (index), or the crate (-1). */
  worst: { angle: number; stack: number };
}

const deg = (r: number) => (r * 180) / Math.PI;
const NEVER = 90;

/** The stacks of a crate, each in its wraps. */
export function stacksOf(c: Crate, s: Settings): TStack[] {
  const most = Math.max(1, Math.round(s.wrapMax ?? 10));
  const out: TStack[] = [];
  c.groups.forEach((pg, g) => {
    const grp = pg.group;
    const cx = pg.x + grp.side / 2;
    const cy = pg.y + grp.side / 2;
    const byPlace = new Map<string, number[]>();
    grp.piles.forEach((q, i) => {
      const key = `${q.depth}/${q.x.toFixed(2)}/${q.y.toFixed(2)}`;
      byPlace.set(key, [...(byPlace.get(key) ?? []), i]);
    });
    const first = out.length;
    for (const idx of byPlace.values()) {
      idx.sort((a, b) => (grp.piles[a].k0 ?? grp.piles[a].base ?? 0) - (grp.piles[b].k0 ?? grp.piles[b].base ?? 0));
      const q0 = grp.piles[idx[0]];
      const wraps: Wrap[] = [];
      for (const i of idx) {
        const q = grp.piles[i];
        if (!(q.n > 0)) continue;
        const base = pg.z + (q.base ?? 0);
        const each = (q.kg > 0 ? q.kg : ((q.od ** 2 - q.bore ** 2) * Math.max(q.thk, 0.1)) / 1e6) / q.n;
        // (a line's gaskets in as few wraps as hold them, shared out evenly: 23 go 8, 8 and 7)
        const w = Math.ceil(q.n / most);
        let k = 0;
        for (let m = 0; m < w; m++) {
          const n = Math.floor(q.n / w) + (m < q.n % w ? 1 : 0);
          wraps.push({ pile: i, k0: k, k1: k + n, z0: base + (q.h * k) / q.n, z1: base + (q.h * (k + n)) / q.n, od: q.od, bore: q.bore, kg: n * each });
          k += n;
        }
      }
      if (!wraps.length) continue;
      const top = Math.max(...wraps.map((w) => w.z1));
      out.push({ g, lx: q0.x, ly: q0.y, depth: q0.depth, x: cx + q0.x, y: cy + q0.y, floor: pg.z, top, r: Math.max(...wraps.map((w) => w.od)) / 2, ceiling: c.inner.H, host: null, wraps });
    }
    // (a nested stack's host: the one a level out whose bore takes it)
    for (let i = first; i < out.length; i++) {
      const t = out[i];
      if (t.depth === 0) continue;
      let best: number | null = null;
      for (let j = first; j < out.length; j++) {
        const h = out[j];
        if (h.depth !== t.depth - 1) continue;
        const bore = Math.min(...h.wraps.map((w) => w.bore)) / 2;
        if (Math.hypot(h.x - t.x, h.y - t.y) + t.r <= bore + 0.5) best = j;
      }
      t.host = best;
    }
  });
  // (the lid, or the deck over a stack)
  const decks = (c.decks ?? []).map((d) => d.z).sort((a, b) => a - b);
  for (const t of out) t.ceiling = decks.find((z) => z >= t.top - 1) ?? c.inner.H;
  return out;
}

/** How high what stands beside stack i holds it, this way (mm from the floor; Infinity: a wall). */
function heldBy(c: Crate, all: TStack[], i: number, ux: number, uy: number, drift: number): number {
  const t = all[i];
  if (t.host !== null) return all[t.host].top + drift;
  // rays from across its width, this way: the first thing each meets
  const px = -uy;
  const py = ux;
  let held = -Infinity;
  for (const o of [-0.6 * t.r, 0, 0.6 * t.r]) {
    const ox = t.x + px * o;
    const oy = t.y + py * o;
    // (the wall)
    const tx = ux > 1e-9 ? (c.inner.L - ox) / ux : ux < -1e-9 ? -ox / ux : Infinity;
    const ty = uy > 1e-9 ? (c.inner.W - oy) / uy : uy < -1e-9 ? -oy / uy : Infinity;
    let near = Math.min(tx, ty);
    let h = Infinity;
    c.groups.forEach((pg, g) => {
      if (g === t.g || Math.abs(pg.z - t.floor) > 1) return;
      const s = pg.group.side;
      // (slabs: where the ray is inside the square's x and y bounds)
      const [ax0, ax1] = Math.abs(ux) < 1e-9 ? (ox >= pg.x && ox <= pg.x + s ? [-Infinity, Infinity] : [Infinity, -Infinity]) : [(pg.x - ox) / ux, (pg.x + s - ox) / ux].sort((a, b) => a - b);
      const [ay0, ay1] = Math.abs(uy) < 1e-9 ? (oy >= pg.y && oy <= pg.y + s ? [-Infinity, Infinity] : [Infinity, -Infinity]) : [(pg.y - oy) / uy, (pg.y + s - oy) / uy].sort((a, b) => a - b);
      const enter = Math.max(ax0, ay0);
      const exit = Math.min(ax1, ay1);
      if (enter > exit || exit < 0) return;
      if (Math.max(0, enter) < near) {
        near = Math.max(0, enter);
        h = pg.z + pg.group.h + drift;
      }
    });
    held = Math.max(held, h);
  }
  return held;
}

/** Stack i tilted toward (ux, uy): the least tilt at which a part of it goes, and how. */
function riskOf(c: Crate, all: TStack[], i: number, ux: number, uy: number, mu: number, drift: number): StackRisk {
  const t = all[i];
  const held = heldBy(c, all, i, ux, uy, drift);
  const best = goes(t, held, mu);
  return { ...best, held, alone: goes(t, -Infinity, mu).angle };
}

/** A stack held `held` mm high: the least tilt at which a part of it goes, and how. */
function goes(t: TStack, held: number, mu: number): Omit<StackRisk, 'held' | 'alone'> {
  let best: Omit<StackRisk, 'held' | 'alone'> = { angle: NEVER, mode: 'none', from: t.wraps.length, z: t.top, a: t.r, wedged: false };
  const slide = deg(Math.atan(mu));
  for (let j = 0; j < t.wraps.length; j++) {
    const z = t.wraps[j].z0;
    // (only a part wholly over what holds it is free: a wrap the buffer reaches is held; with nothing beside it, the
    // whole stack may go, off the cardboard on its floor too)
    if (z < held - 1) continue;
    const part = t.wraps.slice(j);
    const a = (j === 0 ? t.wraps[0].od : Math.min(t.wraps[j].od, t.wraps[j - 1].od)) / 2;
    const kg = part.reduce((x, w) => x + w.kg, 0);
    const hc = part.reduce((x, w) => x + w.kg * ((w.z0 + w.z1) / 2 - z), 0) / Math.max(kg, 1e-9);
    const h = t.top - z;
    const R = Math.max(...part.map((w) => w.od)) / 2;
    const wedged = t.ceiling - t.top < Math.hypot(a + R, h) - h;
    const tip = wedged ? NEVER : deg(Math.atan(a / Math.max(hc, 1e-6)));
    const angle = Math.min(tip, slide);
    if (angle < best.angle - 1e-9) best = { angle, mode: tip <= slide ? 'tip' : 'slide', from: j, z, a, wedged };
  }
  return best;
}

/** The crate tilted toward `dir` (radians: 0 along its length, π/2 along its width): each stack, and the crate itself. */
export function tiltAt(c: Crate, s: Settings, dir: number, all = stacksOf(c, s)): TiltResult {
  const ux = Math.cos(dir);
  const uy = Math.sin(dir);
  const mu = Math.max(0, s.tiltMu ?? 0.4);
  const drift = Math.max(0, s.stackEven ?? 25);
  const stacks = all.map((_, i) => riskOf(c, all, i, ux, uy, mu, drift));
  // the crate over its downhill bottom edge (or corner)
  const e = (c.outer.L / 2) * Math.abs(ux) + (c.outer.W / 2) * Math.abs(uy) - (c.cog.x * ux + c.cog.y * uy);
  const crate = deg(Math.atan(Math.max(0, e) / Math.max(c.cog.z, 1e-6)));
  let worst = { angle: crate, stack: -1 };
  stacks.forEach((r, i) => {
    if (r.angle < worst.angle - 1e-9) worst = { angle: r.angle, stack: i };
  });
  return { dir, stacks, crate, worst };
}

/** The crate's weakest way and the tilt it takes that way, over `ways` directions round it. */
export function safeTilt(c: Crate, s: Settings, ways = 8): TiltResult {
  const all = stacksOf(c, s);
  let worst: TiltResult | null = null;
  for (let k = 0; k < ways; k++) {
    const r = tiltAt(c, s, (2 * Math.PI * k) / ways, all);
    if (!worst || r.worst.angle < worst.worst.angle - 1e-9) worst = r;
  }
  return worst!;
}
