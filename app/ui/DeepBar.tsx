import { useEffect, useState } from 'react';
import type { Plan } from '../model/types';
import type { DeepState } from '../state/useDeepPlan';
import { betterPlan, m3Of, nestedIn } from '../state/useDeepPlan';
import { n0, plural } from './format';
import { Icon } from './icons';

const TIMES = [
  { sec: 60, label: '1 min' },
  { sec: 180, label: '3 min' },
  { sec: 600, label: '10 min' },
  { sec: 1800, label: '30 min' },
];
const PHASE: Record<string, string> = {
  nesting: 'Trying every way of nesting',
  tree: 'Searching the crate tree',
  improving: 'Improving the best plan',
  tidying: 'Going over the crates as a packer would',
  done: 'Finishing',
};
const mmss = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const m3 = (v: number) => `${v.toFixed(2)} m³`;

/**
 * The deep search, on request: for as long as asked, every way of nesting the order and a tree of ways to crate it,
 * every rule kept; the best plan so far against the fewest crates any plan can have. When it is done its plan, if
 * better, is the plan shown; the quick one is a click away.
 */
export function DeepBar({ quick, deep, using, onStart, onStop, onQuick }: { quick: Plan; deep: DeepState; using: boolean; onStart: (sec: number) => void; onStop: () => void; onQuick: () => void }) {
  const [sec, setSec] = useState(180);
  // (the clock: from the press of the button, ticking while it runs)
  const [, tick] = useState(0);
  useEffect(() => {
    if (!deep.running) return;
    const t = setInterval(() => tick((x) => x + 1), 500);
    return () => clearInterval(t);
  }, [deep.running]);
  const p = deep.progress;
  if (deep.running) {
    const ms = Date.now() - deep.since;
    const share = Math.min(1, ms / (deep.sec * 1000));
    return (
      <div className="deep-bar is-running" role="status" aria-live="polite">
        <div className="deep-main">
          <b>{p ? PHASE[p.phase] : 'Starting the deep search'}…</b>
          <span className="deep-meter" aria-hidden="true">
            <span style={{ width: `${(share * 100).toFixed(1)}%` }} />
          </span>
          <span className="deep-time">
            {mmss(ms)} of {mmss(deep.sec * 1000)}
          </span>
          <button type="button" className="btn deep-stop" onClick={onStop}>
            Stop
          </button>
        </div>
        <div className="deep-facts">
          {p?.crates != null && (
            <span>
              Best so far <b>{plural(p.crates, 'crate')}</b> · {m3(p.m3 ?? 0)} · {n0(p.nested ?? 0)} nested
            </span>
          )}
          {p && <span>No plan can have fewer than {plural(p.bound, 'crate')}</span>}
          {p && p.of > 0 && (
            <span>
              {n0(p.tried)} of {n0(p.of)} ways of nesting · {n0(p.nodes)} branches
            </span>
          )}
        </div>
      </div>
    );
  }
  if (deep.plan) {
    const better = betterPlan(deep.plan, quick);
    const d = deep.plan;
    const proven = p && d.crates.length <= p.bound;
    return (
      <div className={`deep-bar${better ? ' is-better' : ''}`} role="status">
        <Icon name={better ? 'stack' : 'list'} size={18} />
        <div className="deep-main">
          {better ? (
            <span>
              <b>Deep search: {plural(d.crates.length, 'crate')}</b>, {m3(m3Of(d))}, {n0(nestedIn(d))} nested — the quick plan: {plural(quick.crates.length, 'crate')}, {m3(m3Of(quick))}, {n0(nestedIn(quick))} nested.
              {proven ? ' No plan can have fewer crates.' : ''}
            </span>
          ) : (
            <span>
              <b>The deep search found nothing better</b> than the quick plan ({plural(quick.crates.length, 'crate')}, {m3(m3Of(quick))}).
              {proven ? ' No plan can have fewer crates.' : ''}
            </span>
          )}
        </div>
        {better && (
          <button type="button" className="btn" onClick={onQuick}>
            {using ? 'Show the quick plan' : 'Show the deep plan'}
          </button>
        )}
        <button type="button" className="btn" onClick={() => onStart(sec)}>
          Search again
        </button>
      </div>
    );
  }
  return (
    <div className="deep-bar">
      <div className="deep-main">
        <span>
          {deep.error ? <b>{deep.error} </b> : null}Quick plan: <b>{plural(quick.crates.length, 'crate')}</b>, {m3(m3Of(quick))}. A deeper search tries every way of nesting and a tree of ways to crate, every rule kept.
        </span>
      </div>
      <label className="deep-pick">
        <span className="sr-only">Search for</span>
        <select value={sec} onChange={(e) => setSec(Number(e.target.value))}>
          {TIMES.map((t) => (
            <option key={t.sec} value={t.sec}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="btn primary" onClick={() => onStart(sec)}>
        Search deeper
      </button>
    </div>
  );
}
