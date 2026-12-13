import type { Crate } from '../model/types';

/**
 * The column a square of a crate stands in: the square and every square above or below it with its middle over
 * the other's footprint, followed up and down (so a grid of small squares on a big one goes with it), as indices into
 * `crate.groups`, bottom up. Squares beside the column, however close, are not in it, nor squares on a plywood deck
 * over it (a layer of its own).
 */
export function columnOf(c: Crate, i: number): number[] {
  const g = c.groups;
  if (!g[i]) return [];
  // the middle of one over the other's footprint (a square resting across two others, as a packer may put it in a
  // tight box, does not join them into one column)
  const over = (a: number, b: number) => {
    const cx = g[a].x + g[a].group.side / 2;
    const cy = g[a].y + g[a].group.side / 2;
    return cx > g[b].x + 1 && cx < g[b].x + g[b].group.side - 1 && cy > g[b].y + 1 && cy < g[b].y + g[b].group.side - 1;
  };
  const overlap = (a: number, b: number) => over(a, b) || over(b, a);
  // (a plywood deck between two squares parts them: each stands on its own floor)
  const decked = (a: number, b: number) => {
    const [lo, hi] = g[a].z < g[b].z ? [g[a], g[b]] : [g[b], g[a]];
    return !!c.decks?.some((d) => d.z >= lo.z + lo.group.h - 1e-6 && d.z + d.thk <= hi.z + 1e-6);
  };
  const inCol = new Set([i]);
  for (let grew = true; grew; ) {
    grew = false;
    for (let k = 0; k < g.length; k++) {
      if (inCol.has(k)) continue;
      // one stands on the other: their footprints overlap and they are at different heights
      if ([...inCol].some((j) => overlap(j, k) && Math.abs(g[j].z - g[k].z) > 1e-6 && !decked(j, k))) {
        inCol.add(k);
        grew = true;
      }
    }
  }
  return [...inCol].sort((a, b) => g[a].z - g[b].z || a - b);
}

/** Every column of a crate (each bottom up), in the order of their first squares: the crate's stacks as a packer sees them. */
export function columnsOf(c: Crate): number[][] {
  const seen = new Set<number>();
  const out: number[][] = [];
  for (let i = 0; i < c.groups.length; i++) {
    if (seen.has(i)) continue;
    const col = columnOf(c, i);
    for (const j of col) seen.add(j);
    out.push(col);
  }
  return out;
}
