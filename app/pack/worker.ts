/// <reference lib="webworker" />
import type { Line, Settings } from '../model/types';
import { manualPlan, type PlOrder } from '../compare/manual';
import { makePlan } from './plan';

// Plans off the page's thread, so a PRN of thousands of lines never freezes the screen. With a packing check list:
// the crates as the works packed them, the check list's boxes.
self.onmessage = (e: MessageEvent<{ id: number; lines: Line[]; settings: Settings; pl?: PlOrder }>) => {
  const { id, lines, settings, pl } = e.data;
  try {
    (self as unknown as Worker).postMessage({ id, plan: pl ? manualPlan(pl, lines, settings) : makePlan(lines, settings) });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
