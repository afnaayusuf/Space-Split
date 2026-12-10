import { useEffect, useMemo, useState } from 'react';
import type { Crate, Line, Plan, Settings } from '../model/types';
import type { ViewName } from '../three/stage';
import { dims, kg, n0, pct, plural } from './format';
import { Icon } from './icons';
import { columnOf } from '../pack/column';
import { classColors, marks } from './LoadView';
import { CrateStage } from './Stage3D';
import { Headroom } from './Headroom';

interface Props {
  plan: Plan;
  settings: Settings;
  lines: Map<string, Line>;
  colorOf: (line: string) => string;
  contents: (c: Crate) => { line: string; sl: string; code: string; n: number }[];
  dark: boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onSettings: (s: Settings) => void;
  busy: boolean;
}

export function CratesView(p: Props) {
  const { plan } = p;
  const [truck, setTruck] = useState<number | 'all'>('all');
  const [view, setView] = useState<ViewName>('3d');
  const [apart, setApart] = useState(false);
  /** The stack shown on its own (its index in the crate), or null. */
  const [focus, setFocus] = useState<number | null>(null);
  const colors = useMemo(() => classColors(plan), [plan]);
  const where = useMemo(() => {
    const m = new Map<string, { truck: number; step: number; on: string }>();
    for (const l of plan.loads) for (const q of l.placed) m.set(q.crate, { truck: l.no, step: q.step, on: q.on });
    return m;
  }, [plan]);
  const shown = plan.crates.filter((c) => truck === 'all' || where.get(c.id)?.truck === truck);
  const sel = plan.crates.find((c) => c.id === p.selected) ?? shown[0] ?? null;
  const items = sel ? p.contents(sel) : [];
  // a different crate, or a new plan: back to the whole crate
  useEffect(() => setFocus(null), [sel?.id, plan]);
  // the column the tapped stack stands in (it and every stack above or below it), bottom up
  const column = useMemo(() => (sel && focus !== null ? columnOf(sel, focus) : []), [sel, focus]);
  // each stack of the column with its sizes, one row per size and line
  const opened = useMemo(
    () =>
      column.map((j) => {
        const g = sel!.groups[j].group;
        const rows = new Map<string, { id: string; od: number; bore: number; line: string; n: number; stacks: number; nested: boolean }>();
        for (const q of g.piles) {
          const key = `${Math.round(q.od)}x${Math.round(q.bore)}|${q.line}`;
          const r = rows.get(key) ?? { id: `${j}|${key}`, od: q.od, bore: q.bore, line: q.line, n: 0, stacks: 0, nested: q.depth > 0 };
          r.n += q.n;
          r.stacks++;
          rows.set(key, r);
        }
        return { j, side: g.side, on: sel!.groups[j].z > 0, rows: [...rows.values()].sort((a, b) => b.od - a.od || b.n - a.n) };
      }),
    [column, sel],
  );
  const allRows = opened.flatMap((o) => o.rows);
  const sizeCount = new Set(allRows.map((r) => `${Math.round(r.od)}x${Math.round(r.bore)}`)).size;
  const order = sel ? sel.groups.map((pg, i) => ({ i, side: pg.group.side, pieces: pg.group.piles.reduce((a, q) => a + q.n, 0), lines: new Set(pg.group.piles.map((q) => q.line)).size, on: pg.z > 0 })) : [];

  return (
    <div className="cratesview">
      <aside className="rail rail-left">
        <Headroom settings={p.settings} plan={plan} busy={p.busy} onChange={p.onSettings} />
        <section className="card card-list">
          <header className="card-head">
            <h3>
              Crates <span className="muted">· {shown.length}</span>
            </h3>
          </header>
          {plan.loads.length > 1 && (
            <div className="pills pills-in">
              <button type="button" className={`pill${truck === 'all' ? ' is-on' : ''}`} onClick={() => setTruck('all')}>
                All
              </button>
              {plan.loads.map((l) => (
                <button key={l.no} type="button" className={`pill${truck === l.no ? ' is-on' : ''}`} onClick={() => setTruck(l.no)}>
                  <Icon name="truck" size={15} /> {l.no}
                </button>
              ))}
            </div>
          )}
          <ol className="crate-list">
            {shown.map((c) => (
              <li key={c.id}>
                <button type="button" className={`crate-row${sel?.id === c.id ? ' is-on' : ''}`} onClick={() => p.onSelect(c.id)}>
                  <span className="chip" style={{ background: colors.get(c.name) }} />
                  <span className="crate-no">{c.no}</span>
                  <span className="crate-meta">
                    <b>{c.name}</b>
                    <span>
                      {dims(c.outer.L, c.outer.W, c.outer.H)} · {pct(c.fill)}
                    </span>
                  </span>
                  <span className="crate-kg">{kg(c.gross)}</span>
                  {!where.has(c.id) && <span className="tag is-bad">not loaded</span>}
                </button>
              </li>
            ))}
          </ol>
        </section>
      </aside>

      <main className="stagebox">
        {sel ? (
          <CrateStage crate={sel} settings={p.settings} colorOf={p.colorOf} dark={p.dark} view={view} explode={apart && focus === null ? 1 : 0} focus={focus} onFocus={(i) => setFocus(i === focus ? null : i)}>
            <div className="stage-top">
              <div className="crate-badge">
                <span className="crate-badge-no">{sel.no}</span>
                <span>
                  <b>{sel.name}</b>
                  <span>{dims(sel.inner.L, sel.inner.W, sel.inner.H)} inside</span>
                </span>
              </div>
              {opened.length > 0 && (
                <div className="focus-bar">
                  <span>
                    <b>{opened.length > 1 ? `Column of ${opened.length} stacks` : `Stack ${focus! + 1}`}</b> · {plural(sizeCount, 'size')} · {n0(allRows.reduce((a, q) => a + q.n, 0))} pcs
                  </span>
                  <button type="button" className="btn" onClick={() => setFocus(null)}>
                    Back to the crate
                  </button>
                </div>
              )}
            </div>
            <div className="stage-tools" role="toolbar" aria-label="View">
              <button type="button" className={`round${view === '3d' ? ' is-on' : ''}`} aria-label="3D view" title="3D view" onClick={() => setView('3d')}>
                <Icon name="cube" />
              </button>
              <button type="button" className={`round${view === 'top' ? ' is-on' : ''}`} aria-label="Top view" title="Top view" onClick={() => setView('top')}>
                <Icon name="top" />
              </button>
              <button type="button" className={`round${view === 'side' ? ' is-on' : ''}`} aria-label="Side view" title="Side view" onClick={() => setView('side')}>
                <Icon name="side" />
              </button>
              <span className="tool-gap" />
              <button type="button" className={`round${apart ? ' is-on' : ''}`} aria-pressed={apart} aria-label="Pull the squares apart" title="Pull the squares apart" disabled={focus !== null} onClick={() => setApart(!apart)}>
                <Icon name="explode" />
              </button>
            </div>
          </CrateStage>
        ) : (
          <div className="stage-fallback">No crates.</div>
        )}
      </main>

      <aside className="rail rail-right">
        {sel && (
          <>
            <section className="card">
              <p className="eyebrow">Crate {sel.no}</p>
              <dl className="leaders">
                <div>
                  <dt>Inside</dt>
                  <dd>{dims(sel.inner.L, sel.inner.W, sel.inner.H)} mm</dd>
                </div>
                <div>
                  <dt>Outside</dt>
                  <dd>{dims(sel.outer.L, sel.outer.W, sel.outer.H)} mm</dd>
                </div>
                <div>
                  <dt>Gross</dt>
                  <dd>{kg(sel.gross)}</dd>
                </div>
                <div>
                  <dt>Gaskets</dt>
                  <dd>{kg(sel.net)}</dd>
                </div>
                <div>
                  <dt>Crate</dt>
                  <dd>{kg(sel.tare)}</dd>
                </div>
                <div>
                  <dt>Fill</dt>
                  <dd>{pct(sel.fill)}</dd>
                </div>
                {marks(sel) && (
                  <div>
                    <dt>Handling</dt>
                    <dd>{marks(sel)}</dd>
                  </div>
                )}
                {where.get(sel.id) && (
                  <div>
                    <dt>Vehicle · step</dt>
                    <dd>
                      {where.get(sel.id)!.truck} · {where.get(sel.id)!.step}
                    </dd>
                  </div>
                )}
              </dl>
            </section>
            {opened.length > 0 && (
              <section className="card">
                <header className="card-head">
                  <h3>
                    {opened.length > 1 ? 'Column' : `Stack ${focus! + 1}`} <span className="muted">· {opened.length > 1 ? `${plural(opened.length, 'stack')} · ` : ''}{plural(sizeCount, 'size')}</span>
                  </h3>
                </header>
                {opened.map((o) => (
                  <div key={o.j} className="column-stack">
                    {opened.length > 1 && (
                      <p className="eyebrow column-stack-head">
                        Stack {o.j + 1} · {n0(o.side)} mm square · {o.on ? 'on the one below' : 'on the floor'}
                      </p>
                    )}
                    <ul className="contents">
                      {o.rows.map((q) => {
                        const g = p.lines.get(q.line);
                        return (
                          <li key={q.id}>
                            <span className="dot" style={{ background: p.colorOf(q.line) }} />
                            <span className="grow">
                              <b>
                                {n0(q.od)} × {n0(q.bore)} mm
                              </b>
                              <span className="muted small clip">
                                {g ? `SL ${g.sl} · ` : ''}
                                {q.nested ? 'nested in the bore' : 'the stack itself'}
                                {q.stacks > 1 ? ` · ${q.stacks} stacks` : ''}
                              </span>
                            </span>
                            <b>{n0(q.n)} pcs</b>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </section>
            )}
            <section className="card card-list">
              <header className="card-head">
                <h3>
                  Packing order <span className="muted">· {plural(order.length, 'square')}</span>
                </h3>
              </header>
              <ol className="order-list">
                {order.map((o) => (
                  <li key={o.i} className={`order-row is-tap${column.includes(o.i) ? ' is-on' : ''}`} role="button" tabIndex={0} title="Open up this stack's column" onClick={() => setFocus(focus === o.i ? null : o.i)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setFocus(focus === o.i ? null : o.i)}>
                    <span className="order-no">{o.i + 1}</span>
                    <span className="grow">
                      <b>{n0(o.side)} mm square</b>
                      <span className="muted small">
                        {plural(o.lines, 'line')} · {o.on ? 'on the square below' : 'on the floor'}
                      </span>
                    </span>
                    <b>{n0(o.pieces)}</b>
                  </li>
                ))}
              </ol>
            </section>
            <section className="card card-list">
              <header className="card-head">
                <h3>
                  Contents <span className="muted">· {plural(items.length, 'line')}</span>
                </h3>
              </header>
              <ul className="contents contents-long">
                {items.map((x) => {
                  const g = p.lines.get(x.line);
                  return (
                    <li key={x.line}>
                      <span className="dot" style={{ background: p.colorOf(x.line) }} />
                      <span className="grow">
                        <b>{x.code || `SL ${x.sl}`}</b>
                        <span className="muted small clip">{g?.description}</span>
                      </span>
                      <b>{n0(x.n)}</b>
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}
      </aside>
    </div>
  );
}
