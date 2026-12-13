import type { Settings } from '../model/types';
import type { TiltResult, TStack } from '../pack/tilt';
import { n0, plural } from './format';

/** The eight ways a crate is tilted, as arrows on the screen (the crate's length runs left to right, its width away). */
export const WAYS = ['→', '↗', '↑', '↖', '←', '↙', '↓', '↘'];
const WAY_NAMES = ['along its length', 'corner-wise', 'across it', 'corner-wise', 'along its length', 'corner-wise', 'across it', 'corner-wise'];
// (the compass, row by row: index into WAYS, or -1 for the middle: upright)
const COMPASS = [3, 2, 1, 4, -1, 0, 5, 6, 7];

/** Road loads as a tilt: a steady push of a·g along the floor is a tilt of atan a (EN 12195-1: 0.5 g sideways, 0.8 g forward). */
const ROAD_SIDE = 26.6;
const ROAD_BRAKE = 38.7;

interface Props {
  settings: Settings;
  stacks: TStack[];
  /** The way (0–7) and the tilt (degrees). */
  way: number;
  angle: number;
  result: TiltResult;
  /** The weakest way of all eight. */
  weak: TiltResult;
  onWay: (k: number) => void;
  onAngle: (deg: number) => void;
  /** Turns to the weakest way and tilts it till something goes. */
  onWeakest: () => void;
}

const a1 = (v: number) => (v >= 90 ? 'never' : `${v.toFixed(0)}°`);

/** What goes first this way, in words. */
function firstToGo(r: TiltResult, stacks: TStack[], s: Settings, way: string): string {
  const w = r.worst;
  if (w.stack < 0) return w.angle >= 90 ? 'Nothing goes, however far it is tilted.' : `The crate itself goes over its edge at ${a1(w.angle)} ${way}: its weight sits high for its base.`;
  const t = stacks[w.stack];
  const x = r.stacks[w.stack];
  const free = t.wraps.slice(x.from);
  const pcs = free.reduce((a, q) => a + q.k1 - q.k0, 0);
  const drift = Math.max(0, s.stackEven ?? 25);
  const beside = Number.isFinite(x.held) ? x.held - drift : null;
  const what = `the ${n0(t.r * 2)} mm stack${t.depth > 0 ? ' nested in a bigger one' : ''}`;
  const how = x.mode === 'slide' ? 'slides off' : 'tips over';
  const why = beside !== null ? ` It stands ${n0(t.top - beside)} mm over ${t.depth > 0 ? 'the ring round it' : 'the stack beside it'}: the buffer holds it only that high.` : '';
  return `At ${a1(w.angle)} ${way}, ${what}: its top ${plural(free.length, 'wrap')} (${n0(pcs)} pcs) ${how}${x.wedged ? ' (the lid is too close for it to turn over)' : ''}.${why}`;
}

/** The tilt test: which way, how far, and what gives first. */
export function TiltPanel(p: Props) {
  const way = `${WAYS[p.way]} ${WAY_NAMES[p.way]}`;
  const goes = p.angle >= p.result.worst.angle - 1e-9;
  const weakest = p.weak.worst.angle;
  const weakWay = WAYS[Math.round((p.weak.dir / (2 * Math.PI)) * 8) % 8];
  const grade = weakest >= ROAD_BRAKE ? 'is-good' : weakest >= ROAD_SIDE ? 'is-ok' : 'is-bad';
  return (
    <div className="tilt-panel" role="group" aria-label="Tilt test">
      <div className="tilt-row">
        <div className="tilt-compass" role="radiogroup" aria-label="Tilt toward">
          {COMPASS.map((k, i) =>
            k < 0 ? (
              <button key={i} type="button" className="tilt-way is-mid" title="Upright" aria-label="Upright" onClick={() => p.onAngle(0)}>
                ·
              </button>
            ) : (
              <button key={i} type="button" role="radio" aria-checked={p.way === k} className={`tilt-way${p.way === k ? ' is-on' : ''}`} title={`Tilt ${WAYS[k]} (${WAY_NAMES[k]})`} onClick={() => p.onWay(k)}>
                {WAYS[k]}
              </button>
            ),
          )}
        </div>
        <label className="tilt-angle">
          <span>
            Tilt <b>{p.angle.toFixed(0)}°</b> {WAYS[p.way]}
          </span>
          <input type="range" min={0} max={45} step={0.5} value={p.angle} onChange={(e) => p.onAngle(Number(e.target.value))} aria-label="Tilt angle, degrees" />
          <span className="tilt-marks" aria-hidden="true">
            <span style={{ left: `${(ROAD_SIDE / 45) * 100}%` }}>0.5 g</span>
            <span style={{ left: `${(ROAD_BRAKE / 45) * 100}%` }}>0.8 g</span>
          </span>
        </label>
        <div className={`tilt-safe ${grade}`}>
          <span>Holds every way to</span>
          <b>{a1(weakest)}</b>
          <button type="button" className="btn" onClick={p.onWeakest}>
            Show its weak side {weakWay}
          </button>
        </div>
      </div>
      <p className={`tilt-what${goes ? ' is-bad' : ''}`} aria-live="polite">
        {goes ? '' : `Holds at ${p.angle.toFixed(0)}°. First to go this way — `}
        {firstToGo(p.result, p.stacks, p.settings, way)}
      </p>
      <p className="tilt-key">
        <span className="dot strain" /> under strain <span className="dot goes" /> goes · held by buffers as high as the next stack and {n0(p.settings.stackEven ?? 25)} mm more · wraps of {n0(p.settings.wrapMax ?? 10)}, film on cardboard slides at {(Math.atan(p.settings.tiltMu ?? 0.4) * 180 / Math.PI).toFixed(0)}° · road: 0.5 g sideways ≈ 27°, 0.8 g braking ≈ 39°
      </p>
    </div>
  );
}
