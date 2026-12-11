import type { Plan } from '../model/types';
import { n0, n1, n2, plural } from '../ui/format';
import { Icon } from '../ui/icons';
import { boxed, type PlOrder } from './manual';

export type Side = 'pl' | 'sim';
interface Planned {
  plan: Plan | null;
  busy: boolean;
  error: string | null;
}

const volume = (p: Plan) => p.crates.reduce((a, c) => a + (c.outer.L * c.outer.W * c.outer.H) / 1e9, 0);
const metres = (p: Plan) => p.loads.reduce((a, l) => a + l.length, 0) / 1000;

/** One side's figures: boxes, their volume, their weight, the vehicles they need. */
function figures(p: Plan, word: string, words: string) {
  const v = volume(p);
  return `${plural(p.crates.length, word, words)} · ${v < 10 ? n2(v) : n1(v)} m³ · ${n0(p.gross)} kg · ${plural(p.loads.length, 'vehicle')}, ${n1(metres(p))} m of deck`;
}
const signed = (v: number, unit = '') => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v)}${unit}`;

/**
 * The comparison build's bar: which order (from the works' packing check lists), and which side of it — the boxes as
 * the works packed them, or the crates the planner makes of the same lines — with each side's figures, so the two can
 * be flicked between with the view held where it is.
 */
export function CompareBar({
  orders,
  order,
  onOrder,
  side,
  onSide,
  pl,
  sim,
}: {
  orders: PlOrder[];
  order: PlOrder;
  onOrder: (prn: string) => void;
  side: Side;
  onSide: (s: Side) => void;
  pl: Planned;
  sim: Planned;
}) {
  const at = orders.findIndex((o) => o.prn === order.prn);
  const step = (d: number) => onOrder(orders[(at + d + orders.length) % orders.length].prn);
  const status = (x: Planned, word: string, words: string) => (x.error ? `Stopped: ${x.error}` : x.plan ? figures(x.plan, word, words) : 'Working it out…');
  let diff = '';
  if (pl.plan && sim.plan && pl.plan.crates.length) {
    const dv = volume(sim.plan) / Math.max(volume(pl.plan), 1e-9) - 1;
    const dn = sim.plan.crates.length - pl.plan.crates.length;
    diff = `${signed(dn)} ${Math.abs(dn) === 1 ? 'crate' : 'crates'}, ${signed(Math.round(dv * 100), ' %')} volume`;
  }
  const none = !boxed(order).length ? `No boxes on the check list${order.why ? `: ${order.why.replace(/^No box:\s*/i, '')}` : ''}` : !order.lines.length ? 'No lines on the check list' : '';
  return (
    <div className="compare-bar">
      <div className="cmp-pick">
        <button type="button" className="round small" aria-label="Previous PRN" title="Previous PRN ( [ )" onClick={() => step(-1)}>
          <Icon name="prev" size={18} />
        </button>
        <label className="cmp-select">
          <span className="sr-only">PRN</span>
          <select value={order.prn} onChange={(e) => onOrder(e.target.value)}>
            {orders.map((o) => (
              <option key={o.prn} value={o.prn}>
                PRN {o.prn} · {boxed(o).length ? plural(boxed(o).length, 'box', 'boxes') : 'no box'}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="round small" aria-label="Next PRN" title="Next PRN ( ] )" onClick={() => step(1)}>
          <Icon name="next" size={18} />
        </button>
        <span className="cmp-count">
          {at + 1} of {orders.length}
        </span>
      </div>
      <div className="cmp-sides" role="tablist" aria-label="Packing list or simulator">
        <button type="button" role="tab" aria-selected={side === 'pl'} className={`cmp-side${side === 'pl' ? ' is-on' : ''}`} onClick={() => onSide('pl')} title="As the works packed it (V)">
          <span className="cmp-label">
            Packing list <span className="cmp-sub">as the works packed it</span>
          </span>
          <span className="cmp-stats">{none || status(pl, 'box', 'boxes')}</span>
        </button>
        <button type="button" role="tab" aria-selected={side === 'sim'} className={`cmp-side${side === 'sim' ? ' is-on' : ''}`} onClick={() => onSide('sim')} title="As the planner packs it (V)">
          <span className="cmp-label">
            Simulator <span className="cmp-sub">{diff ? `${diff} against the list` : 'the planner, same lines'}</span>
          </span>
          <span className="cmp-stats">{!order.lines.length ? 'No lines to plan' : status(sim, 'crate', 'crates')}</span>
        </button>
      </div>
    </div>
  );
}
