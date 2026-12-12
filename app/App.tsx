import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Object3D } from 'three';
import orders from 'virtual:pl-orders';
import { CompareBar, type Side } from './compare/CompareBar';
import { boxed } from './compare/manual';
import type { Crate, Line, Settings } from './model/types';
import { orderLines } from './pack/history';
import { readPrn } from './parse/readPrn';
import { readSheets } from './parse/sheet';
import { loadFile, saveFile as storeFile } from './state/modelStore';
import { loadJob, loadSettings, saveJob, saveSettings, type Job } from './state/store';
import { usePlan } from './state/usePlan';
import { parseModel } from './three/custom';
import { CratesView } from './ui/CratesView';
import { pickFile } from './ui/files';
import { lineColor, n0, plural, sizeColor } from './ui/format';
import { HelpDialog } from './ui/Help';
import { Icon, type IconName } from './ui/icons';
import { LinesView } from './ui/LinesView';
import { LoadView } from './ui/LoadView';
import { ReportView } from './ui/ReportView';
import { SettingsSheet } from './ui/SettingsSheet';
import { LoadStage } from './ui/Stage3D';
import { notify, Toasts } from './ui/toast';

type Tab = 'load' | 'crates' | 'lines' | 'report';
const TABS: { id: Tab; label: string; icon: IconName; title: string }[] = [
  { id: 'load', label: 'Load plan', icon: 'container', title: 'The crates in the container, in loading order (1)' },
  { id: 'crates', label: 'Crates', icon: 'crate', title: 'Each crate and the gaskets nested in it (2)' },
  { id: 'lines', label: 'Cargo list', icon: 'list', title: 'The PRN lines and where each went (3)' },
  { id: 'report', label: 'Report', icon: 'doc', title: 'The packing report, to print (4)' },
];

/** The mark: a crate drawn in isometric, a gasket ring lying on its lid. */
function Logo() {
  return (
    <svg className="brand-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="miter" aria-hidden="true">
      <path d="M12 3.5 L20 8 V16.5 L12 21 L4 16.5 V8 Z" />
      <path d="M4 8 L12 12.5 L20 8 M12 12.5 V21" />
      <ellipse cx="12" cy="8" rx="4.6" ry="2.3" fill="currentColor" fillOpacity={0.25} />
      <ellipse cx="12" cy="8" rx="1.8" ry="0.9" />
    </svg>
  );
}

/** The plan's totals along the foot of the window. */
function StatusBar({ job, plan, busy }: { job: Job; plan: NonNullable<ReturnType<typeof usePlan>['plan']>; busy: boolean }) {
  const vol = plan.crates.reduce((a, c) => a + (c.outer.L * c.outer.W * c.outer.H) / 1e9, 0);
  const pieces = job.lines.reduce((a, g) => a + g.qty, 0);
  const cargo = plan.loads[0]?.vehicle.name ?? 'container';
  return (
    <footer className="statusbar" aria-label="Plan totals">
      <span>
        <b>{job.prn || job.file}</b>
      </span>
      <span>
        <b>{n0(job.lines.length)}</b> lines · <b>{n0(pieces)}</b> pcs
      </span>
      <span>
        <b>{plan.crates.length}</b> crates · <b>{vol.toFixed(2)}</b> m³
      </span>
      <span>
        net <b>{n0(plan.net)}</b> kg · gross <b>{n0(plan.gross)}</b> kg
      </span>
      <span>
        <b>{plan.loads.length}</b> × {cargo}
      </span>
      <span className="grow" />
      <span className={busy ? 'is-busy' : ''}>{busy ? 'Planning…' : `Planned in ${(plan.ms / 1000).toFixed(1)} s`}</span>
    </footer>
  );
}
const FILES = '.xlsx,.xlsm,.csv,.tsv,.txt';
const THEME_KEY = 'waveforce/theme';
const PRN_KEY = 'waveforce/compare/prn';

/** The comparison build: the order in the address (#261000055), else the last one looked at, else the first. */
function initialPrn(): string | null {
  if (!__COMPARE__ || !orders.length) return null;
  const want = decodeURIComponent(location.hash.replace(/^#/, ''));
  if (orders.some((o) => o.prn === want)) return want;
  try {
    const kept = localStorage.getItem(PRN_KEY);
    if (kept && orders.some((o) => o.prn === kept)) return kept;
  } catch {
    // storage blocked: the first order
  }
  return orders[0].prn;
}

function initialTheme(): 'light' | 'dark' {
  try {
    const t = localStorage.getItem(THEME_KEY);
    if (t === 'light' || t === 'dark') return t;
  } catch {
    // storage blocked: follow the system
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export default function App() {
  const [settings, setSettingsState] = useState<Settings>(loadSettings);
  const [uploaded, setJobState] = useState<Job | null>(() => (__COMPARE__ ? null : loadJob()));
  // the comparison build: an order from the works' packing check lists, and which side of it is shown
  const [prn, setPrn] = useState<string | null>(initialPrn);
  const [side, setSide] = useState<Side>('pl');
  const order = useMemo(() => (__COMPARE__ ? (orders.find((o) => o.prn === prn) ?? null) : null), [prn]);
  const job = useMemo<Job | null>(
    () => (order ? { file: `PRN ${order.prn}`, prn: `PRN ${order.prn}`, customer: '', lines: orderLines(order).lines, skipped: [], opened: '' } : uploaded),
    [order, uploaded],
  );
  const [tab, setTab] = useState<Tab>('load');
  const [selected, setSelected] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [reading, setReading] = useState(false);
  const [theme, setTheme] = useState(initialTheme);
  const [truck, setTruck] = useState<{ name: string; model: Object3D } | null>(null);
  const dark = theme === 'dark';

  const sim = usePlan(job?.lines ?? null, settings);
  const manual = usePlan(order && boxed(order).length ? (job?.lines ?? null) : null, settings, order);
  const { plan, busy, error } = order && side === 'pl' ? manual : sim;
  const noBoxes = !!order && side === 'pl' && !boxed(order).length;
  const noLines = !!job && !job.lines.length;

  // an uploaded truck model, kept in this browser
  useEffect(() => {
    let live = true;
    void loadFile('truck').then(async (f) => {
      if (!f || !live) return;
      try {
        const model = await parseModel(f.data);
        if (live) setTruck({ name: f.name, model });
      } catch {
        // a model this version cannot read: fall back to the built-in truck
      }
    });
    return () => {
      live = false;
    };
  }, []);
  const setTruckFile = useCallback(async (file: File | null) => {
    if (!file) {
      setTruck(null);
      await storeFile('truck', null);
      notify('Back to the built-in truck.');
      return;
    }
    try {
      const data = await file.arrayBuffer();
      const model = await parseModel(data);
      setTruck({ name: file.name, model });
      if (!(await storeFile('truck', { name: file.name, data }))) notify('The model is shown but could not be kept; upload it again next time.');
      else notify(`${file.name} is now the truck. Settings → Turn 90° if it faces the wrong way.`, { tone: 'good', ms: 6000 });
    } catch (e) {
      notify(e instanceof Error ? e.message : 'That model could not be read.', { tone: 'bad' });
    }
  }, []);

  useEffect(() => {
    if (!__COMPARE__ || !prn) return;
    history.replaceState(null, '', `#${prn}`);
    try {
      localStorage.setItem(PRN_KEY, prn);
    } catch {
      // not kept: fine
    }
  }, [prn]);
  useEffect(() => {
    if (!__COMPARE__) return;
    const hash = () => {
      const want = decodeURIComponent(location.hash.replace(/^#/, ''));
      if (orders.some((o) => o.prn === want)) setPrn(want);
    };
    window.addEventListener('hashchange', hash);
    return () => window.removeEventListener('hashchange', hash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // not kept: fine
    }
  }, [theme]);

  const setSettings = (s: Settings) => {
    setSettingsState(s);
    saveSettings(s);
  };
  const setJob = (j: Job | null) => {
    setJobState(j);
    setSelected(null);
    if (!saveJob(j) && j) notify('This PRN is too big to keep in the browser; it will need opening again next time.');
  };

  // ------------------------------------------------------------ reading a PRN (or a truck model)
  const openFile = useCallback(async (file: File) => {
    if (/\.(glb|gltf)$/i.test(file.name)) return setTruckFile(file);
    if (__COMPARE__) {
      notify('This page shows the works’ packing check lists. Plan a new PRN on the planner itself.', { tone: 'bad' });
      return;
    }
    if (!/\.(xlsx|xlsm|csv|tsv|txt|xls|pdf)$/i.test(file.name)) {
      notify(`${file.name} is not a PRN file. Open the Excel (.xlsx) or CSV.`, { tone: 'bad' });
      return;
    }
    setReading(true);
    try {
      const sheets = await readSheets(file.name, new Uint8Array(await file.arrayBuffer()));
      const reads = sheets.map((s) => readPrn(s.rows));
      const best = reads.reduce((a, b) => (b.lines.length > a.lines.length ? b : a), reads[0]);
      if (!best || !best.lines.length) throw new Error(`No gasket lines were found in ${file.name}.`);
      const j: Job = { file: file.name, prn: best.prn, customer: best.customer, lines: best.lines, skipped: best.skipped, opened: new Date().toISOString() };
      setJobState(j);
      setSelected(null);
      setTab('load');
      if (!saveJob(j)) notify('This PRN is too big to keep in the browser; it will need opening again next time.');
      notify(`${plural(best.lines.length, 'line')} read from ${file.name}${best.skipped.length ? ` · ${plural(best.skipped.length, 'row')} not planned` : ''}.`, { tone: 'good' });
    } catch (e) {
      notify(e instanceof Error ? e.message : `${file.name} could not be read.`, { tone: 'bad' });
    } finally {
      setReading(false);
    }
  }, [setTruckFile]);
  const upload = useCallback(async () => {
    const f = await pickFile(FILES);
    if (f) await openFile(f);
  }, [openFile]);

  // drop a file anywhere
  const openRef = useRef(openFile);
  openRef.current = openFile;
  useEffect(() => {
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => {
      if (!files(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const f = e.dataTransfer?.files?.[0];
      if (f) void openRef.current(f);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  // the comparison build: the order before or after, and the other side of it with the same crate picked
  const pickOrder = (p: string) => {
    setPrn(p);
    setSelected(null);
  };
  const showSide = (to: Side) => {
    if (to === side) return;
    const cur = plan?.crates.find((c) => c.id === selected);
    const other = (to === 'pl' ? manual.plan : sim.plan)?.crates.find((c) => c.no === cur?.no);
    setSelected(other?.id ?? null);
    setSide(to);
  };
  const stepRef = useRef((d: number) => void d);
  stepRef.current = (d: number) => {
    const at = orders.findIndex((o) => o.prn === prn);
    if (at >= 0) pickOrder(orders[(at + d + orders.length) % orders.length].prn);
  };
  const flipRef = useRef(() => undefined as void);
  flipRef.current = () => showSide(side === 'pl' ? 'sim' : 'pl');

  // keys
  const uploadRef = useRef(upload);
  uploadRef.current = upload;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if (e.key === 'F1') {
        e.preventDefault();
        setShowHelp(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void uploadRef.current();
      } else if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && /^[1-4]$/.test(e.key)) {
        setTab(TABS[Number(e.key) - 1].id);
      } else if (__COMPARE__ && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '[' || e.key === ']')) {
        stepRef.current(e.key === ']' ? 1 : -1);
      } else if (__COMPARE__ && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'v') {
        flipRef.current();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  // ------------------------------------------------------------ derived
  const lines = useMemo(() => new Map<string, Line>((job?.lines ?? []).map((g) => [g.id, g])), [job]);
  // one colour to a gasket size (OD × bore): lines of the same size, whatever their material or wording, look alike;
  // every size of the order its own colour, largest first
  const colorOf = useMemo(() => {
    const all = job?.lines ?? [];
    const sizeOf = (g: Line) => (g.od > 0 ? `${g.od.toFixed(1)}x${g.bore.toFixed(1)}` : `line ${g.id}`);
    const sizes = [...new Map(all.map((g) => [sizeOf(g), g])).entries()].sort((a, b) => b[1].od - a[1].od || b[1].bore - a[1].bore).map(([k]) => k);
    const index = new Map(sizes.map((k, i) => [k, i]));
    const color = new Map(all.map((g) => [g.id, sizeColor(index.get(sizeOf(g))!, sizes.length)]));
    return (id: string) => color.get(id) ?? lineColor(0);
  }, [job]);
  const crates = useMemo(() => new Map<string, Crate>((plan?.crates ?? []).map((c) => [c.id, c])), [plan]);
  const contents = useCallback(
    (c: Crate) => {
      const m = new Map<string, number>();
      for (const pg of c.groups) for (const p of pg.group.piles) m.set(p.line, (m.get(p.line) ?? 0) + p.n);
      return [...m.entries()]
        .map(([line, n]) => ({ line, n, sl: lines.get(line)?.sl ?? '', code: lines.get(line)?.code ?? '' }))
        .sort((a, b) => (parseFloat(a.sl) || 0) - (parseFloat(b.sl) || 0));
    },
    [lines],
  );
  // on Auto, the empty screen shows the biggest on the list
  const vehicle = settings.vehicles.find((v) => v.id === settings.vehicleId) ?? [...settings.vehicles].sort((a, b) => b.L * b.W - a.L * a.W)[0];

  useEffect(() => {
    if (selected && plan && !crates.has(selected)) setSelected(null);
  }, [plan, crates, selected]);

  const openCrate = (id: string) => {
    setSelected(id);
    setTab('crates');
  };

  // ------------------------------------------------------------ screen
  return (
    <div className={`app${order ? ' has-compare' : ''}`}>
      <header className="topbar">
        <div className="brand">
          <Logo />
          <span className="brand-name">WaveForce</span>
          <span className="brand-sub">Load planner</span>
          {__COMPARE__ && <span className="brand-tag">Packing lists</span>}
        </div>

        {job && (
          <nav className="tabs" role="tablist" aria-label="Screens">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} title={t.title} className={`tab${tab === t.id ? ' is-on' : ''}`} onClick={() => setTab(t.id)}>
                <Icon name={t.icon} size={18} />
                <span>{t.label}</span>
              </button>
            ))}
          </nav>
        )}

        <div className="top-right">
          {job && !__COMPARE__ && (
            <span className="file-chip" title={job.file}>
              <span className="file-mark">
                <Icon name="list" size={16} />
              </span>
              <span className="file-name">{job.prn || job.file}</span>
              <span className="file-sub">{plural(job.lines.length, 'line')}</span>
              <button type="button" className="icon-btn" aria-label="Close this PRN" onClick={() => setJob(null)}>
                <Icon name="close" size={16} />
              </button>
            </span>
          )}
          {!__COMPARE__ && (
            <button type="button" className="btn primary" title="Open a PRN (Ctrl+O)" onClick={() => void upload()} disabled={reading}>
              <Icon name="upload" size={18} />
              <span className="hide-sm">{reading ? 'Reading…' : 'Open PRN'}</span>
            </button>
          )}
          <span className="top-sep" aria-hidden="true" />
          <button type="button" className="round" aria-label={dark ? 'Light theme' : 'Dark theme'} title={dark ? 'Light theme' : 'Dark theme'} onClick={() => setTheme(dark ? 'light' : 'dark')}>
            <Icon name={dark ? 'sun' : 'moon'} />
          </button>
          <button type="button" className="round" aria-label="Settings" title="Settings" onClick={() => setShowSettings(true)}>
            <Icon name="gear" />
          </button>
          <button type="button" className="round" aria-label="Help" title="Help (F1)" onClick={() => setShowHelp(true)}>
            <Icon name="help" />
          </button>
        </div>
      </header>
      {order && <CompareBar orders={orders} order={order} onOrder={pickOrder} side={side} onSide={showSide} pl={manual} sim={sim} />}

      {noBoxes || noLines ? (
        <main className="empty">
          <div className="working">
            {noLines ? `PRN ${order?.prn ?? ''}: no gasket lines to show.` : `The works shipped PRN ${order?.prn}${order?.why ? ` without boxes (${order.why.replace(/^No box:\s*/i, '')})` : ' without boxes'}.`}
          </div>
        </main>
      ) : !job ? (
        <main className="empty">
          <div className="stagebox empty-stage">
            <LoadStage
              load={null}
              vehicle={vehicle}
              crates={crates}
              settings={settings}
              colorOf={colorOf}
              step={null}
              xray={false}
              cog={false}
              view="3d"
              selected={null}
              dark={dark}
              truck={truck?.model ?? null}
              onPick={() => undefined}
            />
            <div className="drop-card">
              <div className="drop-head">
                <Icon name="container" size={20} />
                <span className="eyebrow">New load plan · {settings.vehicleId === 'auto' ? 'vehicle picked to fit the load' : vehicle.name}</span>
              </div>
              <h1>Open a PRN</h1>
              <p className="muted">Excel (.xlsx) or CSV — or drop the file anywhere on this window.</p>
              <ol className="drop-steps">
                <li>
                  <Icon name="list" size={18} /> Reads every gasket line: size, thickness, weight
                </li>
                <li>
                  <Icon name="rings" size={18} /> Nests the gaskets, the whole order first
                </li>
                <li>
                  <Icon name="crate" size={18} /> Makes the fewest crates round them
                </li>
                <li>
                  <Icon name="container" size={18} /> Loads the crates in the container
                </li>
              </ol>
              <button type="button" className="btn primary big" onClick={() => void upload()} disabled={reading}>
                <Icon name="upload" /> {reading ? 'Reading…' : 'Choose file'}
              </button>
              <p className="muted small version">
                WaveForce {__APP_VERSION__} · built {__BUILD_DATE__}<span className="hide-sm"> · <kbd>Ctrl</kbd> <kbd>O</kbd> to open</span>
              </p>
            </div>
          </div>
        </main>
      ) : !plan ? (
        <main className="empty">
          <div className="working">{error ? `Planning stopped: ${error}` : `Planning ${n0(job.lines.length)} lines…`}</div>
        </main>
      ) : tab === 'load' ? (
        <LoadView
          job={job}
          plan={plan}
          settings={settings}
          vehicle={vehicle}
          crates={crates}
          colorOf={colorOf}
          contents={contents}
          dark={dark}
          truck={truck?.model ?? null}
          selected={selected}
          onSelect={setSelected}
          onOpenCrate={openCrate}
          onVehicle={(vehicleId) => setSettings({ ...settings, vehicleId })}
          onSettings={setSettings}
          busy={busy}
        />
      ) : tab === 'crates' ? (
        <CratesView plan={plan} settings={settings} lines={lines} colorOf={colorOf} contents={contents} dark={dark} selected={selected} onSelect={setSelected} onSettings={setSettings} busy={busy} />
      ) : tab === 'lines' ? (
        <LinesView job={job} plan={plan} colorOf={colorOf} onCrate={openCrate} />
      ) : (
        <ReportView job={job} plan={plan} lines={lines} contents={contents} />
      )}

      {job && plan && !noBoxes && !noLines && <StatusBar job={job} plan={plan} busy={busy} />}

      {dragging && (
        <div className="drop-veil" aria-hidden="true">
          <div className="drop-target">
            <Icon name="upload" size={32} />
            <b>Drop the PRN</b>
            <span>Excel (.xlsx) or CSV · or a truck model (.glb)</span>
          </div>
        </div>
      )}
      {showSettings && <SettingsSheet settings={settings} onChange={setSettings} onClose={() => setShowSettings(false)} truckName={truck?.name ?? null} onTruckFile={(f) => void setTruckFile(f)} />}
      {showHelp && <HelpDialog version={`${__APP_VERSION__} · built ${__BUILD_DATE__}`} onClose={() => setShowHelp(false)} />}
      <Toasts />
    </div>
  );
}
