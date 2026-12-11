import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '../model/presets';
import { orderLines } from '../pack/history';
import data from '../pack/history.json';
import { boxed, manualCrates, shares, type PlOrder } from './manual';

const orders = data as unknown as PlOrder[];
const find = (prn: string) => orders.find((o) => o.prn === prn)!;
const IN = 25.4;

describe('packing check lists, box by box', () => {
  it('shares a line spread over two boxes by the boxes’ own piece counts', () => {
    // line 44 is written "4,1": 16 in box 4 and 20 in box 1, the only line in box 1
    const { byBox } = shares(find('261000055'));
    expect(byBox.get(1)!.get(44)).toBe(20);
    expect(byBox.get(4)!.get(44)).toBe(16);
    for (const b of find('261000055').boxes) expect([...byBox.get(b.no)!.values()].reduce((a, n) => a + n, 0)).toBe(b.pcs);
  });

  it('puts what a check list typed into box 1 into the boxes no line names, as their piece counts say', () => {
    // both lines typed "1"; the annexure has box 1 of 11 and boxes 2 and 3 of 20 each
    const { byBox } = shares(find('261000015'));
    expect([...byBox.get(1)!.values()]).toEqual([11]);
    expect([...byBox.get(2)!.values()]).toEqual([20]);
    expect([...byBox.get(3)!.values()]).toEqual([20]);
  });

  it('gives every order one crate to a box, at the box’s size, with every piece it can read in it', { timeout: 120000 }, () => {
    for (const o of orders) {
      if (!boxed(o).length) continue;
      const good = orderLines(o).lines;
      const { crates } = manualCrates(o, good, DEFAULTS, 2400);
      expect(crates.map((c) => c.no)).toEqual([...boxed(o)].sort((a, b) => a.no - b.no).map((b) => b.no));
      const { byBox } = shares(o);
      for (const c of crates) {
        const box = o.boxes.find((b) => b.no === c.no)!;
        expect(c.outer.L).toBeCloseTo(box.L * IN, 3);
        expect(c.outer.W).toBeCloseTo(box.B * IN, 3);
        expect(c.outer.H).toBeCloseTo(box.H * IN, 3);
        const want = [...byBox.get(box.no)!].reduce((a, [sl, n]) => a + (good.some((g) => g.sl === String(sl) && g.od > 0) ? n : 0), 0);
        const drawn = c.groups.reduce((a, g) => a + g.group.piles.reduce((x, p) => x + p.n, 0), 0);
        expect(drawn, `PRN ${o.prn} box ${box.no}`).toBe(want);
        // on its floor, inside its walls
        for (const g of c.groups) {
          expect(g.x).toBeGreaterThanOrEqual(-1e-6);
          expect(g.y).toBeGreaterThanOrEqual(-1e-6);
          expect(g.x + g.group.side).toBeLessThanOrEqual(c.inner.L + 1e-6);
          expect(g.y + g.group.side).toBeLessThanOrEqual(c.inner.W + 1e-6);
        }
        if (box.kg && box.kg >= c.net) expect(c.gross).toBe(box.kg);
      }
    }
  });
});
