import { useCallback, useEffect, useRef, useState } from 'react';
import type { Line, Plan, Settings } from '../model/types';
import type { DeepProgress } from '../pack/tubes';
import PlanWorker from '../pack/worker?worker&inline';

export interface DeepState {
  running: boolean;
  /** When it was started (ms, the page's clock). */
  since: number;
  /** Seconds asked for. */
  sec: number;
  progress: DeepProgress | null;
  /** The deep search's plan, once it is done (null: not run, running, or stopped). */
  plan: Plan | null;
  error: string | null;
}
const IDLE: DeepState = { running: false, since: 0, sec: 0, progress: null, plan: null, error: null };

/**
 * The deep search, on demand, in a worker of its own: started for so many seconds, telling how it goes as it goes.
 * Stopping drops it (the quick plan stays). New lines or settings drop it too: it was for the old ones.
 */
export function useDeepPlan(lines: Line[] | null, settings: Settings) {
  const [state, setState] = useState<DeepState>(IDLE);
  const worker = useRef<Worker | null>(null);
  const halt = () => {
    worker.current?.terminate();
    worker.current = null;
  };
  useEffect(() => {
    halt();
    setState(IDLE);
  }, [lines, settings]);
  useEffect(() => halt, []);

  const start = useCallback(
    (sec: number) => {
      if (!lines || !lines.length) return;
      halt();
      let w: Worker;
      try {
        w = new PlanWorker();
      } catch {
        setState({ ...IDLE, error: 'This browser cannot run the deep search (no workers).' });
        return;
      }
      worker.current = w;
      setState({ running: true, since: Date.now(), sec, progress: null, plan: null, error: null });
      w.onmessage = (e: MessageEvent<{ id: number; progress?: DeepProgress; plan?: Plan; error?: string }>) => {
        if (worker.current !== w) return;
        if (e.data.progress) setState((s) => ({ ...s, progress: e.data.progress! }));
        else {
          setState((s) => ({ ...s, running: false, plan: e.data.plan ?? null, error: e.data.error ?? null }));
          halt();
        }
      };
      w.onerror = (e) => {
        e.preventDefault();
        if (worker.current !== w) return;
        setState((s) => ({ ...s, running: false, error: e.message || 'The deep search stopped.' }));
        halt();
      };
      w.postMessage({ id: 1, lines, settings, deep: sec });
    },
    [lines, settings],
  );
  const stop = useCallback(() => {
    halt();
    setState(IDLE);
  }, []);
  return { ...state, start, stop };
}

/** Planned gaskets standing in a bore. */
export const nestedIn = (p: Plan) => p.crates.reduce((a, c) => a + c.groups.reduce((x, g) => x + g.group.piles.reduce((y, q) => y + (q.depth > 0 ? q.n : 0), 0), 0), 0);
export const m3Of = (p: Plan) => p.crates.reduce((a, c) => a + (c.outer.L * c.outer.W * c.outer.H) / 1e9, 0);
/** a better than b: fewer crates; then more nested; then less volume. */
export const betterPlan = (a: Plan, b: Plan) => {
  if (a.crates.length !== b.crates.length) return a.crates.length < b.crates.length;
  const na = nestedIn(a);
  const nb = nestedIn(b);
  if (na !== nb) return na > nb;
  return m3Of(a) < m3Of(b) - 1e-6;
};
