/// <reference lib="webworker" />
import type { Line, Settings } from '../model/types';
import { manualPlan, type PlOrder } from '../compare/manual';
import { makePlan } from './plan';
import { deepProgress } from './tubes';

// Plans off the page's thread, so a PRN of thousands of lines never freezes the screen. With a packing check list:
// the crates as the works packed them, the check list's boxes. With `deep` (seconds): the deep search, telling the page
// how it goes as it goes.
self.onmessage = (e: MessageEvent<{ id: number; lines: Line[]; settings: Settings; pl?: PlOrder; deep?: number }>) => {
  const { id, lines, settings, pl, deep } = e.data;
  const post = (m: unknown) => (self as unknown as Worker).postMessage(m);
  try {
    if (deep) {
      deepProgress.on = (progress) => post({ id, progress });
      post({ id, plan: makePlan(lines, { ...settings, tubes: true, deep: true, searchSec: deep }) });
    } else post({ id, plan: pl ? manualPlan(pl, lines, settings) : makePlan(lines, settings) });
  } catch (err) {
    post({ id, error: err instanceof Error ? err.message : String(err) });
  } finally {
    deepProgress.on = null;
  }
};
