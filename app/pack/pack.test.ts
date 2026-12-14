import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULTS, VEHICLES } from '../model/presets';
import type { Crate, Line, Pile, Plan, Settings } from '../model/types';
import { readPrn } from '../parse/readPrn';
import { readSheets } from '../parse/sheet';
import history from './history.json';
import { orderLines, type Order } from './history';
import { loadCrates } from './load';
import { bigEnough, mayNest, nestGap, topLayer } from './nest';
import { inPlay, makePlan } from './plan';

const E = 0.5; // mm of rounding allowed

/** 3.1's made-to-measure settings, before the defaults were tuned to the works' packing history: the mechanics tests use them. */
const CLASSIC: Settings = {
  ...DEFAULTS,
  ...{ ring: 10, pile: 20, wall: 30, top: 40, sheet: 3, sheetEvery: 1, bow: 0, maxPile: 300, nestMax: 0 },
  ...{ crateMaxSide: 2300, crateMaxH: 1000, crateMaxKg: 2000, board: 22, skid: 100, lightKg: 0, skidKg: 0 },
  ...{ square: false, stackSame: false, fill: 0, aspect: 0, onTop: 0, inch: false, card: 3, wallPct: 0, evenSplit: false, useSizes: false },
  ...{ nestFrom: 0, maxDensity: 0, cogShift: true, stackShare: 0, mixSizes: true, mixFrom: 0 },
  // (with its cardboard: a sheet under every gasket)
  cardboard: true,
  // (the mechanics tests load onto the whole catalogue of vehicles, as before one container became the cargo floor)
  ...{ vehicles: VEHICLES, vehicleId: 'auto' },
};

function line(id: string, od: number, bore: number, thk: number, qty: number, kg = 1): Line {
  return { id, sl: id, code: id, description: id, family: 'SC', od, bore, thk, qty, kg, material: '', sizeFrom: 'prn', weightFrom: 'prn' };
}

/** Every rule the plan must keep. */
function check(plan: Plan, lines: Line[], given: Settings) {
  const s = inPlay(given);
  const step = s.inch ? 25.4 : 10; // sizes are rounded up to 10 mm, or to whole inches outside
  // every piece is in a stack, no stack over the limit, every group's layers cover its stacks
  const pcs = new Map<string, number>();
  for (const p of plan.piles) pcs.set(p.line, (pcs.get(p.line) ?? 0) + p.n);
  for (const g of lines) if (g.od > 0 && g.qty > 0) expect(pcs.get(g.id), g.id).toBe(g.qty);
  // no stack over the limit: the tallest-stack setting, or in a crate packed by hand (standard or made round a nested
  // column), the room under its lid
  const byHand = !!s.useSizes && s.byHand !== false;
  for (const c of plan.crates) for (const pg of c.groups) for (const p of pg.group.piles) expect(p.h, p.id).toBeLessThanOrEqual((byHand ? Math.max(s.maxPile, c.inner.H - (s.sizeTop ?? s.top)) : s.maxPile) + E);
  for (const g of plan.groups) {
    if (!g.tubes) expect(g.layers.length).toBe(Math.max(...g.piles.map(topLayer)));
    for (const p of g.piles) expect(g.h).toBeGreaterThanOrEqual((g.tubes ? (p.base ?? 0) : 0) + p.h - E);
  }
  // the tube engine, free sizes: a crate of several stacks as a packer builds it — stacks of like size side by side,
  // level, and the crate no longer than `crateFlat` times its height
  if (s.tubes !== false && s.useSizes && s.crateSizes?.length && s.byHand !== false && s.freeSizes !== false)
    for (const c of plan.crates) {
      // (the stacks on the crate's floor, each as high as the columns standing on it: there is no other floor)
      const tubesHere = c.groups.filter((x) => x.group.tubes);
      const floorGs = tubesHere.filter((g) => g.z <= E);
      const inside = (f: (typeof c.groups)[number], g: (typeof c.groups)[number]) => g.x >= f.x - E && g.y >= f.y - E && g.x + g.group.side <= f.x + f.group.side + E && g.y + g.group.side <= f.y + f.group.side + E;
      for (const layer of [floorGs]) {
        if (layer.length < 2) continue;
        // (a leftover — a stack no higher than `stackEven`, a gasket or a few — stands beside any: asked of the rest)
        const tops = layer.map((f) => Math.max(...tubesHere.filter((g) => inside(f, g)).map((g) => g.z + g.group.h)));
        const rest = layer.filter((_, i) => tops[i] > (s.stackEven ?? 25) + E);
        if (rest.length < 2) continue;
        const hs = tops.filter((h) => h > (s.stackEven ?? 25) + E);
        const ods = rest.map((g) => Math.max(...g.group.piles.filter((p) => p.depth === 0).map((p) => p.od)));
        // (the lowest at least `stackLevel` of the tallest, or within `stackEven` mm of it)
        expect(Math.min(...hs), `${c.id}: its stacks level`).toBeGreaterThanOrEqual(Math.min((s.stackLevel ?? 0) * Math.max(...hs), Math.max(...hs) - (s.stackEven ?? 25)) - E);
        // (with the packers' groups, big or medium-and-small, in place of a band of widths: not checked here)
        if (s.sizeGroups === false) expect(Math.min(...ods), `${c.id}: stacks of like size`).toBeGreaterThanOrEqual((s.sizeBand ?? 0) * Math.max(...ods) - E);
      }
      // (one floor of several stacks: not flat)
      // (where a crate that wide can be made high enough: the list's highest lid)
      const highest = Math.max(...s.crateSizes!.map((b) => b.H)) * 25.4;
      const side = Math.max(c.outer.L, c.outer.W);
      if (s.crateFlat && c.groups.length > 1 && side <= s.crateFlat * highest + 1e-6) expect(side, `${c.id}: not flat`).toBeLessThanOrEqual(s.crateFlat * c.outer.H + 1e-6);
    }
  // the tube engine: every stack on the cardboard planes of its column — a sheet under every `every` gaskets of each
  // stack, all its stacks' planes on the same sheets, no gasket in a sheet; a stack starts on the floor's sheet or on
  // the line under it in the same place (its own size, or at most `stackPct` smaller in OD on a bigger one); a nested
  // stack has no more gaskets than the one round it
  for (const g of plan.groups.filter((x) => x.tubes)) {
    const card = g.card!;
    expect(card, `${g.id} has its sheets`).toBeTruthy();
    expect(card.at[0]).toBeCloseTo(0, 6);
    for (let i = 1; i < card.at.length; i++) expect(card.at[i]).toBeGreaterThan(card.at[i - 1] + card.thk - E);
    const tubes = new Map<string, Pile[]>();
    for (const p of g.piles) {
      const key = `${p.depth}/${p.x.toFixed(3)}/${p.y.toFixed(3)}`;
      tubes.set(key, [...(tubes.get(key) ?? []), p]);
    }
    const counts = new Map<string, number>();
    for (const [key, list] of tubes) {
      list.sort((a, b) => (a.k0 ?? 0) - (b.k0 ?? 0));
      let j = 0;
      let on = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        expect(p.k0, `${p.id} follows the line under it`).toBe(j);
        // each gasket inside its plane: on the sheet (after the stack's gaskets already on it), under the next
        for (let q = 0; q < p.n; q++, j++) {
          const from = card.from ?? card.at.map((_, k) => k * card.every);
          let plane = 0;
          while (plane + 1 < from.length && from[plane + 1] <= j) plane++;
          if (from[plane] === j) on = 0;
          const z0 = card.at[plane] + card.thk + on;
          on += p.body!;
          if (q === 0) expect(p.base!, `${p.id} starts where its plane puts it`).toBeCloseTo(z0, 6);
          const roof = plane + 1 < card.at.length ? card.at[plane + 1] : g.h;
          expect(z0 + p.body!, `${p.id} gasket ${q + 1} under the next sheet`).toBeLessThanOrEqual(roof + E);
        }
        if (i > 0) {
          const u = list[i - 1];
          const same = Math.abs(u.od - p.od) <= 0.5 && Math.abs(u.bore - p.bore) <= 0.5;
          expect(same || (p.stack && u.stack && p.od <= u.od + E && u.od - p.od <= ((s.stackPct ?? 0) / 100) * u.od + E), `${p.id} on ${u.id}: its own size, or at most ${s.stackPct ?? 0} % smaller`).toBe(true);
          // ring on ring: its outer radius `ringBear` (8 mm) past the bore radius of the ring under it; its ring at least
          // `ringWidth` as wide; nothing on a ring joint; kits and unknown kinds only with their own size
          if (!same) {
            const odd = (f?: string) => f === 'ISK' || f === 'PLUG' || f === 'OTHER';
            const [Rp, Ru, ru] = [p.od / 2, u.od / 2, u.bore / 2];
            expect(Rp - ru, `${p.id} on ${u.id}: its outer radius ${s.ringBear ?? 40} mm past the bore under it`).toBeGreaterThanOrEqual((s.ringBear ?? 40) - E);
            expect((p.od - p.bore) / 2, `${p.id} on ${u.id}: a ring about as wide as the one under it, or wider`).toBeGreaterThanOrEqual((s.ringWidth ?? 0) * (Ru - ru) - E);
            expect(u.family !== 'RTJ' && !odd(p.family) && !odd(u.family), `${p.id} on ${u.id}: no other size on a ring joint, kits only with their own`).toBe(true);
          }
        }
      }
      counts.set(key, j);
      // at most `stackSizes` sizes one on another in a stack
      const sizes = new Set(list.map((p) => `${p.od.toFixed(1)}x${p.bore.toFixed(1)}`)).size;
      expect(sizes, `${list[0].id}: no more than ${s.stackSizes ?? 3} sizes in a stack`).toBeLessThanOrEqual(s.stackSizes ?? 3);
    }
    // nested: in the bore of a stack, as high as it may stand there
    for (const [, list] of tubes) {
      const p = list[0];
      if (p.depth === 0) continue;
      const host = [...tubes.entries()].find(([, o]) => o[0].depth === p.depth - 1 && Math.hypot(o[0].x - p.x, o[0].y - p.y) + p.od / 2 <= o[0].bore / 2 + E);
      expect(host, `${p.id} stands in a bore`).toBeTruthy();
      // a nested stack of one size; in a D-stack (or a stack of one size) no higher than the top of its bottom size, or
      // through every size's bore (clear of each: the nesting check below) to within `stackEven` of its whole top
      const one = (ps: Pile[]) => new Set(ps.map((q) => `${q.od.toFixed(1)}x${q.bore.toFixed(1)}`)).size === 1;
      expect(one(list), `${p.id}: a nested stack of one size`).toBe(true);
      if (!s.nestAbove && g.tubes) {
        const hs = host![1];
        const topOf = (ps: Pile[]) => Math.max(...ps.map((q) => (q.base ?? 0) + q.h));
        const lowOf = (ps: Pile[]) => Math.min(...ps.map((q) => q.base ?? 0));
        // (the host's sections: as far as a stack may rise in it, to its first ribbed gasket)
        const upTo = hs.findIndex((q) => q.rib);
        const reach = upTo < 0 ? hs : hs.slice(0, upTo);
        const bottomSize = (q: Pile) => Math.abs(q.od - hs[0].od) <= 0.5 && Math.abs(q.bore - hs[0].bore) <= 0.5;
        const bottom = topOf(reach.filter(bottomSize).length ? reach.filter(bottomSize) : [hs[0]]);
        const whole = reach.length ? topOf(reach) : 0;
        const H = topOf(list) - lowOf(hs);
        const ok = H <= bottom - lowOf(hs) + E || (H >= whole - lowOf(hs) - (s.stackEven ?? 25) - E && H <= whole - lowOf(hs) + E);
        expect(ok, `${p.id}: ${Math.round(H)} mm high in a stack of ${Math.round(bottom - lowOf(hs))} then ${Math.round(whole - lowOf(hs))} mm: up to the first, or near the whole`).toBe(true);
      }
    }
  }

  // nesting: inside a bore with `ring` clearance (a small gasket: `ringSmall`), `pile` clearance between neighbours, all inside the square
  for (const g of plan.groups) {
    for (const p of g.piles) expect(Math.hypot(p.x, p.y) + p.od / 2).toBeLessThanOrEqual(g.side / 2 + E);
    for (let i = 0; i < g.piles.length; i++)
      for (let j = i + 1; j < g.piles.length; j++) {
        const a = g.piles[i];
        const b = g.piles[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const inA = d + b.od / 2 <= a.bore / 2 - nestGap(b, s) + E;
        const inB = d + a.od / 2 <= b.bore / 2 - nestGap(a, s) + E;
        // (how high each is: by layers, or in the tube engine in mm from its base)
        const ra = g.tubes ? [a.base ?? 0, (a.base ?? 0) + a.h] : [a.from ?? 0, topLayer(a)];
        const rb = g.tubes ? [b.base ?? 0, (b.base ?? 0) + b.h] : [b.from ?? 0, topLayer(b)];
        // nothing in a ribbed gasket's bore but below it: its ribs over nothing (a smaller size stacked on it, in its own
        // stack on the sheet over it, stands on it, not in its bore)
        const oneStack = !!g.tubes && d < E && a.depth === b.depth;
        // (the tube engine: wholly above the ribbed gasket, a cardboard sheet between, it is on the ribs, not in the bore)
        const over = (lo: number[], hi: number[]) => !!g.tubes && hi[0] >= lo[1] - E && g.card!.at.some((z) => z >= lo[1] - E && z + g.card!.thk <= hi[0] + E);
        // (the tube engine with cardboard: under the sheet beneath the ribbed gasket; without, up to the ribbed gasket)
        const under = g.tubes && (g.card?.thk ?? 0) > 0 ? 1 : 0;
        if (inA && a.rib && !oneStack && !over(ra, rb)) expect(rb[1], `${b.id} under the ribs of ${a.id}`).toBeLessThanOrEqual(ra[0] - under + E);
        if (inB && b.rib && !oneStack && !over(rb, ra)) expect(ra[1], `${a.id} under the ribs of ${b.id}`).toBeLessThanOrEqual(rb[0] - under + E);
        // one line on another (layers apart, rings over rings): in one place — of one size, or in the tube engine a size
        // at most `stackPct` smaller on a bigger one (above, checked line by line)
        if (!inA && !inB && (ra[1] <= rb[0] + E || rb[1] <= ra[0] + E) && d < (a.od + b.od) / 2 - E) {
          const oneSize = Math.abs(a.od - b.od) <= 0.5 && Math.abs(a.bore - b.bore) <= 0.5;
          // (the tube engine: or a cardboard sheet between them, the lower on a plane under the upper's)
          const [lo, hi] = ra[1] <= rb[0] + E ? [ra, rb] : [rb, ra];
          const sheetBetween = !!g.tubes && g.card!.at.some((z) => z >= lo[1] - E && z + g.card!.thk <= hi[0] + E);
          // (the tube engine, a D-stack: the lower nested in the bore of a size under the upper, in the upper's own stack)
          const [L, U] = ra[1] <= rb[0] + E ? [a, b] : [b, a];
          const inItsStack =
            !!g.tubes &&
            L.depth === U.depth + 1 &&
            g.piles.some((q) => q.depth === U.depth && Math.hypot(q.x - U.x, q.y - U.y) < E && (q.base ?? 0) <= (L.base ?? 0) + E && Math.hypot(q.x - L.x, q.y - L.y) + L.od / 2 <= q.bore / 2 - nestGap(L, s) + E);
          expect((d < E && a.depth === b.depth && (oneSize || !!g.tubes)) || sheetBetween || inItsStack, `${a.id} / ${b.id}: one on the other`).toBe(true);
          continue;
        }
        // two nested side by side (in one bore): the nesting clearance between them too
        const between = a.depth > 0 && b.depth > 0 ? Math.max(nestGap(a, s), nestGap(b, s), s.pile) : s.pile;
        const apart = d >= a.od / 2 + b.od / 2 + between - E;
        expect(inA || inB || apart, `${a.id} / ${b.id}`).toBe(true);
      }
  }

  // crates: squares inside the walls and under the lid, apart from each other, smaller on bigger, sized to the deck
  for (const c of plan.crates) {
    const t = c.inner;
    // a standard box is packed with its own clearances; a crate made to measure (or a custom one) with the crate's
    const std = c.standard === true;
    // with lower lids, a standard box's floor at a lower height: built as the box is
    const lowLid = !std && !!s.lowLids && c.name.startsWith('Custom') && Math.abs(c.outer.L - t.L - 2 * (s.sizeWall ?? 12)) < E && s.crateSizes!.some((b) => Math.abs(b.L * 25.4 - c.outer.L) < E && Math.abs(b.W * 25.4 - c.outer.W) < E);
    const box = std || lowLid;
    const wall = box ? (s.sizeGap ?? s.wall) : s.wall;
    const pile = box ? (s.sizeGap ?? s.pile) : s.pile;
    const top = box ? (s.sizeTop ?? s.top) : s.top;
    if (!box) expect(c.outer.L).toBeCloseTo(t.L + 2 * (c.board ?? s.board), 3);
    if (std && c.listed !== false) expect(s.crateSizes!.some((b) => Math.abs(b.L * 25.4 - c.outer.L) < E && Math.abs(b.W * 25.4 - c.outer.W) < E && Math.abs(b.H * 25.4 - c.outer.H) < E), `crate ${c.no} is a standard size`).toBe(true);
    // a free size: whole inches, within the list's least and greatest side and height, its short side across the deck
    if (std && c.listed === false) {
      const sides = s.crateSizes!.flatMap((b) => [b.L, b.W]);
      const hs = s.crateSizes!.map((b) => b.H);
      for (const v of [c.outer.L, c.outer.W, c.outer.H]) expect(Math.abs(v / 25.4 - Math.round(v / 25.4)), `crate ${c.no}: whole inches`).toBeLessThan(1e-6);
      for (const v of [c.outer.L, c.outer.W]) expect(v / 25.4).toBeGreaterThanOrEqual(Math.min(...sides) - 1e-6), expect(v / 25.4).toBeLessThanOrEqual(Math.max(...sides) + 1e-6);
      expect(c.outer.H / 25.4).toBeGreaterThanOrEqual(Math.ceil(Math.min(...hs)) - 1e-6);
      expect(c.outer.H / 25.4).toBeLessThanOrEqual(Math.max(...hs) + 1e-6);
    }
    for (const pg of c.groups) {
      expect(pg.x).toBeGreaterThanOrEqual(wall - E);
      expect(pg.y).toBeGreaterThanOrEqual(wall - E);
      expect(pg.x + pg.group.side).toBeLessThanOrEqual(t.L - wall + E);
      expect(pg.y + pg.group.side).toBeLessThanOrEqual(t.W - wall + E);
      expect(pg.z + pg.group.h).toBeLessThanOrEqual(t.H - top + E);
    }
    for (let i = 0; i < c.groups.length; i++)
      for (let j = i + 1; j < c.groups.length; j++) {
        const a = c.groups[i];
        const b = c.groups[j];
        const overlapZ = a.z < b.z + b.group.h - E && b.z < a.z + a.group.h - E;
        if (!overlapZ) continue;
        const apart =
          a.x + a.group.side + pile <= b.x + E ||
          b.x + b.group.side + pile <= a.x + E ||
          a.y + a.group.side + pile <= b.y + E ||
          b.y + b.group.side + pile <= a.y + E;
        expect(apart, `crate ${c.no}`).toBe(true);
      }
    for (const pg of c.groups.filter((q) => q.z > E)) {
      const under = c.groups.find(
        (q) => Math.abs(q.z + q.group.h - pg.z) < E && q.x <= pg.x + E && q.y <= pg.y + E && q.x + q.group.side >= pg.x + pg.group.side - E && q.y + q.group.side >= pg.y + pg.group.side - E,
      );
      expect(under, `crate ${c.no}: square ${pg.group.id} stands on a bigger square`).toBeTruthy();
      expect(under!.group.noTop, `crate ${c.no}: something on a non-stackable gasket`).toBe(false);
    }
    // the crate's centre of gravity lies inside it
    expect(Math.abs(c.cog.x)).toBeLessThanOrEqual(c.outer.L / 2);
    expect(Math.abs(c.cog.y)).toBeLessThanOrEqual(c.outer.W / 2);
    expect(c.cog.z).toBeGreaterThan(0);
    expect(c.cog.z).toBeLessThan(c.outer.H);
    if (c.groups.length > 1) expect(c.net).toBeLessThanOrEqual(s.crateMaxKg + E);
    if (std) continue; // a standard size is what it is: the rest is how a crate made to measure is sized
    // (packed by hand, a crate made to measure is made round a gasket no listed box takes, as high as what it holds)
    if (c.groups.length > 1 && !byHand) expect(t.H).toBeLessThanOrEqual(s.crateMaxH + step + E);
    expect(t.L).toBeLessThanOrEqual(Math.max(s.crateMaxSide, c.cell + 2 * s.wall) + step + E);
    // made to measure: no more than one cell of slack round the squares
    const xs = c.groups.filter((q) => q.z <= E);
    expect(Math.max(...xs.map((q) => q.x + q.group.side)) + s.wall).toBeGreaterThan(t.L - c.cell - step - E);
  }

  // every crate is loaded exactly once or listed as left behind: none lost, none twice
  const times = new Map<string, number>();
  for (const l of plan.loads) for (const p of l.placed) times.set(p.crate, (times.get(p.crate) ?? 0) + 1);
  const left = new Set(plan.stranded.map((x) => x.crate));
  for (const c of plan.crates) expect((times.get(c.id) ?? 0) + (left.has(c.id) ? 1 : 0), `crate ${c.id}`).toBe(1);

  // vehicles: inside the load space, no two crates in the same space, only the two stacking rules
  const byId = new Map(plan.crates.map((c) => [c.id, c]));
  for (const l of plan.loads) {
    const v = l.vehicle;
    expect(l.kg).toBeLessThanOrEqual(v.payload + E);
    for (const p of l.placed) {
      expect(p.x).toBeGreaterThanOrEqual(s.deckWall - E);
      expect(p.y).toBeGreaterThanOrEqual(s.deckWall - E);
      expect(p.x + p.L).toBeLessThanOrEqual(v.L - s.deckWall + E);
      expect(p.y + p.W).toBeLessThanOrEqual(v.W - s.deckWall + E);
      expect(p.z + p.H).toBeLessThanOrEqual(v.H - s.deckTop + E);
    }
    for (let i = 0; i < l.placed.length; i++)
      for (let j = i + 1; j < l.placed.length; j++) {
        const a = l.placed[i];
        const b = l.placed[j];
        const overlap = a.x < b.x + b.L - E && b.x < a.x + a.L - E && a.y < b.y + b.W - E && b.y < a.y + a.W - E && a.z < b.z + b.H - E && b.z < a.z + a.H - E;
        expect(overlap, `load ${l.no}: ${a.crate} / ${b.crate}`).toBe(false);
      }
    for (const p of l.placed) if (!byId.get(p.crate)!.rotate) expect(p.turned, `crate ${p.crate} may not turn`).toBe(false);
    for (const p of l.placed.filter((q) => q.z > E)) {
      const under = l.placed.filter((q) => Math.abs(q.z + q.H - p.z) < E && q.x < p.x + p.L - E && p.x < q.x + q.L - E && q.y < p.y + p.W - E && p.y < q.y + q.W - E);
      for (const u of under) expect(byId.get(u.crate)!.stack, `load ${l.no}: crate on a non-stackable crate`).toBe(true);
      // the works' stacking: no stack of crates over `crateStackH` from the deck, and with `crateStackSame` a crate only
      // on one of its own footprint
      expect(p.z + p.H, `load ${l.no}: a stack of crates over ${s.crateStackH} mm`).toBeLessThanOrEqual((s.crateStackH ?? Infinity) + E);
      if (s.crateStackSame) for (const u of under) expect(Math.abs(u.L - p.L) < 1 && Math.abs(u.W - p.W) < 1, `load ${l.no}: crate ${p.crate} on one of another size`).toBe(true);
      const top = byId.get(p.crate)!;
      if (p.on === 'same') {
        expect(under).toHaveLength(1);
        const u = under[0];
        expect(Math.abs(u.x - p.x) + Math.abs(u.y - p.y) + Math.abs(u.L - p.L) + Math.abs(u.W - p.W)).toBeLessThan(E);
        expect(byId.get(u.crate)!.gross).toBeGreaterThanOrEqual(top.gross - E);
      } else if (p.on === 'top') {
        // on one bigger crate, standing on it whole, the heavier underneath
        expect(under).toHaveLength(1);
        const u = under[0];
        expect(p.x >= u.x - E && p.y >= u.y - E && p.x + p.L <= u.x + u.L + E && p.y + p.W <= u.y + u.W + E, `load ${l.no}: ${p.crate} stands on ${u.crate} whole`).toBe(true);
        expect(byId.get(u.crate)!.gross).toBeGreaterThanOrEqual(top.gross - E);
      } else {
        expect(p.on).toBe('bridge');
        expect(under).toHaveLength(4);
        expect(new Set(under.map((u) => `${u.L}x${u.W}x${u.H}`)).size).toBe(1);
      }
    }
    // compaction first: the load starts at the front wall; only with `cogShift` is it moved for the balance,
    // and then its centre of gravity is near where it should be when the load is long enough to put it there
    // (a crate on a 2 m pickup cannot always sit right on the point; 250 mm is the least asked)
    if (!s.cogShift) expect(Math.min(...l.placed.map((p) => p.x)), `load ${l.no} starts at the front wall`).toBeCloseTo(s.deckWall, 3);
    else if (l.length < v.L * 0.9) expect(Math.abs(l.cog.x - l.target)).toBeLessThan(Math.max(v.L * 0.05, 250));
  }

  // density: no standard box over `maxDensity`, its wood included; any other crate over it is named in the notes
  if (s.maxDensity)
    for (const c of plan.crates) {
      const d = c.gross / ((c.outer.L * c.outer.W * c.outer.H) / 1e9);
      if (c.standard === true) expect(d, `crate ${c.no}: ${Math.round(d)} kg/m³`).toBeLessThanOrEqual(s.maxDensity + 0.5);
      else if (d > s.maxDensity + 0.5) expect(plan.notes.some((n) => n.includes(`kg/m³`) && n.includes(String(c.no)))).toBe(true);
    }

  // nesting: a nested stack sits in the bore of a gasket over `nestFrom` inches (in mm: a bore wider than that pipe),
  // is itself over it (or `nestSmall` is on), keeps its clearance from the bore all round and is `nestStep` smaller in OD
  for (const g of plan.groups)
    for (const p of g.piles.filter((q) => q.depth > 0)) {
      const gap = nestGap(p, s);
      const host = g.piles.find((q) => q.depth === p.depth - 1 && Math.hypot(p.x - q.x, p.y - q.y) + p.od / 2 <= q.bore / 2 - gap + E);
      expect(host, `${p.id} sits in a bore, ${gap} mm clear`).toBeTruthy();
      expect(bigEnough(host!, s), `${p.id} nests in ${host!.id}, not over ${s.nestFrom}"`).toBe(true);
      expect(mayNest(p, s), `${p.id} is not over ${s.nestFrom}" and small gaskets do not nest`).toBe(true);
      expect(host!.od - p.od, `${p.id} in ${host!.id}: OD ${s.nestStep} mm smaller`).toBeGreaterThanOrEqual((s.nestStep ?? 0) - E);
      // a stack inside a stack: one gasket inside each gasket round it, never more nor taller; or, in the only
      // stack of its size, a full stack, and then nothing may stand on that square
      // (the tube engine: the stack round it is all its piles at that place — a D-stack, or lines of one size — to its top)
      const topAt = (q: Pile) => Math.max(...g.piles.filter((o) => o.depth === q.depth && Math.abs(o.x - q.x) < E && Math.abs(o.y - q.y) < E).map((o) => (o.base ?? 0) + o.h));
      if (g.tubes ? topAt(p) > topAt(host!) + E : p.n > host!.n || p.h > host!.h + E) {
        // (by hand, a stack may rise above the one round it and still be below the square's own gasket)
        if (!byHand || topLayer(p) > g.piles[0].n) expect(g.noTop, `${p.id} stands taller than ${host!.id}: nothing on that square`).toBe(true);
        if (!byHand) expect(p.h, `${p.id}`).toBeLessThanOrEqual(s.maxPile + E);
      }
    }
  // nothing stands on a square that carries nothing
  for (const c of plan.crates)
    for (const pg of c.groups.filter((q) => q.group.noTop))
      expect(
        c.groups.some(
          (q) =>
            q.z > pg.z + E &&
            q.x < pg.x + pg.group.side - E &&
            pg.x < q.x + q.group.side - E &&
            q.y < pg.y + pg.group.side - E &&
            pg.y < q.y + q.group.side - E,
        ),
        `crate ${c.no}: a square on one that carries nothing`,
      ).toBe(false);

  // a square above the floor stands straight on one: of the same size (OD and bore), or with `mixSizes` one at least as
  // wide, at least `stackShare` of its side, both over `mixFrom` inches
  for (const c of plan.crates)
    for (const pg of c.groups.filter((q) => q.z > E)) {
      const under = c.groups.find((q) => Math.abs(q.z + q.group.h - pg.z) < E && q.x <= pg.x + E && q.y <= pg.y + E && q.x + q.group.side >= pg.x + pg.group.side - E && q.y + q.group.side >= pg.y + pg.group.side - E);
      expect(under, `crate ${c.no}: a square standing on nothing`).toBeTruthy();
      if (pg.group.tubes) {
        // the tube engine, a column on a column (no plywood: its own sheet between): centred on it, no wider, its bottom
        // ring on a ring at the top of the one under it — its outer ring, or a gasket nested in its middle as high —
        // wholly, or as a size may stand on that ring (its own size, or `stackPct` smaller, `ringBear` past its bore,
        // its ring `ringWidth` as wide); nothing on a ring joint, kits and unknown kinds only on their own size
        const lower = under!.group;
        const tag = `crate ${c.no}: column ${pg.group.id} on ${lower.id}`;
        expect(Math.abs(pg.x + pg.group.side / 2 - (under!.x + lower.side / 2)) + Math.abs(pg.y + pg.group.side / 2 - (under!.y + lower.side / 2)), `${tag}: centred`).toBeLessThanOrEqual(1);
        expect(pg.group.side, `${tag}: no wider`).toBeLessThanOrEqual(lower.side + E);
        const u = pg.group.piles.filter((q) => q.depth === 0).sort((a, b) => (a.base ?? 0) - (b.base ?? 0))[0];
        const odd = (f?: string) => f === 'ISK' || f === 'PLUG' || f === 'OTHER';
        const rings = lower.piles.filter((q) => (q.depth === 0 || Math.hypot(q.x, q.y) < 1) && (q.base ?? 0) + q.h >= lower.h - s.sheet - E);
        const held = rings.some((r) => {
          if (r.family === 'RTJ' || odd(r.family)) return false;
          if (Math.abs(r.od - u.od) <= 0.5 && Math.abs(r.bore - u.bore) <= 0.5) return true;
          if (odd(u.family)) return false;
          if (r.bore / 2 <= u.bore / 2 + E && r.od / 2 >= u.od / 2 - E) return true;
          return u.od <= r.od + E && r.od - u.od <= ((s.stackPct ?? 0) / 100) * r.od + E && u.od / 2 - r.bore / 2 >= (s.ringBear ?? 40) - E && (u.od - u.bore) / 2 >= (s.ringWidth ?? 0) * ((r.od - r.bore) / 2) - E;
        });
        expect(held, `${tag}: its ${Math.round(u.od)} × ${Math.round(u.bore)} ring carried by the rings under it`).toBe(true);
        continue;
      }
      const what = `crate ${c.no}: a ${Math.round(pg.group.side)} × ${Math.round(pg.group.piles[0].bore)} mm square on a ${Math.round(under!.group.side)} × ${Math.round(under!.group.piles[0].bore)} mm one`;
      const same = Math.abs(pg.group.side - under!.group.side) <= 0.5 && Math.abs(pg.group.piles[0].bore - under!.group.piles[0].bore) <= 0.5;
      if (!s.mixSizes) {
        expect(same, what).toBe(true);
        // and no nested ring stands over a nested ring of another size (level by level)
        for (const u of pg.group.piles.filter((q) => q.depth > 0))
          for (const l of under!.group.piles.filter((q) => q.depth > 0))
            if (u.depth === l.depth && Math.hypot(u.x - l.x, u.y - l.y) < (u.od + l.od) / 2 - E)
              expect(Math.abs(u.od - l.od) <= 0.5 && Math.abs(u.bore - l.bore) <= 0.5, `${what}: a nested ${Math.round(u.od)} mm ring over a ${Math.round(l.od)} mm one`).toBe(true);
        continue;
      }
      if (same) continue;
      if (s.stackShare) expect(pg.group.side, what).toBeGreaterThanOrEqual(s.stackShare * under!.group.side - E);
      if (s.mixFrom) expect(Math.min(under!.group.side, pg.group.side), what).toBeGreaterThanOrEqual(s.mixFrom * 25.4 - E);
    }
}

describe('planner', () => {
  it('nests smaller stacks in the bores of bigger ones, with clearance', () => {
    const lines = [line('big', 1200, 1150, 3, 10, 5), line('mid', 600, 560, 3, 10, 2), line('small', 150, 100, 3, 40, 0.3), line('tiny', 40, 30, 1.6, 2000, 0.004)];
    const plan = makePlan(lines, CLASSIC);
    check(plan, lines, CLASSIC);
    // the mid stack sits in the big bore; small ones fill orbits; one group carries them all
    const big = plan.groups.find((g) => g.piles[0].line === 'big')!;
    expect(big.piles.some((p) => p.line === 'mid')).toBe(true);
    expect(plan.groups.length).toBeLessThan(plan.piles.length);
    // by the works' rules small gaskets go inside too (they take nothing themselves): big holds mid, and the small ones
    // go inside, 50 mm clear; with that switched off, small (100 mm bore) and tiny go nowhere
    const works = makePlan(lines, DEFAULTS);
    check(works, lines, DEFAULTS);
    expect(works.groups.find((g) => g.piles[0].line === 'big')!.piles.some((p) => p.line === 'mid')).toBe(true);
    expect(works.piles.some((p) => p.line === 'small' && p.depth > 0)).toBe(true);
    expect(works.piles.every((p) => p.depth === 0 || !works.piles.some((q) => q.line === 'small' && q.depth === p.depth - 1 && Math.hypot(p.x - q.x, p.y - q.y) < q.bore / 2))).toBe(true);
    const off = { ...DEFAULTS, nestSmall: false };
    const none = makePlan(lines, off);
    check(none, lines, off);
    expect(none.piles.filter((p) => p.line === 'small' || p.line === 'tiny').every((p) => p.depth === 0)).toBe(true);
  });

  it('packs as a packer does: the biggest gasket picks the box, the smaller ones go inside, no higher than the stack round them', () => {
    // four 24" rings, two of 14" and forty of 8": the 24" on the floor, the 14" inside it — no more gaskets than the one
    // round it. The 8" kept together: the two 14" bores would take two of them and save no stack, so all forty stand in
    // stacks of their own (a line goes in bores only where they take all of it, or it needs fewer stacks for it)
    const L = (id: string, od: number, bore: number, qty: number, size: number) => ({ ...line(id, od, bore, 4.5, qty, od / 300), family: 'SPW' as const, size });
    const lines = [L('host', 775, 603, 4, 24), L('mid', 492, 343, 2, 14), L('in', 222, 157, 40, 8)];
    const s = DEFAULTS;
    const plan = makePlan(lines, s);
    check(plan, lines, s);
    expect(plan.crates).toHaveLength(1);
    const c = plan.crates[0];
    const g = c.groups.find((x) => x.group.piles[0].line === 'host')!.group;
    expect(g.piles.map((p) => `${p.line}@${p.depth}`)).toEqual(['host@0', 'mid@1']);
    expect(g.piles[1].n).toBe(2);
    expect(g.noTop).toBe(true);
    // the 8" all in stacks of their own on the floor, every one of them in the crate
    expect(plan.piles.filter((p) => p.line === 'in').reduce((a, p) => a + p.n, 0)).toBe(40);
    expect(plan.piles.filter((p) => p.line === 'in').every((p) => p.depth === 0)).toBe(true);
    expect(c.groups.filter((x) => x.group.piles[0].line === 'in').length).toBeGreaterThanOrEqual(1);
  });

  it('spreads the stacks in a bore out evenly: as far from each other as from the bore', () => {
    // a 36" bore (914 mm) takes four 8" stacks (308 mm), 40 mm apart at least (three at 50). The previous engine crate
    // by crate, under its lid, puts three round the middle; nesting the order first, all the rings go in (as many stacks
    // as the crate's height needs). The tube engine: as many 8" stacks as the bore takes, each no more gaskets than the
    // 36" stack round it. Either way the gaps between them and to the bore alike
    const big = { ...line('big', 991, 914, 4.5, 4, 3.8), size: 36 };
    const eight = { ...line('in', 308, 216, 4.5, 120, 0.8), size: 8 };
    for (const [s, n] of [[{ ...DEFAULTS, tubes: false, nestFirst: false }, 3], [{ ...DEFAULTS, tubes: false }, 0], [DEFAULTS, -1]] as [Settings, number][]) {
      const plan = makePlan([big, eight], s);
      check(plan, [big, eight], s);
      const g = plan.groups.find((x) => x.piles[0].line === 'big')!;
      const kids = g.piles.filter((p) => p.depth === 1);
      // (crate by crate, under its lid: three round the middle, or the four the bore holds when the lid leaves room)
      if (n > 0) expect([n, n + 1]).toContain(kids.length);
      else if (n === 0) expect(plan.piles.filter((p) => p.line === 'in').every((p) => p.depth === 1)).toBe(true);
      else for (const k of kids) expect(k.n).toBeLessThanOrEqual(g.piles.filter((p) => p.depth === 0).reduce((a, p) => a + p.n, 0));
      expect(kids.length).toBeGreaterThanOrEqual(2);
      const toBore = kids.map((p) => 914 / 2 - Math.hypot(p.x, p.y) - 308 / 2);
      const between = kids.length === 2 ? [Math.hypot(kids[0].x - kids[1].x, kids[0].y - kids[1].y) - 308] : kids.map((p, i) => Math.hypot(p.x - kids[(i + 1) % kids.length].x, p.y - kids[(i + 1) % kids.length].y) - 308);
      for (const d of [...toBore, ...between]) expect(Math.abs(d - toBore[0])).toBeLessThan(1);
      expect(toBore[0]).toBeGreaterThanOrEqual(s.ring - E);
    }
  });

  it('nests on the floor plan in any pattern: sizes mixed in one bore, one inside another, all 40 mm apart', () => {
    // a 36" bore (914 mm) takes a 12" (500 mm, a 280 mm bore) and beside it two small rings of other sizes, too wide for
    // the 12" bore; the 12" takes a 2" in its own: every nested gasket 40 mm clear of its bore and of its neighbours,
    // nothing on anything of another size
    const S = (id: string, od: number, bore: number, size: number) => ({ ...line(id, od, bore, 4.5, 4, od / 300), family: 'SPW' as const, size });
    const lines = [S('host', 991, 914, 36), S('mid', 500, 280, 12), S('a', 220, 150, 6), S('b', 210, 150, 5), S('tiny', 90, 50, 2)];
    const plan = makePlan(lines, DEFAULTS);
    check(plan, lines, DEFAULTS);
    expect(plan.crates).toHaveLength(1);
    const g = plan.groups.find((x) => x.piles[0].line === 'host')!;
    const at = (id: string) => g.piles.find((p) => p.line === id)!;
    expect(['mid', 'a', 'b'].map((id) => at(id)?.depth)).toEqual([1, 1, 1]);
    expect(at('tiny').depth).toBe(2);
    expect(Math.hypot(at('tiny').x - at('mid').x, at('tiny').y - at('mid').y) + 45).toBeLessThanOrEqual(140 - DEFAULTS.ring + E);
    const kids = ['mid', 'a', 'b'].map(at);
    for (const p of kids) expect(Math.hypot(p.x, p.y) + p.od / 2).toBeLessThanOrEqual(914 / 2 - DEFAULTS.ring + E);
    for (let i = 0; i < 3; i++)
      for (let j = i + 1; j < 3; j++) expect(Math.hypot(kids[i].x - kids[j].x, kids[i].y - kids[j].y) - (kids[i].od + kids[j].od) / 2).toBeGreaterThanOrEqual(DEFAULTS.ring - E);
  });

  it('puts what is left of an order in few boxes, not a box to each small size', () => {
    // five small sizes, a few pieces each, stacks of 33 to 110 mm: none may stand on another (each ring's edge 15 to 28 mm
    // past the bore under it, not the works' 40), so side by side in as few cartons as keep their stacks level (none
    // lower than 60 % of the tallest, or within an inch of it): three at most. (One, before, when plywood decks layered
    // low crates into one; there is no plywood.) Without the level rule, one.
    const L = (id: string, od: number, bore: number, qty: number, size: number) => ({ ...line(id, od, bore, 4.5, qty, od / 800), family: 'SPW' as const, size });
    const lines = [L('a', 175, 106, 12, 4), L('b', 149, 81, 10, 3), L('c', 137, 81, 8, 3), L('d', 105, 56, 20, 2), L('e', 86, 45, 6, 1.5)];
    const plan = makePlan(lines, DEFAULTS);
    check(plan, lines, DEFAULTS);
    expect(plan.crates.length).toBeLessThanOrEqual(3);
    const loose = { ...DEFAULTS, stackLevel: 0 };
    const one = makePlan(lines, loose);
    check(one, lines, loose);
    expect(one.crates).toHaveLength(1);
  });

  it('nests only gaskets over 6": a 4" ring takes nothing and goes nowhere, unless small ones may nest', () => {
    const four = { ...line('four', 174.8, 106.4, 4.5, 10, 0.33), size: 4 };
    const ten = { ...line('ten', 339.7, 273.1, 4.5, 10, 0.9), size: 10 };
    const eight = { ...line('eight', 273, 219, 4.5, 10, 0.7), size: 8 };
    const twenty = { ...line('twenty', 590, 500, 4.5, 10, 2.1), size: 20 };
    const ring = line('ring', 60, 30, 3, 10, 0.02);
    const depth = (lines: Line[], s: Settings, id: string) => {
      const plan = makePlan(lines, s);
      check(plan, lines, s);
      return Math.max(...plan.piles.filter((p) => p.line === id).map((p) => p.depth));
    };
    const small = { ...DEFAULTS, nestSmall: true };
    const big = { ...DEFAULTS, nestSmall: false };
    // an 8" ring goes inside a 20" (219 mm bore: 50 mm clear all round), always
    expect(depth([twenty, eight], big, 'eight')).toBe(1);
    // a 4" ring and a small ring go inside nothing with small nesting off; with it on, inside a 10" or a 20", never inside a 4"
    expect(depth([twenty, four], big, 'four')).toBe(0);
    expect(depth([twenty, four], small, 'four')).toBe(1);
    expect(depth([ten, ring], big, 'ring')).toBe(0);
    expect(depth([ten, ring], small, 'ring')).toBe(1);
    expect(depth([four, ring], small, 'ring')).toBe(0);
  });

  it('keeps every crate at or under 1 t/m³, wood included', () => {
    // small dense rings: 900 kg of steel in pieces of 2 kg
    const lines = [line('dense', 120, 60, 6, 450, 2)];
    const plan = makePlan(lines, DEFAULTS);
    check(plan, lines, DEFAULTS);
    for (const c of plan.crates) expect(c.gross / ((c.outer.L * c.outer.W * c.outer.H) / 1e9)).toBeLessThanOrEqual(1000.5);
  });

  it('keeps a gasket in as few stacks as the box is high for, shared out evenly: no odd one left over', () => {
    // 23 rings of 16" (4.5 mm each, a 3 mm sheet under every three: 127.5 mm in all)
    const lines = [{ ...line('ring', 527, 413, 4.5, 23, 1.9), family: 'SPW' as const, size: 16 }];
    const stacks = (p: Plan) => {
      const byPlace = new Map<string, number>();
      for (const g of p.crates[0].groups) byPlace.set(`${Math.round(g.x)},${Math.round(g.y)}`, (byPlace.get(`${Math.round(g.x)},${Math.round(g.y)}`) ?? 0) + g.group.piles[0].n);
      return [...byPlace.values()].sort((a, b) => b - a);
    };
    // a box 11" high takes them all in one stack
    const high = { ...DEFAULTS, crateSizes: [{ L: 48, W: 48, H: 11 }] };
    const one = makePlan(lines, high);
    check(one, lines, high);
    expect(stacks(one)).toEqual([23]);
    // a box 4" high (66 mm for stacks under an inch of headroom: 12 rings on their sheets) takes two stacks: 12 and 11,
    // not 12 and an odd one of 11 left to another box, nor 12, 8 and 3
    const low = { ...DEFAULTS, crateSizes: [{ L: 48, W: 48, H: 4 }] };
    const two = makePlan(lines, low);
    check(two, lines, low);
    expect(stacks(two)).toEqual([12, 11]);
  });

  it('never stands small stacks on a much bigger one: they stand on the floor beside it', () => {
    // one big stack and many small rings: the small ones go on the floor (stacked on their own size at most), not on top
    const lines = [{ ...line('big', 280, 216, 4.5, 12, 0.6), family: 'SPW' as const, size: 8 }, { ...line('small', 105, 56, 4.5, 30, 0.1), family: 'SPW' as const, size: 2 }];
    const s = { ...DEFAULTS, crateSizes: [{ L: 17, W: 17, H: 11 }, { L: 21, W: 21, H: 10 }, { L: 24, W: 24, H: 12 }] };
    const plan = makePlan(lines, s);
    check(plan, lines, s);
    for (const c of plan.crates)
      for (const g of c.groups.filter((x) => x.group.piles[0].line === 'small')) {
        const onBig = c.groups.some((b) => b.group.piles[0].line === 'big' && Math.abs(b.z + b.group.h - g.z) < 1 && g.x >= b.x - 1 && g.x + g.group.side <= b.x + b.group.side + 1);
        expect(onBig).toBe(false);
      }
  });

  it('never stacks gaskets of different sizes: each stands on the floor or on its own size', () => {
    // 2" and 1.5" rings (105 and 86 mm, nearly alike): never one on the other
    const lines = [{ ...line('two', 105, 56, 4.5, 60, 0.1), family: 'SPW' as const, size: 2 }, { ...line('one', 86, 45, 4.5, 60, 0.08), family: 'SPW' as const, size: 1.5 }];
    for (const s of [DEFAULTS, { ...DEFAULTS, useSizes: false }]) {
      const plan = makePlan(lines, s);
      check(plan, lines, s);
      for (const c of plan.crates)
        for (const g of c.groups.filter((q) => q.z > E)) {
          const under = c.groups.find((q) => Math.abs(q.z + q.group.h - g.z) < E && q.x <= g.x + E && q.y <= g.y + E && q.x + q.group.side >= g.x + g.group.side - E && q.y + q.group.side >= g.y + g.group.side - E)!;
          expect(under.group.piles[0].line).toBe(g.group.piles[0].line);
        }
    }
  });

  it('with lower lids, gives a crate of low stacks the lowest height on the list over them', () => {
    // a 36" stack of 4 (19 mm) in a box 11" high on the list; with lower lids the same floor, 3" high (the lowest
    // height on the list over the stack, its headroom and the floor and lid, that the crate is not too dense in: 2" is),
    // marked custom
    const lines = [{ ...line('big', 991, 914, 4.5, 4, 3.8), family: 'SPW' as const, size: 36 }];
    const sizes = [{ L: 45, W: 45, H: 11 }, { L: 16, W: 16, H: 2 }, { L: 16, W: 16, H: 3 }];
    // (sizes from the list only: lower lids are what a listed box gets)
    const off = makePlan(lines, { ...DEFAULTS, crateSizes: sizes, freeSizes: false });
    const s = { ...DEFAULTS, crateSizes: sizes, lowLids: true, freeSizes: false };
    const on = makePlan(lines, s);
    check(on, lines, s);
    expect(off.crates[0].name).toBe('45 × 45 × 11 in');
    expect(on.crates[0].name).toBe('Custom 45 × 45 × 3 in');
    expect(on.crates[0].standard).toBe(false);
    expect(on.crates[0].inner.H).toBeGreaterThanOrEqual(Math.max(...on.crates[0].groups.map((g) => g.z + g.group.h)) + (s.sizeTop ?? 0) - E);
  });

  it('fills stacks of one size alike: no nested ring stands over one of another size', () => {
    // two lines of one 972 x 756 size (4 and 3 pieces) and two lines that nest in it (654 and 492): every 972 stack
    // takes the same nested sizes in the same places, so they may stand on one another; a 492 never over a 654
    const L = (id: string, od: number, bore: number, qty: number, size: number) => ({ ...line(id, od, bore, 4.5, qty, od / 300), family: 'SPW' as const, size });
    const lines = [L('a', 972, 756, 4, 30), L('b', 972, 756, 3, 30), L('mid', 654, 500, 2, 20), L('small', 492, 343, 3, 16)];
    // (the previous engine, which stands squares of a size on one another; the tube engine makes one taller tube instead)
    for (const s of [{ ...DEFAULTS, tubes: false }, { ...DEFAULTS, useSizes: false }]) {
      const plan = makePlan(lines, s);
      check(plan, lines, s);
      const hosts = plan.groups.filter((g) => g.side > 900);
      const places = (g: (typeof hosts)[number]) => g.piles.filter((p) => p.depth === 1).map((p) => `${Math.round(p.x)},${Math.round(p.y)}`);
      // the same place in every stack of the size, whichever line it is
      const where = new Map<string, string>();
      for (const g of hosts)
        for (const p of g.piles.filter((q) => q.depth === 1)) {
          const at = `${Math.round(p.x)},${Math.round(p.y)}`;
          expect(where.get(at) ?? p.line, `${at} in ${g.piles[0].line}`).toBe(p.line);
          where.set(at, p.line);
        }
      expect(hosts.every((g) => places(g).length <= 1)).toBe(true);
    }
  });

  it('shares crates of one size out evenly, and uses few sizes', () => {
    // 1 200 kg of one 24" ring, in 42 kg stacks: over the 300 kg limit, so several crates of one size, alike in
    // weight; the last stack may take a smaller box when one more big crate would cost more volume than it saves
    const lines = [{ ...line('ring', 717.6, 603.3, 4.5, 600, 2), size: 24 }];
    const plan = makePlan(lines, DEFAULTS);
    check(plan, lines, DEFAULTS);
    expect(plan.crates.length).toBeGreaterThan(1);
    expect(new Set(plan.crates.map((c) => c.name)).size).toBeLessThanOrEqual(2);
    for (const name of new Set(plan.crates.map((c) => c.name))) {
      const net = plan.crates.filter((c) => c.name === name).map((c) => c.net);
      expect(Math.max(...net) / Math.min(...net), name).toBeLessThan(1.15);
    }
  });

  it('nests nothing in a gasket with ribs across its bore', () => {
    const lines = [{ ...line('ribbed', 800, 700, 4.5, 6, 2), rib: true }, line('small', 300, 200, 3, 6, 0.3)];
    const plan = makePlan(lines, DEFAULTS);
    check(plan, lines, DEFAULTS);
    expect(plan.groups).toHaveLength(2);
    expect(plan.groups.length).toBe(makePlan([{ ...lines[0], rib: false }, lines[1]], DEFAULTS).groups.length + 1);
  });

  it('sizes crates to what they hold and makes narrow ones go two or three across the deck', () => {
    const lines = Array.from({ length: 30 }, (_, i) => line(`a${i}`, 600, 0, 4.5, 60, 0.9));
    const s: Settings = { ...CLASSIC, vehicles: VEHICLES, vehicleId: 'tr40' };
    const plan = makePlan(lines, s);
    check(plan, lines, s);
    const c = plan.crates[0];
    expect(c.a).toBe(1);
    expect(c.inner.W).toBe(660);
    // 60 gaskets split into two stacks of 30; equal squares stack on each other as high as the crate allows
    const stackH = 30 * (4.5 + CLASSIC.sheet);
    const high = Math.floor((CLASSIC.crateMaxH - CLASSIC.top) / stackH);
    expect(c.inner.H).toBe(Math.ceil((high * stackH + CLASSIC.top) / 10) * 10);
    // three such crates stand side by side across a 2.45 m deck (on the floor; more may stand on them)
    const rows = new Map<number, number>();
    for (const p of plan.loads[0].placed.filter((q) => q.z < E)) rows.set(Math.round(p.x), (rows.get(Math.round(p.x)) ?? 0) + 1);
    expect(Math.max(...rows.values())).toBe(3);
  });

  it('leaves the headroom asked for under every lid, standard sizes and made to measure', () => {
    const lines = [
      line('a', 222.3, 157.2, 4.5, 40, 0.4),
      line('b', 111.3, 55.6, 4.5, 60, 0.16),
      line('c', 717.6, 603.3, 4.5, 6, 2.2),
      line('d', 54.1, 14.2, 3, 100, 0.01),
    ];
    for (const useSizes of [true, false])
      for (const room of [0, 15, 50, 100]) {
        // the slider sets both: standard boxes' and crates made to measure (custom ones included)
        const s = { ...DEFAULTS, useSizes, top: room, sizeTop: room };
        const plan = makePlan(lines, s);
        check(plan, lines, s);
        // above the tallest stack of every crate, at least the room asked for, up to the lid
        for (const c of plan.crates) {
          const tallest = Math.max(...c.groups.map((pg) => pg.z + pg.group.h));
          expect(c.inner.H - tallest, `crate ${c.no} with ${room} mm asked`).toBeGreaterThanOrEqual(room - E);
        }
      }
  });

  it('keeps every rule on a mixed PRN of a few hundred lines', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const lines: Line[] = [];
    for (let i = 0; i < 300; i++) {
      const od = Math.round(30 + rnd() ** 2 * 2000);
      const width = Math.max(8, Math.round(od * (0.03 + rnd() * 0.25)));
      lines.push(line(`l${i}`, od, od - 2 * width, rnd() < 0.5 ? 2.14 : 4.5, 1 + Math.floor(rnd() ** 3 * 120), +(od * 0.002).toFixed(3)));
    }
    const MADE = { ...DEFAULTS, useSizes: false };
    for (const [base, stacking] of [[CLASSIC, 'never'], [CLASSIC, 'always'], [MADE, 'never'], [MADE, 'always'], [MADE, 'auto'], [DEFAULTS, 'never'], [DEFAULTS, 'always'], [DEFAULTS, 'auto']] as const) {
      const s = { ...base, stacking };
      const plan = makePlan(lines, s);
      check(plan, lines, s);
      expect(plan.stranded).toHaveLength(0);
    }
    // (eight plans of three hundred lines, each searched for fewer crates: a minute or so)
  }, 180000);

  it('stacks only same-footprint crates, or one across four', () => {
    const lines = Array.from({ length: 40 }, (_, i) => line(`a${i}`, 560, 0, 4.5, 60, 0.9));
    const s: Settings = { ...DEFAULTS, vehicles: VEHICLES, stacking: 'always', vehicleId: 't22' };
    const plan = makePlan(lines, s);
    check(plan, lines, s);
    expect(plan.loads[0].placed.some((p) => p.z > 0)).toBe(true);
  });

  it('keeps non-stackable gaskets on top and non-rotatable crates their way round', () => {
    const lines = [
      ...Array.from({ length: 12 }, (_, i) => line(`s${i}`, 560, 400, 4.5, 40, 0.9)),
      { ...line('glass', 300, 0, 10, 6, 2), stack: false },
      { ...line('fixed', 900, 700, 4.5, 30, 3), rotate: false },
    ];
    for (const stacking of ['always', 'auto'] as const) {
      const s: Settings = { ...DEFAULTS, vehicles: VEHICLES, stacking, vehicleId: 't22' };
      const plan = makePlan(lines, s);
      check(plan, lines, s);
      // each non-stackable gasket on its own square, nothing on it
      const glass = plan.piles.filter((p) => p.line === 'glass');
      expect(glass.every((p) => p.n === 1)).toBe(true);
      expect(plan.crates.some((c) => !c.stack)).toBe(true);
      expect(plan.crates.some((c) => !c.rotate)).toBe(true);
    }
  });

  it('with balancing on, centres each crate made to measure', () => {
    // one heavy line and many light ones fill a multi-cell crate
    const lines = [line('heavy', 600, 0, 4.5, 60, 8), ...Array.from({ length: 8 }, (_, i) => line(`l${i}`, 590, 0, 4.5, 60, 0.4))];
    // balancing in the crate is off by default (the deck takes care of balance): switched on here. (A sheet to every 5
    // gaskets, as this was written for: with one under every gasket the stacks are lower and the previous engine makes
    // a 3 × 2 crate of two heavy cells, which no placing of its cells centres across)
    const s = { ...DEFAULTS, crateBalance: true, useSizes: false, sheetEvery: 5 };
    const plan = makePlan(lines, s);
    check(plan, lines, s);
    // the heavy stacks are not left at one end: every crate's centre of gravity within 12 % of its middle
    // (without balancing, the heavy cell first in a 1 × 3 crate puts it a third of the way along)
    for (const c of plan.crates.filter((k) => k.a * k.b >= 2)) {
      expect(Math.abs(c.cog.x)).toBeLessThan(c.outer.L * 0.12);
      expect(Math.abs(c.cog.y)).toBeLessThan(c.outer.W * 0.12);
    }
  });

  it('on Auto, picks the smallest vehicle that carries everything', () => {
    // (on the whole catalogue of vehicles: the app itself loads one container)
    const S = { ...DEFAULTS, vehicles: VEHICLES, vehicleId: 'auto' };
    const small = [line('a', 300, 200, 4.5, 20, 0.3), line('b', 250, 150, 4.5, 20, 0.2)];
    const plan = makePlan(small, S);
    check(plan, small, S);
    expect(plan.auto).toBe(true);
    expect(plan.loads).toHaveLength(1);
    expect(['ace', 'pick8']).toContain(plan.loads[0].vehicle.id);
    expect(plan.fleet[0].chosen).toBe(true);
  });

  const book = ['Book1.xlsx', '../Book1.xlsx'].find((f) => existsSync(f));
  it('keeps every rule on every order of the works\' history, in both engines', () => {
    // every order the works packed, planned as the app plans it: every gasket in, no two sizes on one another, the
    // gaps (nested, side by side, to the walls), the lids, the weight limit, and nothing over the ribs of a gasket
    let n = 0;
    for (const o of history as unknown as Order[]) {
      const { lines } = orderLines(o);
      if (!lines.length) continue;
      for (const s of [DEFAULTS, { ...DEFAULTS, tubes: false }])
        try {
          check(makePlan(lines, s), lines, s);
        } catch (e) {
          // (which order, which engine; and where in the checks)
          (e as Error).message = `${o.prn}, ${s.tubes === false ? 'previous engine' : 'tube engine'}: ${(e as Error).message}`;
          throw e;
        }
      n++;
    }
    expect(n).toBeGreaterThan(80);
  }, 600000);

  it('keeps every rule in the deep search too, and is never worse than the quick plan', () => {
    // (a few orders of many shapes: big heat-exchanger rings, a heavy order of many sizes, small ones; a few seconds each)
    for (const prn of ['261000031', '261000045', '261000085', '261000103', '261000142']) {
      const o = (history as unknown as Order[]).find((x) => x.prn === prn)!;
      const { lines } = orderLines(o);
      const quick = makePlan(lines, { ...DEFAULTS, searchSec: 2 });
      const s = { ...DEFAULTS, searchSec: 4, deep: true };
      const deep = makePlan(lines, s);
      try {
        check(deep, lines, s);
      } catch (e) {
        throw new Error(`${prn}, deep search: ${(e as Error).message}`);
      }
      expect(deep.crates.length, `${prn}: no more crates than the quick plan`).toBeLessThanOrEqual(quick.crates.length);
    }
  }, 120000);

  it.skipIf(!book)('plans the KNPC PRN (Book1.xlsx) within the rules', async () => {
    const sheets = await readSheets('Book1.xlsx', new Uint8Array(readFileSync(book!)));
    const prn = readPrn(sheets[0].rows);
    expect(prn.lines.length).toBeGreaterThan(3900);
    // (the search for fewer crates cut to 20 s here: the rules are what is checked; the app allows it a minute)
    const S = { ...DEFAULTS, searchSec: 20 };
    const t = Date.now();
    const plan = makePlan(prn.lines, S);
    const ms = Date.now() - t;
    check(plan, prn.lines, S);
    const fill = plan.crates.reduce((a, c) => a + c.fill, 0) / plan.crates.length;
    console.log(
      `Book1: ${prn.lines.length} lines (${prn.skipped.length} skipped), ${plan.piles.length} stacks → ${plan.groups.length} squares → ${plan.crates.length} crates (avg fill ${Math.round(fill * 100)}%) → ${plan.loads.length} vehicles, ${plan.stranded.length} too big; ${Math.round(plan.gross)} kg gross; ${ms} ms`,
    );
    for (const l of plan.loads) console.log(`  load ${l.no} (${l.vehicle.name}): ${l.placed.length} crates, ${Math.round(l.kg)} kg, ${(l.length / 1000).toFixed(1)} m, CoG ${Math.round(l.cog.x)} (target ${Math.round(l.target)}), front ${Math.round(l.front)} rear ${Math.round(l.rear)}`);
    console.log('  fleet: ' + plan.fleet.slice(0, 5).map((f) => `${f.name} ×${f.count}${f.stranded ? ` (${f.stranded} left)` : ''}`).join(' · '));
    const cogOff = plan.crates.map((c) => Math.hypot(c.cog.x / c.outer.L, c.cog.y / c.outer.W));
    console.log(`  crate CoG off centre: avg ${(100 * cogOff.reduce((a, b) => a + b, 0) / cogOff.length).toFixed(1)}%, worst ${(100 * Math.max(...cogOff)).toFixed(1)}%`);
    // (planning time: the search's 20 s and the first plans, some 15 s on this test machine; more with the other test
    // files running beside it)
    // (more since crates are built as a packer builds them — every candidate box checked for its shape, layers: some
    // 90 s here)
    expect(ms).toBeLessThan(150000);
  }, 300000);

  const ec = ['EasyCargo.xlsx', '../EasyCargo-ImportTemplateFile-Metric.xlsx'].find((f) => existsSync(f));
  it.skipIf(!ec)('reads the EasyCargo import template, flags and all', async () => {
    const sheets = await readSheets('EasyCargo.xlsx', new Uint8Array(readFileSync(ec!)));
    for (const sh of sheets) {
      const prn = readPrn(sh.rows);
      console.log(`EasyCargo "${sh.name}": ${prn.lines.length} lines, ${prn.skipped.length} skipped; e.g. ${prn.lines.slice(0, 3).map((g) => `${g.description} → OD ${g.od} ID ${g.bore} × ${g.thk} ×${g.qty} ${g.kg} kg ${g.stack ? 'S' : '-'}${g.tilt ? 'T' : '-'}${g.rotate ? 'R' : '-'} [${g.group}]`).join(' | ')}`);
      expect(prn.lines.length).toBeGreaterThan(0);
      expect(prn.lines.every((g) => g.stack === true && g.tilt === false && g.rotate === false)).toBe(true);
      const plan = makePlan(prn.lines, DEFAULTS);
      check(plan, prn.lines, DEFAULTS);
      // nothing in these files is wider than a truck: every crate goes on
      const widest = Math.max(...prn.lines.map((g) => g.od));
      if (widest + 2 * DEFAULTS.wall + 2 * DEFAULTS.board < 2340) expect(plan.stranded, plan.stranded.map((x) => x.why).join('; ')).toHaveLength(0);
    }
  }, 60000);
});

describe('loading', () => {
  const crate = (id: string, L: number, W: number, H: number, kg: number) =>
    ({ id, no: 0, name: id, cell: 0, a: 1, b: 1, inner: { L, W, H }, outer: { L, W, H }, board: 22, skid: 0, groups: [], net: kg, tare: 0, gross: kg, fill: 0, cog: { x: 0, y: 0, z: H / 2 }, stack: true, rotate: true }) as unknown as Crate;
  const tally = (r: ReturnType<typeof loadCrates>, crates: Crate[]) => {
    const times = new Map<string, number>();
    for (const l of r.loads) for (const p of l.placed) times.set(p.crate, (times.get(p.crate) ?? 0) + 1);
    for (const x of r.stranded) times.set(x.crate, (times.get(x.crate) ?? 0) + 1);
    return crates.map((c) => times.get(c.id) ?? 0);
  };

  it('never bridges with a crate already under another bridge', () => {
    const s = { ...DEFAULTS, stacking: 'always', bridge: true, tiers: 2 } as Settings;
    const v = VEHICLES.find((x) => x.id === 'tr40')!;
    // A1–A4 make the platform B0 bridges; A4, the lightest of its size, must not then also ride on C1–C4
    const crates = [
      crate('A0', 500, 500, 600, 200),
      ...[1, 2, 3, 4].map((i) => crate(`A${i}`, 500, 500, 400, 150 - i)),
      crate('B0', 900, 900, 400, 100),
      ...[1, 2, 3, 4].map((i) => crate(`C${i}`, 400, 400, 400, 120)),
    ];
    expect(tally(loadCrates(crates, v, s), crates)).toEqual(crates.map(() => 1));
  });

  it('loads in columns as EasyCargo does: KNPC lot 1 in one 40 ft HC, shorter than EasyCargo made it', () => {
    // EasyCargo's own job (report "KNPC LOT 1 MAB"): 33 crates, 100 kg each, in a 40 ft HC: 10.617 m of it loaded
    const list: [number, number, number, number][] = [[40, 40, 46, 15], [46, 46, 37, 3], [56, 56, 49, 1], [52, 52, 23, 1], [43, 43, 32, 7], [44, 44, 22, 1], [64, 64, 15, 1], [68, 68, 15, 1], [42, 42, 26, 1], [37, 37, 27, 1], [40, 40, 15, 1]];
    const crates = list.flatMap(([L, W, H, n]) => Array.from({ length: n }, (_, i) => crate(`${L}x${W}x${H}.${i}`, L * 25.4, W * 25.4, H * 25.4, 100)));
    const v = VEHICLES.find((x) => x.id === 'c40hc')!;
    // (EasyCargo's way of stacking: up to three high, a smaller crate on a bigger one, to the roof)
    const EC = { ...DEFAULTS, tiers: 3, crateStackSame: false, crateStackH: undefined };
    for (const s of [{ ...EC, deckWall: 0, deckGap: 0, deckTop: 0 }, EC] as Settings[]) {
      const r = loadCrates(crates, v, s);
      expect(r.loads).toHaveLength(1);
      expect(tally(r, crates)).toEqual(crates.map(() => 1));
      if (!s.deckGap) expect(r.loads[0].length).toBeLessThanOrEqual(10617);
      const P = r.loads[0].placed;
      const byId = new Map(crates.map((c) => [c.id, c]));
      for (const p of P) {
        expect(p.z + p.H).toBeLessThanOrEqual(v.H - s.deckTop + E);
        for (const q of P) if (p !== q) expect(p.x < q.x + q.L - E && q.x < p.x + p.L - E && p.y < q.y + q.W - E && q.y < p.y + p.W - E && p.z < q.z + q.H - E && q.z < p.z + p.H - E, `${p.crate} / ${q.crate}`).toBe(false);
        if (p.z < E) continue;
        // on one crate, standing on it whole, no smaller and no lighter
        const under = P.filter((q) => Math.abs(q.z + q.H - p.z) < E && q.x < p.x + p.L - E && p.x < q.x + q.L - E && q.y < p.y + p.W - E && p.y < q.y + q.W - E);
        expect(under).toHaveLength(1);
        expect(p.x >= under[0].x - E && p.x + p.L <= under[0].x + under[0].L + E && p.y >= under[0].y - E && p.y + p.W <= under[0].y + under[0].W + E).toBe(true);
        expect(byId.get(under[0].crate)!.gross).toBeGreaterThanOrEqual(byId.get(p.crate)!.gross);
      }
      // columns: no more than three high
      for (const p of P) expect(P.filter((q) => q.z < p.z - E && q.x <= p.x + E && q.y <= p.y + E && q.x + q.L >= p.x + p.L - E && q.y + q.W >= p.y + p.W - E).length).toBeLessThan(3);
    }
    // the works' stacking (the app's): a crate only on one of its own footprint, no stack over 2 m; every crate on once
    const r = loadCrates(crates, v, DEFAULTS);
    expect(tally(r, crates)).toEqual(crates.map(() => 1));
    for (const l of r.loads)
      for (const p of l.placed) {
        expect(p.z + p.H).toBeLessThanOrEqual(DEFAULTS.crateStackH! + E);
        if (p.z < E) continue;
        const under = l.placed.filter((q) => Math.abs(q.z + q.H - p.z) < E && q.x < p.x + p.L - E && p.x < q.x + q.L - E && q.y < p.y + p.W - E && p.y < q.y + q.W - E);
        expect(under).toHaveLength(1);
        expect(Math.abs(under[0].L - p.L) < 1 && Math.abs(under[0].W - p.W) < 1).toBe(true);
      }
    console.log(`  KNPC lot 1 by the works' stacking: ${r.loads.length} × 40 ft HC, ${r.loads.map((l) => (l.length / 1000).toFixed(1)).join(' + ')} m`);
  });

  it('keeps every vehicle within its payload, rows and towers included', () => {
    const s = { ...DEFAULTS, stacking: 'always', tiers: 2 } as Settings;
    const v = VEHICLES.find((x) => x.id === 'ace')!;
    const crates = [1, 2, 3, 4].map((i) => crate(`P${i}`, 600, 600, 500, 300));
    const r = loadCrates(crates, v, s);
    for (const l of r.loads) expect(l.kg).toBeLessThanOrEqual(v.payload);
    expect(tally(r, crates)).toEqual(crates.map(() => 1));
  });
});

