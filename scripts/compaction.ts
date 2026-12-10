/**
 * Compaction, tier by tier, on the works' packing history: the previous engine against the compaction rules,
 * and both against the boxes on the packing lists (loaded on the same 40 ft trailer). Every order as a new one.
 *
 *   npm run compaction
 */
import { DEFAULTS, VEHICLES } from '../app/model/presets';
import type { Crate, Settings } from '../app/model/types';
import { boxSizes, cratesFor, orderLines, scoreOrder, type Order } from '../app/pack/history';
import data from '../app/pack/history.json';
import { loadCrates } from '../app/pack/load';
import { makePiles, nest } from '../app/pack/nest';

const orders = (data as unknown as Order[]).filter((o) => o.split !== 'excluded');
const train = orders.filter((o) => o.split === 'train');
const tr40 = VEHICLES.find((v) => v.id === 'tr40')!;
const IN = 25.4;
const OLD: Settings = { ...DEFAULTS, nestMax: 1000, nestFrom: 0, maxDensity: 0, uniform: false, stackShare: 0, cogShift: true };
const NEW: Settings = DEFAULTS;

const fake = (id: string, L: number, W: number, H: number, kg: number): Crate =>
  ({ id, no: 0, name: id, cell: 0, a: 1, b: 1, inner: { L, W, H }, outer: { L, W, H }, board: 22, skid: 0, groups: [], net: kg, tare: 0, gross: kg, fill: 0, cog: { x: 0, y: 0, z: H / 2 }, stack: true, rotate: true }) as unknown as Crate;
const metres = (cs: Crate[], s: Settings) => loadCrates(cs, tr40, s).loads.reduce((a, l) => a + l.length, 0) / 1000;

function run(label: string, base: Settings) {
  const t = { boxes: 0, vol: 0, inside: 0, gasket: 0, plBoxes: 0, plVol: 0, m: 0, plM: 0, dense: 0, densest: 0, mountains: 0, score: 0, sq: 0, sqNested: 0, multi: 0, sizesMulti: 0, spread: [] as number[] };
  for (const o of orders) {
    const s = { ...base, crateSizes: boxSizes(train.filter((x) => x.prn !== o.prn)) };
    const { lines } = orderLines(o);
    const crates = cratesFor(lines, s);
    const sc = scoreOrder(o, s);
    t.score += sc.score;
    t.boxes += crates.length;
    t.vol += crates.reduce((a, c) => a + c.outer.L * c.outer.W * c.outer.H, 0) / 1e9;
    t.inside += crates.reduce((a, c) => a + c.inner.L * c.inner.W * c.inner.H, 0) / 1e9;
    t.gasket += crates.reduce((a, c) => a + c.groups.reduce((b, pg) => b + pg.group.side ** 2 * pg.group.h, 0), 0) / 1e9;
    const piles = makePiles(lines, s), groups = nest(piles, s);
    t.sq += piles.reduce((a, p) => a + p.od * p.od, 0); t.sqNested += groups.reduce((a, g) => a + g.side * g.side, 0);
    for (const c of crates) {
      const d = c.gross / ((c.outer.L * c.outer.W * c.outer.H) / 1e9);
      t.densest = Math.max(t.densest, d);
      if (d > 1000.5) t.dense++;
      for (const pg of c.groups) {
        if (pg.z < 1e-6) continue;
        const cx = pg.x + pg.group.side / 2, cy = pg.y + pg.group.side / 2;
        const under = c.groups.find((q) => Math.abs(q.z + q.group.h - pg.z) < 0.5 && q.x <= pg.x + 0.5 && q.y <= pg.y + 0.5 && q.x + q.group.side >= pg.x + pg.group.side - 0.5 && q.y + q.group.side >= pg.y + pg.group.side - 0.5);
        const grid = under && Math.floor((under.group.side + (base.sizeGap ?? base.pile)) / (pg.group.side + (base.sizeGap ?? base.pile)) + 1e-9) >= 2;
        if (under && !grid && pg.group.side < 0.8 * under.group.side && Math.abs(under.x + under.group.side / 2 - cx) < 1 && Math.abs(under.y + under.group.side / 2 - cy) < 1) t.mountains++;
      }
    }
    if (crates.length > 1) {
      t.multi++;
      t.sizesMulti += new Set(crates.map((c) => c.name)).size;
      const net = crates.map((c) => c.net);
      t.spread.push(Math.max(...net) / Math.max(1e-9, Math.min(...net)));
    }
    t.m += metres(crates, s);
    // the works' own boxes, on the same trailer
    const pl = o.boxes.filter((b) => b.L > 0).map((b, i) => fake(`${o.prn}-${i}`, Math.max(b.L, b.B) * IN, Math.min(b.L, b.B) * IN, b.H * IN, b.kg ?? 50));
    t.plBoxes += sc.realBoxes; t.plVol += sc.realVol * IN ** 3 / 1e9; t.plM += metres(pl, s);
  }
  const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
  console.log(`\n${label}`);
  console.log(`  tier 1 nesting : floor area saved by nesting ${(100 * (1 - t.sqNested / t.sq)).toFixed(1)}%`);
  console.log(`  tier 2 crates  : ${t.boxes} crates (PL ${t.plBoxes}) · outside volume ${t.vol.toFixed(1)} m³ (PL ${t.plVol.toFixed(1)}, ${((100 * (t.vol - t.plVol)) / t.plVol).toFixed(0)}%) · fill ${(100 * t.gasket / t.inside).toFixed(1)}% of inside volume`);
  console.log(`  tier 3 deck    : ${t.m.toFixed(1)} loading metres on a 40 ft trailer (PL boxes ${t.plM.toFixed(1)}, ${((100 * (t.m - t.plM)) / t.plM).toFixed(0)}%)`);
  console.log(`  rules          : densest ${t.densest.toFixed(0)} kg/m³, ${t.dense} crates over 1000 · ${t.mountains} small-on-big centred placements ("mountains")`);
  console.log(`  uniformity     : ${t.multi} multi-crate orders, ${(t.sizesMulti / Math.max(1, t.multi)).toFixed(2)} sizes per order, median heaviest/lightest crate ${med(t.spread).toFixed(2)}×`);
  console.log(`  match vs PL    : ${(t.score / orders.length).toFixed(1)}`);
}
const t0 = Date.now(); run('BEFORE (previous defaults)', OLD); console.log(`  (${Date.now() - t0} ms)`);
const t1 = Date.now(); run('AFTER (compaction rules)', NEW); console.log(`  (${Date.now() - t1} ms)`);
