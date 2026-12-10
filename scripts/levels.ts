/**
 * How level and how well-floored the crates are: on 1 000 random works-like PRNs and on the packing history.
 *
 *   vite-node scripts/levels.ts [settings JSON]
 *
 * Per crate: the columns (squares standing on one floor cell, one on another) and their tops. "Sticks up": a
 * column more than 25 % (and 15 mm) above the crate's median column top. "Floor": the share of the floor under squares.
 */
import { DEFAULTS } from '../app/model/presets';
import type { Crate, Line, Settings } from '../app/model/types';
import data from '../app/pack/history.json';
import { boxSizes, orderLines, type Order } from '../app/pack/history';
import { makePlan } from '../app/pack/plan';

const over = JSON.parse(process.argv[2] ?? '{}') as Partial<Settings>;
const S: Settings = { ...DEFAULTS, ...over };
const L = (id: string, od: number, bore: number, qty: number, kg: number, size: number): Line => ({ id, sl: id, code: id, description: id, family: 'SPW', od, bore, thk: 4.5, qty, kg, material: '', sizeFrom: 'table', weightFrom: 'table', size }) as Line;
const SPW: [number, number, number, number][] = [[0.5, 54, 14, 0.05], [1, 73, 27, 0.08], [2, 111, 56, 0.16], [3, 149, 81, 0.27], [4, 194, 103, 0.45], [6, 251, 157, 0.65], [8, 308, 216, 0.8], [10, 362, 270, 1.0], [12, 422, 324, 1.3], [16, 527, 413, 1.9], [20, 635, 508, 2.4], [24, 718, 603, 2.2], [30, 835, 762, 3.1], [36, 991, 914, 3.8], [48, 1251, 1200, 5]];

function measure(crates: Crate[], acc: { n: number; stick: number; floor: number; floorN: number; vol: number; spread: number }) {
  for (const c of crates) {
    acc.n++;
    acc.vol += (c.outer.L * c.outer.W * c.outer.H) / 1e9;
    // columns: squares on the floor, and the top of what stands on each
    const floor = c.groups.filter((g) => g.z < 1e-6);
    const tops = floor.map((f) => {
      let top = f.z + f.group.h;
      for (const g of c.groups) if (g.z > 1e-6 && g.x >= f.x - 1 && g.y >= f.y - 1 && g.x + g.group.side <= f.x + f.group.side + 1 && g.y + g.group.side <= f.y + f.group.side + 1) top = Math.max(top, g.z + g.group.h);
      return top;
    });
    const sorted = [...tops].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    if (tops.length > 1 && Math.max(...tops) > med * 1.25 && Math.max(...tops) > med + 15) acc.stick++;
    if (tops.length > 1) acc.spread += (Math.max(...tops) - Math.min(...tops)) / Math.max(...tops);
    const gap = c.standard ? (S.sizeGap ?? S.pile) : S.pile;
    const wall = c.standard ? (S.sizeGap ?? S.wall) : S.wall;
    const area = (c.inner.L - 2 * wall + gap) * (c.inner.W - 2 * wall + gap);
    acc.floor += Math.min(1, floor.reduce((a, g) => a + (g.group.side + gap) ** 2, 0) / area);
    acc.floorN++;
  }
}
const line = (label: string, a: { n: number; stick: number; floor: number; floorN: number; vol: number; spread: number }, ms: number) =>
  console.log(`${label.padEnd(20)} ${a.n} crates · ${a.vol.toFixed(1)} m³ · columns sticking up >25%: ${a.stick} crates (${((100 * a.stick) / a.n).toFixed(1)}%) · mean top spread ${((100 * a.spread) / a.n).toFixed(1)}% · floor under squares ${((100 * a.floor) / a.floorN).toFixed(1)}% · ${(ms / 1000).toFixed(1)} s`);

let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const r = { n: 0, stick: 0, floor: 0, floorN: 0, vol: 0, spread: 0 };
let t = performance.now();
for (let k = 0; k < 1000; k++) {
  const lines: Line[] = [];
  const m = 1 + Math.floor(rnd() ** 2 * 25);
  for (let i = 0; i < m; i++) {
    const [size, od, bore, kg] = SPW[Math.floor(rnd() * SPW.length)];
    lines.push(L(`l${i}`, od, bore, 1 + Math.floor(rnd() ** 2 * 120), kg, size));
  }
  measure(makePlan(lines, S).crates, r);
}
line('random 1000 PRNs', r, performance.now() - t);

const orders = (data as unknown as Order[]).filter((o) => o.split !== 'excluded');
const train = orders.filter((o) => o.split === 'train');
const h = { n: 0, stick: 0, floor: 0, floorN: 0, vol: 0, spread: 0 };
t = performance.now();
for (const o of orders) measure(makePlan(orderLines(o).lines, { ...S, crateSizes: boxSizes(train.filter((x) => x.prn !== o.prn)) }).crates, h);
line('history (83 orders)', h, performance.now() - t);
