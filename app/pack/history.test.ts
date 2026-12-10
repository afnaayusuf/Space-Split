import { describe, expect, it } from 'vitest';
import { CRATE_SIZES, DEFAULTS } from '../model/presets';
import type { Settings } from '../model/types';
import { boxSizes, orderLines, report, scoreAsNew, scoreSet, type Order } from './history';
import { makePlan } from './plan';
import data from './history.json';

/**
 * The planner against the works' own packing history: 85 orders as they were
 * really packed (the signed packing check lists). Of the first 25, every fifth
 * order with boxes is held out as the test set; of the 60 that came after, every
 * third. The test orders are never used for tuning, so their score is how the
 * planner does on orders it was not tuned on.
 *
 * With standard sizes every order is scored as a new one would be: the list is
 * the box sizes of the train orders (the other train orders, for a train order),
 * so an order finds its own box only if another order used the same size.
 * The floors below are the scores the shipped defaults reach, less a point: a
 * change that packs further from the works' practice fails here.
 */
const orders = data as unknown as Order[];
const usable = orders.filter((o) => o.split !== 'excluded');
const train = orders.filter((o) => o.split === 'train');
const test = orders.filter((o) => o.split === 'test');
const MADE: Settings = { ...DEFAULTS, useSizes: false };

/** The top of each column of a crate: every square on the floor, with what stands on it. */
const columnTops = (c: { groups: { group: { side: number; h: number }; x: number; y: number; z: number }[] }) =>
  c.groups
    .filter((f) => f.z < 1e-6)
    .map((f) => Math.max(f.z + f.group.h, ...c.groups.filter((g) => g.z > 1e-6 && g.x >= f.x - 1 && g.y >= f.y - 1 && g.x + g.group.side <= f.x + f.group.side + 1 && g.y + g.group.side <= f.y + f.group.side + 1).map((g) => g.z + g.group.h)));

describe("the works' packing history", () => {
  it('holds a set of orders out for testing', () => {
    expect(orders).toHaveLength(85);
    const first = usable.filter((o) => o.prn <= '261000030');
    const later = usable.filter((o) => o.prn > '261000030');
    expect(first.filter((o) => o.split === 'test').map((o) => o.prn)).toEqual(first.filter((_, i) => i % 5 === 2).map((o) => o.prn));
    expect(later.filter((o) => o.split === 'test').map((o) => o.prn)).toEqual(later.filter((_, i) => i % 3 === 1).map((o) => o.prn));
    expect(test).toHaveLength(25);
    expect(train).toHaveLength(58);
  });

  it('reads every line but a few beyond its tables', () => {
    const unread = usable.flatMap((o) => orderLines(o).unread);
    // R61 and R96 rings, Series B spiral wound over 36", a rope; and three struck-out lines of partial shipments (quantity 0)
    expect(unread.length).toBeLessThanOrEqual(9);
  });

  it('ships every box size of the history as the standard sizes', () => {
    expect(CRATE_SIZES).toEqual(boxSizes(usable));
  });

  it('lays every crate out level: no column sticking up above the rest', () => {
    const asNew = (o: Order) => ({ ...DEFAULTS, crateSizes: boxSizes(train.filter((x) => x.prn !== o.prn)) });
    // 261000055: in every crate, from 775 mm squares down to 48 mm, no column more than 15 % above the middle one
    const o = usable.find((x) => x.prn === '261000055')!;
    for (const crate of makePlan(orderLines(o).lines, asNew(o)).crates) {
      const tops = columnTops(crate).sort((a, b) => a - b);
      expect(tops[tops.length - 1] / tops[Math.floor(tops.length / 2)], crate.name).toBeLessThan(1.15);
    }
    // across the history, a column more than 25 % above its crate's median only where there is too little to level
    // (one or two pieces a line, or a few pieces of many sizes beside a full column): 1 crate of 132
    let sticking = 0;
    for (const x of usable)
      for (const c of makePlan(orderLines(x).lines, asNew(x)).crates) {
        const t = columnTops(c).sort((a, b) => a - b);
        if (t.length > 1 && t[t.length - 1] > t[Math.floor(t.length / 2)] * 1.25 && t[t.length - 1] > t[Math.floor(t.length / 2)] + 15) sticking++;
      }
    expect(sticking).toBeLessThanOrEqual(2);
  });

  it('makes crates to measure close to the works', () => {
    const tr = scoreSet(train, MADE);
    const te = scoreSet(test, MADE);
    console.log(report('made to measure, train', tr));
    console.log(report('made to measure, test (held out)', te));
    expect(tr.score).toBeGreaterThanOrEqual(FLOOR.madeTrain);
    expect(te.score).toBeGreaterThanOrEqual(FLOOR.madeTest);
  });

  it("picks the works' standard sizes close to the boxes really used, as for new orders", () => {
    const tr = scoreAsNew(train, train, DEFAULTS);
    const te = scoreAsNew(test, train, DEFAULTS);
    console.log(report('standard sizes, train (each as new)', tr));
    console.log(report('standard sizes, test (held out; train sizes only)', te));
    expect(tr.score).toBeGreaterThanOrEqual(FLOOR.sizesTrain);
    expect(te.score).toBeGreaterThanOrEqual(FLOOR.sizesTest);
  });
});

// the shipped defaults reached (compaction rules: nesting from 6", 1 t/m³, no mountains, uniform crates):
// made to measure 33.8 train / 31.7 test; standard sizes 39.7 / 42.9 (crates laid out level over the floor)
// (lower since the works' spacing rules, 50 mm to the walls and round a nested gasket, no small gasket nested, no
// small stack on a bigger one and none of different sizes on each other under 7", only stacked on its own size or
// inside: from 32.8 / 30.7 / 38.7 / 41.9. The packing lists were packed closer than that, small on big.)
const FLOOR = { madeTrain: 23.4, madeTest: 29.0, sizesTrain: 28.7, sizesTest: 36.5 };
