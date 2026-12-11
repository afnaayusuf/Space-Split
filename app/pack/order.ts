import type { Crate, Pile, Settings } from '../model/types';
import { packOrder as packPrevious } from './sizes';
import { packTubes } from './tubes';

/**
 * The crates of an order. From the standard sizes, by the tube engine (`tubes`, on): every stack on its own cardboard
 * cut round its bore, the crates searched for the fewest. With it off — or with crates made to measure, or packed
 * square by square — the previous engine (`sizes.ts`), kept as it was.
 */
export function packOrder(piles: Pile[], s: Settings, deckW: number): Crate[] {
  if (s.tubes !== false && s.useSizes && s.crateSizes?.length && s.byHand !== false) return packTubes(piles, s, deckW, s.crateSizes);
  return packPrevious(piles, s, deckW);
}
