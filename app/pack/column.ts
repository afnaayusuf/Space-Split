import type { Crate } from '../model/types';

/**
 * The column a square of a crate stands in: the square and every square above or below it whose footprint
 * overlaps it, followed up and down (so a grid of small squares on a big one goes with it), as indices into
 * `crate.groups`, bottom up. Squares beside the column, however close, are not in it.
 */
export function columnOf(c: Crate, i: number): number[] {
  const g = c.groups;
  if (!g[i]) return [];
  const overlap = (a: number, b: number) =>
    g[a].x < g[b].x + g[b].group.side - 1 && g[b].x < g[a].x + g[a].group.side - 1 && g[a].y < g[b].y + g[b].group.side - 1 && g[b].y < g[a].y + g[a].group.side - 1;
  const inCol = new Set([i]);
  for (let grew = true; grew; ) {
    grew = false;
    for (let k = 0; k < g.length; k++) {
      if (inCol.has(k)) continue;
      // one stands on the other: their footprints overlap and they are at different heights
      if ([...inCol].some((j) => overlap(j, k) && Math.abs(g[j].z - g[k].z) > 1e-6)) {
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
