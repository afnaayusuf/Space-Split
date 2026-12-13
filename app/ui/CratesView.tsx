import { useEffect, useMemo, useRef, useState } from 'react';
import type { Crate, Line, Plan, Settings } from '../model/types';
import type { ViewName } from '../three/stage';
import { dims, kg, n0, pct, plural } from './format';
import { Icon } from './icons';
import { columnOf, columnsOf } from '../pack/column';
import { classColors, marks } from './LoadView';
import { CrateStage } from './Stage3D';
import { CratePlan } from './CratePlan';
import { Headroom } from './Headroom';
import { TiltPanel } from './TiltPanel';
import { safeTilt, stacksOf, tiltAt } from '../pack/tilt';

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
  /** The floor plan (2D) over the 3D view. */
  const [flat, setFlat] = useState(false);
  /** The stack shown on its own (its index in the crate), or null. */
  const [focus, setFocus] = useState<number | null>(null);
  /** The tilt test: on, the way (0–7: 45° steps from along the crate's length), the tilt (degrees). */
  const [tilting, setTilting] = useState(false);
  const [way, setWay] = useState(0);
  const [angle, setAngle] = useState(0);
  const sweep = useRef(0);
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
  // the tilt test on the crate shown: its stacks in their wraps, this way, and its weakest way (each well under a millisecond)
  const tiltStacks = useMemo(() => (sel && tilting ? stacksOf(sel, p.settings) : []), [sel, tilting, p.settings]);
  const tiltRes = useMemo(() => (sel && tilting ? tiltAt(sel, p.settings, (way * Math.PI) / 4, tiltStacks) : null), [sel, tilting, way, p.settings, tiltStacks]);
  const weak = useMemo(() => (sel && tilting ? safeTilt(sel, p.settings, 8) : null), [sel, tilting, p.settings]);
  const tilt = useMemo(() => (tiltRes ? { dir: (way * Math.PI) / 4, angle, result: tiltRes, stacks: tiltStacks } : null), [tiltRes, way, angle, tiltStacks]);
  useEffect(() => () => cancelAnimationFrame(sweep.current), []);
  // the weakest way: turned to, and tilted from upright a little past where something goes
  const showWeakest = () => {
    if (!weak) return;
    cancelAnimationFrame(sweep.current);
    setWay(Math.round((weak.dir / (2 * Math.PI)) * 8) % 8);
    const to = Math.min(45, Math.ceil(weak.worst.angle) + 4);
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 1800);
      setAngle(Math.round(to * k * 2) / 2);
      if (k < 1) sweep.current = requestAnimationFrame(step);
    };
    sweep.current = requestAnimationFrame(step);
  };
  // the column the tapped stack stands in (it and every stack above or below it), bottom up
  const column = useMemo(() => (sel && focus !== null ? columnOf(sel, focus) : []), [sel, focus]);
  // the column's gaskets, one row to a size: the same gasket from every stack and line of the column together
  const opened = useMemo(() => {
    const rows = new Map<string, { id: string; od: number; bore: number; lines: string[]; n: number; places: Set<string>; nested: boolean; on: number; onBore: number }>();
    for (const j of column) {
      const pg = sel!.groups[j];
      for (const q of pg.group.piles) {
        const key = `${q.od.toFixed(1)}x${q.bore.toFixed(1)}`;
        // (a smaller size on a bigger one in a stack: the OD of the gasket it stands on)
        const under = pg.group.piles.find((u) => u.depth === q.depth && Math.abs(u.x - q.x) < 1e-6 && Math.abs(u.y - q.y) < 1e-6 && (u.k0 ?? 0) + u.n === (q.k0 ?? -1) && Math.abs(u.od - q.od) > 0.5);
        const r = rows.get(key) ?? { id: key, od: q.od, bore: q.bore, lines: [], n: 0, places: new Set<string>(), nested: q.depth > 0, on: 0, onBore: 0 };
        if (under) {
          r.on = under.od;
          r.onBore = under.bore;
        }
        r.n += q.n;
        if (!r.lines.includes(q.line)) r.lines.push(q.line);
        r.places.add(`${Math.round((pg.x + pg.group.side / 2 + q.x) / 10)},${Math.round((pg.y + pg.group.side / 2 + q.y) / 10)}`);
        rows.set(key, r);
      }
    }
    return [...rows.values()].sort((a, b) => b.od - a.od || b.bore - a.bore);
  }, [column, sel]);
  const allRows = opened;
  const sizeCount = opened.length;
  // the packing order, a row to a stack: the squares standing on one another are one stack
  const order = useMemo(
    () =>
      sel
        ? columnsOf(sel).map((col, n) => {
            const piles = col.flatMap((j) => sel.groups[j].group.piles);
            const sizeOf = (q: (typeof piles)[number]) => `${q.od.toFixed(1)}x${q.bore.toFixed(1)}`;
            return {
              i: col[0],
              no: n + 1,
              col,
              side: Math.max(...col.map((j) => sel.groups[j].group.side)),
              pieces: piles.reduce((a, q) => a + q.n, 0),
              sizes: new Set(piles.map(sizeOf)).size,
              stacked: new Set(piles.filter((q) => q.depth === 0).map(sizeOf)).size,
              nested: new Set(piles.filter((q) => q.depth > 0).map(sizeOf)).size,
            };
          })
        : [],
    [sel],
  );

  return (
    <div className="cratesview">
      <aside className="rail rail-left">
        <Headroom settings={p.settings} plan={plan} busy={p.busy} onChange={p.onSettings} />
        <section className="pane-list">
          <h3 className="list-title">Crates · {shown.length}</h3>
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
                <button type="button" className={`crate-item${sel?.id === c.id ? ' is-on' : ''}`} onClick={() => p.onSelect(c.id)}>
                  <span className="swatch" style={{ background: colors.get(c.name) }}>
                    {c.no}
                  </span>
                  <span className="crate-item-text">
                    <b>{c.name}</b>
                    <span>
                      {kg(c.gross)} · {pct(c.fill)} full
                      {!where.has(c.id) && <em className="is-bad"> · not loaded</em>}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      </aside>

      <main className="stagebox">
        {sel ? (
          <CrateStage
            crate={sel}
            settings={p.settings}
            colorOf={p.colorOf}
            dark={p.dark}
            view={view}
            explode={apart && focus === null && !tilting ? 1 : 0}
            tilt={tilt}
            focus={focus}
            onFocus={(i) => (tilting ? undefined : setFocus(i === focus ? null : i))}
            callout={
              opened.length ? (
                <>
                  <header className="callout-head">
                    <b>{n0(opened[0].od)} mm stack</b>
                    <span>
                      {plural(sizeCount, 'size')} · {n0(allRows.reduce((a, q) => a + q.n, 0))} pcs
                    </span>
                  </header>
                  <ul className="callout-list">
                    {opened.map((q) => (
                      <li key={q.id}>
                        <span className="dot" style={{ background: p.colorOf(q.lines[0]) }} />
                        <span className="grow">
                          <b>
                            {n0(q.od)} × {n0(q.bore)} mm
                          </b>
                          <span>{q.nested ? 'nested inside' : q.on ? `on ${n0(q.on)} × ${n0(q.onBore)} · ${n0((q.od - q.onBore) / 2)} mm over its bore` : 'at the bottom'}</span>
                        </span>
                        <b className="count">{n0(q.n)}</b>
                      </li>
                    ))}
                  </ul>
                </>
              ) : undefined
            }
          >
            {flat && <CratePlan crate={sel} settings={p.settings} lines={p.lines} colorOf={p.colorOf} />}
            <div className="stage-top">
              {opened.length > 0 && (
                <div className="focus-bar">
                  <span>
                    <b>{n0(opened[0].od)} mm stack</b> · {plural(sizeCount, 'size')} · {n0(allRows.reduce((a, q) => a + q.n, 0))} pcs
                  </span>
                  <button type="button" className="btn" onClick={() => setFocus(null)}>
                    Back to the crate
                  </button>
                </div>
              )}
            </div>
            <div className="stage-tools" role="toolbar" aria-label="View">
              <button type="button" className={`round${flat ? ' is-on' : ''}`} aria-pressed={flat} aria-label="Floor plan (2D)" title="Floor plan (2D): the stacks as laid out, nested ones in their bores" onClick={() => setFlat(!flat)}>
                <Icon name="plan" />
              </button>
              <span className="tool-gap" />
              <button type="button" className={`round${!flat && view === '3d' ? ' is-on' : ''}`} aria-label="3D view" title="3D view" onClick={() => (setFlat(false), setView('3d'))}>
                <Icon name="cube" />
              </button>
              <button type="button" className={`round${!flat && view === 'top' ? ' is-on' : ''}`} aria-label="Top view" title="Top view" onClick={() => (setFlat(false), setView('top'))}>
                <Icon name="top" />
              </button>
              <button type="button" className={`round${!flat && view === 'side' ? ' is-on' : ''}`} aria-label="Side view" title="Side view" onClick={() => (setFlat(false), setView('side'))}>
                <Icon name="side" />
              </button>
              <span className="tool-gap" />
              <button type="button" className={`round${apart ? ' is-on' : ''}`} aria-pressed={apart} aria-label="Pull the squares apart" title="Pull the squares apart" disabled={focus !== null || tilting} onClick={() => setApart(!apart)}>
                <Icon name="explode" />
              </button>
              <button
                type="button"
                className={`round${tilting ? ' is-on' : ''}`}
                aria-pressed={tilting}
                aria-label="Tilt test"
                title="Tilt test: tilt the crate and see which stack gives first"
                onClick={() => {
                  cancelAnimationFrame(sweep.current);
                  setTilting(!tilting);
                  setAngle(0);
                  setFocus(null);
                  setApart(false);
                  setFlat(false);
                }}
              >
                <Icon name="tilt" />
              </button>
            </div>
            {tilting && tiltRes && weak && (
              <TiltPanel
                settings={p.settings}
                stacks={tiltStacks}
                way={way}
                angle={angle}
                result={tiltRes}
                weak={weak}
                onWay={(k) => (cancelAnimationFrame(sweep.current), setWay(k))}
                onAngle={(a) => (cancelAnimationFrame(sweep.current), setAngle(a))}
                onWeakest={showWeakest}
              />
            )}
          </CrateStage>
        ) : (
          <div className="stage-fallback">No crates.</div>
        )}
      </main>

      <aside className="rail rail-right">
        {sel && (
          <>
            <section className="pane-head">
              <div className="crate-title">
                <span className="swatch big" style={{ background: colors.get(sel.name) }}>
                  {sel.no}
                </span>
                <span>
                  <h2 className="pane-title">{sel.name}</h2>
                  <p className="pane-sub">{dims(sel.outer.L, sel.outer.W, sel.outer.H)} mm outside</p>
                </span>
              </div>
              <dl className="facts">
                <div>
                  <dt>Gross</dt>
                  <dd>{kg(sel.gross)}</dd>
                </div>
                <div>
                  <dt>Filled</dt>
                  <dd>{pct(sel.fill)}</dd>
                </div>
                <div className="wide">
                  <dt>Inside, mm</dt>
                  <dd>{dims(sel.inner.L, sel.inner.W, sel.inner.H)}</dd>
                </div>
                {marks(sel) && (
                  <div>
                    <dt>Handling</dt>
                    <dd>{marks(sel)}</dd>
                  </div>
                )}
              </dl>
            </section>
            {opened.length > 0 && (
              <section className="card">
                <header className="card-head">
                  <h3>
                    Stack <span className="muted">· {plural(sizeCount, 'size')} · {n0(allRows.reduce((a, q) => a + q.n, 0))} pcs</span>
                  </h3>
                </header>
                <ul className="contents">
                  {opened.map((q) => {
                    const sls = q.lines.map((id) => p.lines.get(id)?.sl).filter(Boolean);
                    return (
                      <li key={q.id}>
                        <span className="dot" style={{ background: p.colorOf(q.lines[0]) }} />
                        <span className="grow">
                          <b>
                            {n0(q.od)} × {n0(q.bore)} mm
                          </b>
                          <span className="muted small clip">
                            {sls.length ? `SL ${sls.join(', ')} · ` : ''}
                            {q.nested ? 'nested inside' : q.on ? `on ${n0(q.on)} × ${n0(q.onBore)} · ${n0((q.od - q.onBore) / 2)} mm over its bore` : 'at the bottom'}
                            {q.places.size > 1 ? ` · ${q.places.size} stacks` : ''}
                          </span>
                        </span>
                        <b>{n0(q.n)} pcs</b>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            <section className="card card-list">
              <header className="card-head">
                <h3>
                  Packing order <span className="muted">· {plural(order.length, 'stack')}</span>
                </h3>
              </header>
              <ol className="order-list">
                {order.map((o) => (
                  <li key={o.i} className={`order-row is-tap${column.includes(o.i) ? ' is-on' : ''}`} role="button" tabIndex={0} title="Open up this stack" onClick={() => setFocus(focus !== null && o.col.includes(focus) ? null : o.i)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setFocus(focus !== null && o.col.includes(focus) ? null : o.i)}>
                    <span className="order-no">{o.no}</span>
                    <span className="grow">
                      <b>{n0(o.side)} mm stack</b>
                      <span className="muted small">
                        {o.sizes > 1 ? [o.stacked > 1 ? `${o.stacked} sizes stacked` : 'one size', o.nested ? `${plural(o.nested, 'size')} nested inside` : ''].filter(Boolean).join(' · ') : 'one size'}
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
