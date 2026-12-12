import { useEffect, useMemo, useRef, useState } from 'react';
import type { Object3D } from 'three';
import type { Crate, Load, Plan, Settings, Vehicle } from '../model/types';
import { targetX } from '../pack/load';
import type { Job } from '../state/store';
import type { ViewName } from '../three/stage';
import { CRATE_COLORS } from '../three/models';
import { dims, kg, n0, pct, plural, t1 } from './format';
import { Icon, type IconName } from './icons';
import { LoadStage } from './Stage3D';

interface Props {
  job: Job;
  plan: Plan;
  settings: Settings;
  vehicle: Vehicle;
  crates: Map<string, Crate>;
  colorOf: (line: string) => string;
  contents: (c: Crate) => { line: string; sl: string; code: string; n: number }[];
  dark: boolean;
  truck: Object3D | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onOpenCrate: (id: string) => void;
  onVehicle: (id: string) => void;
  onSettings: (s: Settings) => void;
  busy: boolean;
}


/** The handling marks the crate carries. */
export function marks(c: Crate): string {
  return [c.stack ? '' : 'Do not stack', c.rotate ? '' : 'This way round'].filter(Boolean).join(' · ');
}

const VIEWS: { id: ViewName; icon: IconName; label: string }[] = [
  { id: '3d', icon: 'cube', label: '3D view' },
  { id: 'side', icon: 'side', label: 'Side view' },
  { id: 'top', icon: 'top', label: 'Top view' },
  { id: 'rear', icon: 'rear', label: 'Rear view' },
];

/** One colour per crate layout, so crates of a kind look alike. */
export function classColors(plan: Plan): Map<string, string> {
  const m = new Map<string, string>();
  for (const c of plan.crates) if (!m.has(c.name)) m.set(c.name, CRATE_COLORS[m.size % CRATE_COLORS.length]);
  return m;
}

export function LoadView(p: Props) {
  const { plan } = p;
  const [no, setNo] = useState(0);
  const load: Load | null = plan.loads[Math.min(no, plan.loads.length - 1)] ?? null;
  const [step, setStep] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState<ViewName>('3d');
  const [xray, setXray] = useState(false);
  const [cog, setCog] = useState(true);
  const total = load?.placed.length ?? 0;
  const colors = useMemo(() => classColors(plan), [plan]);

  // a new plan or another vehicle: show it all, stop playing
  useEffect(() => {
    setStep(null);
    setPlaying(false);
  }, [plan, no]);
  useEffect(() => {
    if (no >= plan.loads.length) setNo(0);
  }, [plan, no]);

  // playback: one crate every 0.6 s
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      const s = stepRef.current;
      const next = s === null || s >= total ? 1 : s + 1;
      setStep(next);
      if (next >= total) setPlaying(false);
    }, 600);
    return () => clearInterval(t);
  }, [playing, total]);

  // the selected crate's vehicle comes to the front
  useEffect(() => {
    if (!p.selected) return;
    const i = plan.loads.findIndex((l) => l.placed.some((q) => q.crate === p.selected));
    if (i >= 0 && i !== no) setNo(i);
  }, [p.selected]);

  const shownStep = step ?? total;
  const order = useMemo(() => [...(load?.placed ?? [])].sort((a, b) => a.step - b.step), [load]);
  const sel = p.selected ? p.crates.get(p.selected) ?? null : null;
  const selPlace = load?.placed.find((q) => q.crate === p.selected) ?? null;
  const v = load?.vehicle ?? p.vehicle;

  // how full the container is: the crates' volume over its own, their weight over its payload
  const volume = (load?.placed ?? []).reduce((a, q) => a + q.L * q.W * q.H, 0) / Math.max(1, v.L * v.W * v.H);
  const m3 = plan.crates.reduce((a, c) => a + (c.outer.L * c.outer.W * c.outer.H) / 1e9, 0);
  const noteCount = (load?.notes.length ?? 0) + plan.stranded.length + plan.notes.length;

  return (
    <div className="loadview">
      {/* ------------------------------------------------ left: the crates, each in its colour, as in the 3D */}
      <aside className="rail rail-left">
        <section className="pane-head">
          <h2 className="pane-title">{p.job.prn || p.job.file.replace(/\.[^.]+$/, '')}</h2>
          {p.job.customer && <p className="pane-sub">{p.job.customer}</p>}
          <div className="stat-chips">
            <span className="stat-chip">
              <Icon name="crate" size={16} /> {plural(plan.crates.length, 'crate')}
            </span>
            <span className="stat-chip">{t1(plan.gross)}</span>
            <span className="stat-chip">{m3.toFixed(2)} m³</span>
          </div>
        </section>

        {load && (
          <section className="pane-list">
            <h3 className="list-title">{plan.loads.length > 1 ? `Container ${load.no} of ${plan.loads.length}` : 'In the container'}</h3>
            <ol className="crate-list">
              {order.map((q) => {
                const c = p.crates.get(q.crate)!;
                const on = p.selected === q.crate;
                return (
                  <li key={q.crate} className={on ? 'is-open' : ''}>
                    <button type="button" className={`crate-item${on ? ' is-on' : ''}${q.step > shownStep ? ' is-later' : ''}`} aria-expanded={on} onClick={() => p.onSelect(on ? null : q.crate)}>
                      <span className="swatch" style={{ background: colors.get(c.name) }}>
                        {c.no}
                      </span>
                      <span className="crate-item-text">
                        <b>{c.name}</b>
                        <span>
                          {kg(c.gross)}
                          {q.on !== 'floor' ? ` · ${q.on === 'bridge' ? 'on four crates' : 'stacked'}` : ''}
                        </span>
                      </span>
                    </button>
                    {on && sel && (
                      <div className="crate-detail">
                        <dl className="facts">
                          <div className="wide">
                            <dt>Outside, mm</dt>
                            <dd>{dims(sel.outer.L, sel.outer.W, sel.outer.H)}</dd>
                          </div>
                          <div>
                            <dt>Filled</dt>
                            <dd>{pct(sel.fill)}</dd>
                          </div>
                          {selPlace && (
                            <div>
                              <dt>Loaded</dt>
                              <dd>{ordinal(selPlace.step)}</dd>
                            </div>
                          )}
                          {marks(sel) && (
                            <div>
                              <dt>Handling</dt>
                              <dd>{marks(sel)}</dd>
                            </div>
                          )}
                        </dl>
                        <ul className="contents">
                          {p.contents(sel).slice(0, 6).map((x) => (
                            <li key={x.line}>
                              <span className="dot" style={{ background: p.colorOf(x.line) }} />
                              <span className="grow">{x.code || `SL ${x.sl}`}</span>
                              <b>{n0(x.n)}</b>
                            </li>
                          ))}
                        </ul>
                        <button type="button" className="btn tonal wide" onClick={() => p.onOpenCrate(sel.id)}>
                          <Icon name="crate" size={18} /> Open crate
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
        )}

        {noteCount > 0 && (
          <details className="notes-fold">
            <summary>
              <Icon name="alert" size={16} /> {plural(noteCount, 'note')}
            </summary>
            <ul className="notes">
              {plan.stranded.length > 0 && (
                <li className="is-bad">
                  <span>
                    {plural(plan.stranded.length, 'crate')} will not go in the {v.name}: {plan.stranded[0].why}
                    {plan.stranded.length > 1 ? ' …' : ''}
                  </span>
                </li>
              )}
              {load?.notes.map((n) => (
                <li key={n} className="is-warn">
                  <span>{n}</span>
                </li>
              ))}
              {plan.notes.map((n) => (
                <li key={n}>
                  <span>{n}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </aside>

      {/* ------------------------------------------------ the 3D view, with how full the container is over it */}
      <main className="stagebox">
        <LoadStage
          load={load}
          vehicle={v}
          crates={p.crates}
          settings={p.settings}
          colorOf={p.colorOf}
          step={step}
          xray={xray}
          cog={cog}
          view={view}
          selected={p.selected}
          dark={p.dark}
          truck={p.truck}
          onPick={(id) => p.onSelect(id)}
        >
          <div className="stage-top">
            {load && (
              <div className="stage-summary">
                <div className="sum-head">
                  <Icon name="container" size={18} />
                  {p.settings.vehicles.length > 1 ? (
                    <select className="vehicle-select" value={plan.auto ? 'auto' : p.settings.vehicleId} onChange={(e) => p.onVehicle(e.target.value)} aria-label="Vehicle type">
                      <option value="auto">Auto · best for this load</option>
                      {p.settings.vehicles.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <b>{v.name}</b>
                  )}
                </div>
                <Meter label="Space" value={volume} max={1} text={pct(volume)} />
                <Meter label="Weight" value={load.kg} max={v.payload} text={`${kg(load.kg)} of ${t1(v.payload)}`} />
                <Cog load={load} v={v} />
              </div>
            )}
            {plan.loads.length > 1 && (
              <div className="pills" role="tablist" aria-label="Containers">
                {plan.loads.map((l, i) => (
                  <button key={l.no} type="button" role="tab" aria-selected={i === no} className={`pill${i === no ? ' is-on' : ''}`} onClick={() => setNo(i)}>
                    <Icon name="container" size={16} /> {l.no}
                  </button>
                ))}
              </div>
            )}
            {p.busy && <span className="status-pill is-busy">Planning…</span>}
          </div>

          <div className="stage-tools" role="toolbar" aria-label="View">
            {VIEWS.map((x) => (
              <button key={x.id} type="button" className={`round${view === x.id ? ' is-on' : ''}`} aria-pressed={view === x.id} title={x.label} aria-label={x.label} onClick={() => setView(x.id)}>
                <Icon name={x.icon} />
              </button>
            ))}
            <span className="tool-gap" />
            <button type="button" className={`round${xray ? ' is-on' : ''}`} aria-pressed={xray} title="See inside the crates" aria-label="See inside the crates" onClick={() => setXray(!xray)}>
              <Icon name="xray" />
            </button>
            <button type="button" className={`round${cog ? ' is-on' : ''}`} aria-pressed={cog} title="Centre of gravity" aria-label="Centre of gravity" onClick={() => setCog(!cog)}>
              <Icon name="cog" />
            </button>
          </div>

          {total > 0 && (
            <div className="timeline">
              <button type="button" className="round small" aria-label="First crate" onClick={() => (setPlaying(false), setStep(1))}>
                <Icon name="first" size={18} />
              </button>
              <button type="button" className="round small" aria-label="Previous crate" onClick={() => (setPlaying(false), setStep((s) => Math.max(1, (s ?? total) - 1)))}>
                <Icon name="prev" size={18} />
              </button>
              <button type="button" className="round play" aria-label={playing ? 'Pause' : 'Play the loading'} onClick={() => setPlaying(!playing)}>
                <Icon name={playing ? 'pause' : 'play'} size={20} />
              </button>
              <button type="button" className="round small" aria-label="Next crate" onClick={() => (setPlaying(false), setStep((s) => (s === null || s + 1 >= total ? null : s + 1)))}>
                <Icon name="next" size={18} />
              </button>
              <button type="button" className="round small" aria-label="All crates" onClick={() => (setPlaying(false), setStep(null))}>
                <Icon name="last" size={18} />
              </button>
              <Ticks total={total} at={shownStep} onSeek={(n) => (setPlaying(false), setStep(n >= total ? null : n))} />
              <span className="counter">
                <b>{shownStep}</b> / {total}
              </span>
            </div>
          )}
        </LoadStage>
      </main>
    </div>
  );
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

function Meter({ label, value, max, text }: { label: string; value: number; max: number; text: string }) {
  const f = max > 0 ? value / max : 0;
  return (
    <div className="meter">
      <div className="meter-top">
        <span>{label}</span>
        <b>{text}</b>
      </div>
      <div className={`bar${f > 1 ? ' is-over' : f > 0.92 ? ' is-full' : ''}`}>
        <i style={{ width: `${Math.min(100, f * 100)}%` }} />
      </div>
    </div>
  );
}

/** The centre of gravity in a line: on target, or how far forward or back of it, in metres. */
function Cog({ load, v }: { load: Load; v: Vehicle }) {
  const off = load.cog.x - targetX(v);
  const ok = Math.abs(off) < 300;
  return (
    <p className={`sum-cog${ok ? ' is-ok' : ''}`}>
      <span className="cog-dot" />
      Centre of gravity {Math.abs(off) < 50 ? 'on target' : `${(Math.abs(off) / 1000).toFixed(1)} m ${off < 0 ? 'forward' : 'back'}`}
    </p>
  );
}

/** The loading scale: a tick per crate, loaded ones in blue, a pointer at the current one. Click or drag to seek. */
export function Ticks({ total, at, onSeek }: { total: number; at: number; onSeek: (n: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const seek = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    onSeek(Math.max(1, Math.round(f * total)));
  };
  const count = Math.min(total, 90);
  return (
    <div
      className="ticks"
      ref={ref}
      role="slider"
      aria-label="Loading step"
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={at}
      tabIndex={0}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        seek(e.clientX);
      }}
      onPointerMove={(e) => e.buttons === 1 && seek(e.clientX)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') onSeek(Math.min(total, at + 1));
        if (e.key === 'ArrowLeft') onSeek(Math.max(1, at - 1));
      }}
    >
      {Array.from({ length: count }, (_, i) => {
        const n = Math.round(((i + 1) / count) * total);
        return <i key={i} className={n <= at ? 'on' : ''} />;
      })}
      <span className="pointer" style={{ left: `${(at / total) * 100}%` }} />
    </div>
  );
}
