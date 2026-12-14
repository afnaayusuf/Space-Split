import { DEFAULTS } from '../model/presets';
import type { Line, Settings, Vehicle } from '../model/types';

/** The PRN being planned: what was read from the file. */
export interface Job {
  file: string;
  prn: string;
  customer: string;
  lines: Line[];
  skipped: { row: number; text: string; why: string }[];
  opened: string; // ISO date
}

const KEY_SETTINGS = 'waveforce/v3/settings';
const KEY_JOB = 'waveforce/v3/job';

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // too big to keep: drop the older copy too, or the next launch would open it as if it were this one
    try {
      localStorage.removeItem(key);
    } catch {
      /* storage unavailable */
    }
    return false;
  }
}

/** Crate settings as 3.1 shipped them, before they were tuned to the works' history. */
const EARLIER_DEFAULTS: Record<string, unknown> = { ring: 10, pile: 20, wall: 30, top: 40, sheet: 3, maxPile: 300, crateMaxSide: 2300, crateMaxH: 1000, crateMaxKg: 2000, board: 22, skid: 100 };

/** Clearances before the works' spacing rules (5 cm round nested gaskets, between stacks and to the walls). */
const GAPS_BEFORE: Record<string, unknown> = { ring: 15, pile: 10, wall: 10 };

/** The gap between stacks before it came back down to 10 mm (stacks apart; nested and wall clearances stay 50 mm). */
const GAPS_V3: Record<string, unknown> = { pile: 50 };

/** Saved settings carry this, so each upgrade of the defaults runs once and never resets a value chosen later. */
const SETTINGS_VERSION = 18;

/**
 * Before version 11: 50 mm nested and to the walls, 10 mm between stacks, a spiral wound gasket at least 1 % of its OD
 * high. Since, the works' rules: 40 mm nested, 35 mm between stacks and to the walls, each gasket its own thickness.
 */
const BEFORE_V11: Record<string, unknown> = { ring: 50, ringSmall: 50, pile: 10, wall: 50, bow: 0.01 };

/** Before version 13: 1 mm cardboard, 25 mm under a made-to-measure lid and 15 mm under a standard box's. Since: 3 mm, 1 inch under every lid. */
const BEFORE_V13: Record<string, unknown> = { sheet: 1, top: 25, sizeTop: 15 };

/** Before version 14: a sheet to every 5 gaskets, 35 mm to the crate walls. Since: a sheet under every gasket, 10 mm. */
const BEFORE_V14: Record<string, unknown> = { sheetEvery: 5, wall: 35 };

/** Settings as saved, with anything missing (a newer version's fields) from the defaults and anything dropped left out. */
export function loadSettings(): Settings {
  const s = read<Record<string, unknown>>(KEY_SETTINGS);
  if (!s) return DEFAULTS;
  const defaults = DEFAULTS as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = { ...defaults };
  for (const k of Object.keys(defaults)) if (k in s && typeof s[k] === typeof defaults[k]) out[k] = s[k];
  // settings saved before the tuned defaults: a value still at the old default moves to today's
  if (!(Number(s.version) >= 2)) for (const [k, was] of Object.entries(EARLIER_DEFAULTS)) if (s[k] === was) out[k] = defaults[k];
  // settings saved before the spacing rules: a clearance still at the old default moves to today's
  if (!(Number(s.version) >= 3)) for (const [k, was] of Object.entries(GAPS_BEFORE)) if (s[k] === was) out[k] = defaults[k];
  if (!(Number(s.version) >= 4)) for (const [k, was] of Object.entries(GAPS_V3)) if (s[k] === was) out[k] = defaults[k];
  // small gaskets go inside the big ones unless switched off: a setting saved while that was off by default follows
  if (!(Number(s.version) >= 5) && s.nestSmall === false) out.nestSmall = defaults.nestSmall;
  // nested gaskets 4–5 cm apart (the bore and each other), not 4": a clearance still at the 101.6 mm of versions 6 and 7
  // goes back to today's
  if (!(Number(s.version) >= 8)) for (const k of ['ring', 'ringSmall']) if (s[k] === 101.6) out[k] = defaults[k];
  // gaskets of different sizes never stand on one another (the works' rule): a setting version 9 turned on goes back off
  if (Number(s.version) === 9 && s.mixSizes === true) out.mixSizes = false;
  // the works' gaps and each gasket's own thickness: a value still at the old default moves to today's
  if (!(Number(s.version) >= 11)) for (const [k, was] of Object.entries(BEFORE_V11)) if (s[k] === was) out[k] = defaults[k];
  // crates in columns on the vehicle, three high, none across four: settings still at the old defaults follow
  if (!(Number(s.version) >= 7)) {
    if (s.tiers === 2) out.tiers = defaults.tiers;
    if (s.bridge === true) out.bridge = defaults.bridge;
  }
  // the vehicle list is the current catalogue, with the user's edits to any type kept by id
  const saved = new Map((Array.isArray(s.vehicles) ? (s.vehicles as Vehicle[]) : []).map((v) => [v.id, v]));
  out.vehicles = DEFAULTS.vehicles.map((v) => ({ ...v, ...(saved.get(v.id) ?? {}) }));
  // one cargo floor since version 12, the 40 ft HC container: a vehicle no longer on the list (or Auto) goes to it
  if (!(Number(s.version) >= 12) || !DEFAULTS.vehicles.some((v) => v.id === out.vehicleId)) out.vehicleId = DEFAULTS.vehicleId;
  // and crates stacked to 2 m, one footprint on its own, not three high: a value still at the old default moves on
  if (!(Number(s.version) >= 12) && s.tiers === 3) out.tiers = defaults.tiers;
  // 3 mm cardboard and an inch of headroom: values still at the old defaults move on
  if (!(Number(s.version) >= 13)) for (const [k, was] of Object.entries(BEFORE_V13)) if (s[k] === was) out[k] = defaults[k];
  // a cardboard under every gasket, 10 mm to the walls: values still at the old defaults move on
  if (!(Number(s.version) >= 14)) for (const [k, was] of Object.entries(BEFORE_V14)) if (s[k] === was) out[k] = defaults[k];
  // a sheet to every 3 gaskets (not under each): a value at either earlier default moves on
  if (!(Number(s.version) >= 15) && (s.sheetEvery === 1 || s.sheetEvery === 5)) out.sheetEvery = defaults.sheetEvery;
  // sizes up to 15 % apart stack (not 10): a value at the old default moves on
  if (!(Number(s.version) >= 16) && s.stackPct === 10) out.stackPct = defaults.stackPct;
  // and up to 25 % since version 17
  if (!(Number(s.version) >= 17) && (s.stackPct === 10 || s.stackPct === 15)) out.stackPct = defaults.stackPct;
  // the D-stack rules (December): any smaller size on a bigger with its outer radius 8 mm past the bore under it, nesting
  // by height in a D-stack, stacks of any size side by side, no cardboard for now — the packing rules a saved copy may
  // still hold from before (40 mm, 25 %, size groups) move to today's
  if (!(Number(s.version) >= 18))
    for (const k of ['stackPct', 'ringBear', 'ringWidth', 'sizeGroups', 'sizeBand', 'cardboard', 'crateFlat', 'stackLevel', 'stackEven', 'stackSizes', 'wall', 'mixSizes']) if (k in defaults) out[k] = defaults[k];
  return out as unknown as Settings;
}

export const saveSettings = (s: Settings) => write(KEY_SETTINGS, { ...s, version: SETTINGS_VERSION });

export function loadJob(): Job | null {
  const j = read<Job>(KEY_JOB);
  return j && Array.isArray(j.lines) ? j : null;
}

export const saveJob = (j: Job | null) => write(KEY_JOB, j);
