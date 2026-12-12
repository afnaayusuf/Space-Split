import { useEffect, useState } from 'react';
import { DEFAULTS } from '../model/presets';
import type { Plan, Settings } from '../model/types';
import { Toggle } from './SettingsSheet';

const IN = 25.4;
/** The slider, in inches: up to 4, by quarters. */
const MAX = 4;
const STEP = 0.25;

/** The headroom in use: standard boxes have their own, crates made to measure the general one. */
export const headroomOf = (s: Settings) => (s.useSizes ? (s.sizeTop ?? DEFAULTS.sizeTop ?? IN) : s.top);

/**
 * Headroom under the lid, as a slider. One figure for every crate: it sets the
 * room above the tallest stack in standard boxes and in crates made to measure
 * (custom ones included). The value follows the finger; the plan is worked out
 * again once the slider is let go, not at every step of the drag.
 */
export function Headroom({ settings, plan, busy, onChange }: { settings: Settings; plan: Plan; busy: boolean; onChange: (s: Settings) => void }) {
  const value = headroomOf(settings);
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => {
    if (v !== value) onChange({ ...settings, top: v, sizeTop: v });
  };
  const tuned = settings.useSizes ? (DEFAULTS.sizeTop ?? IN) : DEFAULTS.top;
  // (shown and set in inches; kept in mm)
  const inch = Math.round((v / IN) * 100) / 100;
  const m3 = plan.crates.reduce((a, c) => a + (c.outer.L * c.outer.W * c.outer.H) / 1e9, 0);

  return (
    <section className="card headroom">
      <header className="headroom-head">
        <p className="eyebrow">Headroom under the lid</p>
        <b className="headroom-value">
          {inch}
          <i> in · {Math.round(v * 10) / 10} mm</i>
        </b>
      </header>
      <input
        type="range"
        min={0}
        max={MAX}
        step={STEP}
        value={Math.min(MAX, inch)}
        onChange={(e) => setV(+(Number(e.target.value) * IN).toFixed(2))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        aria-label="Headroom under the lid, inches"
        aria-valuetext={`${inch} inches`}
      />
      <div className="headroom-scale" aria-hidden="true">
        <span>0</span>
        <span>{MAX / 2}</span>
        <span>{MAX} in</span>
      </div>
      <p className="small muted headroom-note">
        {busy ? (
          'Re-planning…'
        ) : (
          <>
            {plan.crates.length} {plan.crates.length === 1 ? 'crate' : 'crates'} · {m3.toFixed(2)} m³ of crate
          </>
        )}
        {value !== tuned && (
          <>
            {' · '}
            <button type="button" className="link" onClick={() => onChange({ ...settings, top: DEFAULTS.top, sizeTop: DEFAULTS.sizeTop })}>
              back to {Math.round((tuned / IN) * 100) / 100} in
            </button>
          </>
        )}
      </p>
      {settings.nest && (
        <div className="headroom-nest">
          <Toggle label={`Small gaskets nest too (up to ${settings.nestFrom ?? 0}")`} on={!!settings.nestSmall} onChange={(nestSmall) => onChange({ ...settings, nestSmall })} />
          <p className="small muted">
            {settings.nestSmall
              ? `Inside gaskets over ${settings.nestFrom ?? 0}", ${Math.round(settings.ringSmall ?? settings.ring)} mm clear all round.`
              : `Off: only gaskets over ${settings.nestFrom ?? 0}" nest, ${Math.round(settings.ring)} mm clear all round.`}
          </p>
        </div>
      )}
    </section>
  );
}
