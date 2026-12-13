import { describe, expect, it } from 'vitest';
import { CRATE_SIZES, DEFAULTS } from '../model/presets';
import type { Settings } from '../model/types';
import { boxSizes, orderLines, report, scoreAsNew, scoreSet, type Order } from './history';
import { makePlan } from './plan';
import data from './history.json';

/**
 * The planner against the works' own packing history: 134 orders as they were
 * really packed (the signed packing check lists). Of the first 25, every fifth
 * order with boxes is held out as the test set; of the 109 that came after, every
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

describe("the works' packing history", () => {
  it('holds a set of orders out for testing', () => {
    expect(orders).toHaveLength(134);
    const first = usable.filter((o) => o.prn <= '261000030');
    const later = usable.filter((o) => o.prn > '261000030');
    expect(first.filter((o) => o.split === 'test').map((o) => o.prn)).toEqual(first.filter((_, i) => i % 5 === 2).map((o) => o.prn));
    expect(later.filter((o) => o.split === 'test').map((o) => o.prn)).toEqual(later.filter((_, i) => i % 3 === 1).map((o) => o.prn));
    expect(test).toHaveLength(41);
    expect(train).toHaveLength(91);
  });

  it('reads every line but a few beyond its tables', () => {
    const unread = usable.flatMap((o) => orderLines(o).unread);
    // Series B spiral wound over 36" (6), 64" and 70" full-face sheet gaskets (2), a set of studs and nuts; and the
    // struck-out lines of partial shipments (quantity 0: 14)
    expect(unread.length).toBeLessThanOrEqual(23);
  });

  it('ships every box size of the history as the standard sizes', () => {
    expect(CRATE_SIZES).toEqual(boxSizes(usable));
  });

  it('keeps each gasket in as few stacks as its crate is high for', () => {
    const asNew = (o: Order) => ({ ...DEFAULTS, crateSizes: boxSizes(train.filter((x) => x.prn !== o.prn)) });
    // across the history: the stacks (columns) each gasket size stands in, crate by crate, against the fewest its
    // height there needs. More only where lines of one size carry different rings nested in them, or the crate kept
    // its first layout.
    let sizes = 0;
    let over = 0;
    for (const x of usable)
      for (const c of makePlan(orderLines(x).lines, asNew(x)).crates) {
        if (!c.standard) continue;
        const room = c.inner.H - (DEFAULTS.sizeTop ?? DEFAULTS.top);
        const bySize = new Map<string, { places: Set<string>; h: number; n: number; body: number; od: number }>();
        for (const g of c.groups) {
          // (the tube engine spreads a size with a bore over more stacks when their bores take more: only the stacks
          // with nothing nested in them are counted)
          if (g.group.tubes && g.group.piles.some((p) => p.depth > 0)) continue;
          // (the tube engine: each size of a stack, a smaller one on a bigger one counted with its own size)
          for (const p of g.group.tubes ? g.group.piles : [g.group.piles[0]]) {
            const k = `${p.od.toFixed(1)}x${p.bore.toFixed(1)}`;
            const e = bySize.get(k) ?? { places: new Set<string>(), h: 0, n: 0, body: 0, od: p.od };
            e.places.add(`${Math.round(g.x)},${Math.round(g.y)}`);
            if (g.group.tubes) {
              e.n += p.n;
              e.body = Math.max(e.body, p.body ?? p.thk);
            } else e.h += g.group.h;
            bySize.set(k, e);
          }
        }
        // (the tube engine: the most of a size a stack takes under the lid, on its cardboard sheets, and no taller than
        // `stackSlim` times its width)
        const every = Math.max(1, Math.round(DEFAULTS.sheetEvery ?? 1));
        const mostUnder = (body: number, od: number) => {
          const top = Math.min(room, (DEFAULTS.stackSlim ?? 0) > 0 ? DEFAULTS.stackSlim! * od : Infinity);
          let n = Math.floor(top / (body + DEFAULTS.sheet / every));
          while (n > 0 && n * body + Math.ceil(n / every) * DEFAULTS.sheet > top + 1e-6) n--;
          return Math.max(1, n);
        };
        for (const e of bySize.values()) {
          sizes++;
          const need = e.n ? Math.ceil(e.n / mostUnder(e.body, e.od)) : Math.ceil(e.h / room - 1e-9);
          if (e.places.size > need) over++;
        }
      }
    console.log(`gasket sizes in crates: ${sizes}; standing in more stacks than their height needs: ${over}`);
    expect(over / sizes).toBeLessThan(0.05);
    // (every order of the history planned, each searched for fewer crates: a minute or two)
  }, 300000);

  it('makes crates to measure close to the works', () => {
    const tr = scoreSet(train, MADE);
    const te = scoreSet(test, MADE);
    console.log(report('made to measure, train', tr));
    console.log(report('made to measure, test (held out)', te));
    expect(tr.score).toBeGreaterThanOrEqual(FLOOR.madeTrain);
    expect(te.score).toBeGreaterThanOrEqual(FLOOR.madeTest);
  });

  it("picks the works' standard sizes close to the boxes really used, as for new orders", () => {
    // (picking from the works' sizes: the list only, not free sizes within its range)
    const LISTED = { ...DEFAULTS, freeSizes: false };
    const tr = scoreAsNew(train, train, LISTED);
    const te = scoreAsNew(test, train, LISTED);
    console.log(report('standard sizes, train (each as new)', tr));
    console.log(report('standard sizes, test (held out; train sizes only)', te));
    expect(tr.score).toBeGreaterThanOrEqual(FLOOR.sizesTrain);
    expect(te.score).toBeGreaterThanOrEqual(FLOOR.sizesTest);
    // (every order planned twice, each searched for fewer crates: a minute or two)
  }, 300000);
});

// the shipped defaults reached (compaction rules: nesting from 6", 1 t/m³, no mountains, uniform crates):
// made to measure 33.8 train / 31.7 test; standard sizes 39.7 / 42.9 (crates laid out level over the floor)
// (lower since the works' spacing rules, 50 mm to the walls and round a nested gasket, no small gasket nested, and no
// gaskets of different sizes on each other, only stacked on their own size or inside: from 32.8 / 30.7 / 38.7 / 41.9.
// The packing lists were packed closer than that, different sizes on each other. Fewest crates first, since, and the
// whole order nested before it is crated, pack fewer boxes than the works did, so fewer of theirs find a partner; and
// fewer again with a size's lines nested one on another in one bore, and big bores kept for heavy sizes: 27.9 test.
// Nesting first, always, since — host sizes spread over more stacks so more is nested — taller crates than the works'
// packed: 23.9 train, 27.0 test. With the works' newer rules — 10 mm to the walls, 3 mm cardboard under every three
// gaskets and between sizes, an inch under the lid — crates made to measure (the previous engine): 26.5 train, 26.0
// test; standard sizes, square and no wider than their biggest gasket allows, similar sizes stacked: 24.6 / 29.4.)
// With the 49 orders of December (134 in all), ring-on-ring stacking, the readings of ropes, O-rings and ring heights and
// no column over 7 times its width: made to measure 25.7 train, 27.8 test; standard sizes 27.6 / 29.9.
// Crates as a packer builds them since — no more than three sizes in a stack, half a ring's width on the one under it,
// stacks of like size and level side by side, no crate of several stacks flat nor any over a foot too tall, low crates
// of one width made one crate of layers on plywood decks: standard sizes 24.8 / 24.7 (the works' own boxes were not
// built to these rules, so fewer of them match; the crates as many as before, their volume less). With the ring on the
// ring under it judged slid against its buffer, ring widths alike, 12 mm to the walls and stacks level as the tilt test
// has it (no wrap wholly over the buffer beside its stack): 23.7 / 25.3.
const FLOOR = { madeTrain: 24.7, madeTest: 26.8, sizesTrain: 22.7, sizesTest: 23.4 };
