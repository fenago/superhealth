/**
 * Fall-risk nudge: a plain sentence about the chance of falling, from the person's own phone checks (walking speed,
 * chair stands, up-and-go, balance sway), their changes from their own usual (health-graph/learn.ts
 * personalBaselineChanges), and medicines linked to falls (fall-risk-meds.ts).
 *
 * It is a RISK signal, never a fall prediction or a diagnosis: no percentages, no "you will fall", never says to
 * stop or change a medicine ("ask your doctor or pharmacist"). The rule is the published cut-points (CDC STEADI and
 * others, fall-risk-data.ts): a model trained on open datasets did not beat them by a real margin
 * (training/fall-risk/README.md), so the cut-points ship.
 *
 * Reads only (vitals, medicines, the person's age and sex); writes nothing. Null when there are no walking or
 * balance readings in the last year. `assessFallRisk` is pure (scripts/fall-risk-selftest.ts).
 */
import type { Sql } from '@/lib/pocket-graph/core/sql';
import { chairStandVerdict } from '@/lib/motion-checks-math';
import { translate, type MessageKey, type Vars } from '@/i18n';
import { FALL_CUTS, FALL_RISK_SOURCE_KEYS } from './fall-risk-data';
import { fallRiskMeds, type FallMed } from './fall-risk-meds';

const DAY_MS = 86_400_000;

/** The phone-check vitals this reads (exact names the check screens save). */
export const FALL_VITALS = {
  speed: 'Walking speed',
  cadence: 'Cadence',
  regularity: 'Step regularity',
  sway: 'Balance sway',
  chair: 'Chair stands in 30 s',
  tug: 'Timed up and go',
} as const;
type VitalKey = keyof typeof FALL_VITALS;

/** Every word shown comes from src/i18n/fallrisk.ts (en, es, ht; other languages through the app's usual lookup). */
const tr = (lang: string, key: string, vars?: Vars) => translate(`fallrisk.${key}` as MessageKey, lang, vars);

export type FallReading = { name: string; value: number; at: number; context?: string | null };
export type FallChange = { name: string; direction: 'higher' | 'lower' };
export type FallInputs = {
  age?: number | null;
  sex?: string | null;
  readings: readonly FallReading[];
  meds?: readonly { name: string; startedOn?: string | null; sensitive?: boolean }[];
  /** Changes from the person's own usual (personalBaselineChanges): vital name and direction. */
  changes?: readonly FallChange[];
  now?: number;
  /** The app's language (default English). */
  lang?: string;
};

export type FallSign = { vital: VitalKey; why: 'cut' | 'usual'; strength: 'core' | 'support'; value?: number };
export type FallRiskNudge = {
  /** higher: a published cut-point was crossed; some: only supporting signs or medicines; steady: nothing seen. */
  level: 'higher' | 'some' | 'steady';
  /** The plain sentence(s) to show. */
  text: string;
  signs: FallSign[];
  meds: FallMed[];
  sources: readonly string[];
};

const keyOf = (name: string): VitalKey | null => {
  const n = name.trim().toLowerCase();
  for (const [k, v] of Object.entries(FALL_VITALS) as [VitalKey, string][]) if (v.toLowerCase() === n) return k;
  return null;
};

/** A walking speed from a walked distance ("walked 10.0 m in 8 s"), not from step rhythm and height. */
const measuredSpeed = (context?: string | null) => !!context && /\bwalked\s+[\d.,]+\s*m\b/i.test(context);

const list = (xs: string[], and: string) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${and} ${xs[xs.length - 1]}`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Pure: the nudge from readings, medicines and changes. Null when there is no walking or balance reading in the last year. */
export function assessFallRisk(i: FallInputs): FallRiskNudge | null {
  const now = i.now ?? Date.now();
  const latest = new Map<VitalKey, FallReading>();
  for (const r of i.readings) {
    const k = keyOf(r.name);
    if (!k || !Number.isFinite(r.value) || r.value < 0 || !Number.isFinite(r.at)) continue;
    if (now - r.at > FALL_CUTS.maxAgeDays * DAY_MS) continue;
    const prev = latest.get(k);
    if (!prev || r.at > prev.at) latest.set(k, r);
  }
  // Every walking check also saves a walking speed, which carries the pace. Pace and regularity have no published
  // cut-point (regularity barely separated fallers in the open data: AUC 0.61, CI crossing 0.5), so on their own
  // they give no nudge; they still count through changes from the person's own usual.
  if (!latest.has('speed') && !latest.has('chair') && !latest.has('tug') && !latest.has('sway')) return null;

  const signs: FallSign[] = [];
  const tug = latest.get('tug');
  if (tug && tug.value >= FALL_CUTS.tugS) signs.push({ vital: 'tug', why: 'cut', strength: 'core', value: tug.value });
  const sp = latest.get('speed');
  if (sp && sp.value > 0 && sp.value < (measuredSpeed(sp.context) ? FALL_CUTS.speedMeasuredMs : FALL_CUTS.speedEstimatedMs)) signs.push({ vital: 'speed', why: 'cut', strength: 'core', value: sp.value });
  const ch = latest.get('chair');
  const sex = i.sex === 'M' || i.sex === 'F' ? i.sex : null;
  if (ch && chairStandVerdict(ch.value, i.age ?? null, sex) === 'below') signs.push({ vital: 'chair', why: 'cut', strength: 'core', value: ch.value });
  const sw = latest.get('sway');
  if (sw && sw.value > FALL_CUTS.swayMg) signs.push({ vital: 'sway', why: 'cut', strength: 'support', value: sw.value });
  // Changes from their own usual that point toward a higher chance of falling.
  const worse: Record<VitalKey, 'higher' | 'lower'> = { speed: 'lower', cadence: 'lower', regularity: 'lower', sway: 'higher', chair: 'lower', tug: 'higher' };
  for (const c of i.changes ?? []) {
    const k = keyOf(c.name);
    if (k && worse[k] === c.direction && !signs.some((s) => s.vital === k)) signs.push({ vital: k, why: 'usual', strength: 'support' });
  }
  const meds = fallRiskMeds(i.meds ?? [], now);
  const sensitive = new Set((i.meds ?? []).filter((m) => m.sensitive).map((m) => m.name.trim()));

  const core = signs.filter((s) => s.strength === 'core');
  const cut = signs.filter((s) => s.why === 'cut' && s.strength === 'support');
  const usual = signs.filter((s) => s.why === 'usual');
  const level: FallRiskNudge['level'] = core.length ? 'higher' : signs.length || meds.length ? 'some' : 'steady';

  const lang = i.lang || 'en';
  const and = tr(lang, 'and');
  const label = (k: VitalKey) => tr(lang, `v_${k}`);
  const parts: string[] = [];
  if (core.length) parts.push(tr(lang, core.length === 1 ? 'coreOne' : 'coreMany', { signs: list(core.map((x) => label(x.vital)), and) }));
  if (cut.length) parts.push(tr(lang, core.length ? 'supportCutAlso' : 'supportCut', { signs: list(cut.map((x) => label(x.vital)), and) }));
  const down = usual.filter((x) => worse[x.vital] === 'lower').map((x) => label(x.vital));
  const up = usual.filter((x) => worse[x.vital] === 'higher').map((x) => label(x.vital));
  if (down.length) parts.push(tr(lang, 'usualLower', { vitals: list(down, and) }));
  if (up.length) parts.push(tr(lang, 'usualHigher', { vitals: list(up, and) }));
  if (!core.length && (cut.length || usual.length)) parts.push(tr(lang, 'worthNext'));
  if (meds.length) {
    const shown = meds.filter((m) => !sensitive.has(m.name)).map((m) => m.name);
    const hidden = meds.length - shown.length;
    const who = shown.length ? (hidden ? list([...shown, tr(lang, 'hiddenAlso')], and) : list(shown, and)) : tr(lang, hidden > 1 ? 'hiddenMany' : 'hiddenOne');
    // What this kind of medicine can do, only when one medicine is named (never for one marked sensitive).
    const why = meds.length === 1 && shown.length === 1 ? ` (${tr(lang, `g_${meds[0].group}`)})` : '';
    parts.push(tr(lang, meds.length === 1 ? 'medOne' : 'medMany', { who: cap(who), why }));
  }
  if (level === 'steady') parts.push(tr(lang, 'steady'));
  return { level, text: parts.join(' '), signs, meds, sources: FALL_RISK_SOURCE_KEYS.map((k) => translate(k, lang)) };
}

// ---------------------------------------------------------------- the phone

let sqlOverride: Sql | null | undefined;
/** Tests: give the database directly (null = none). */
export function setFallRiskSql(s: Sql | null | undefined): void {
  sqlOverride = s;
}
function phoneSql(): Sql | null {
  if (sqlOverride !== undefined) return sqlOverride;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('@/lib/health-graph/runtime') as typeof import('@/lib/health-graph/runtime')).graphSql();
  } catch {
    return null;
  }
}

/**
 * The nudge for one person, from their saved readings, medicines and changes from their own usual. Null with no
 * database or no walking or balance readings. Reads only; nothing leaves the phone.
 */
export async function fallRiskNudge(personId: string, o: { now?: number; lang?: string } = {}): Promise<FallRiskNudge | null> {
  const sql = phoneSql();
  if (!sql) return null;
  const now = o.now ?? Date.now();
  const names = Object.values(FALL_VITALS);
  const vit = await sql
    .all<{ name: string; value_text: string; measured_on: string | null; measured_at: number | null; created_at: number | null; context: string | null }>(
      `SELECT name, value_text, measured_on, measured_at, created_at, context FROM vitals WHERE person_id = ? AND deleted_at IS NULL AND COALESCE(status, 'confirmed') <> 'rejected' AND name IN (${names.map(() => '?').join(', ')})`,
      personId,
      ...names,
    )
    .catch(() => []);
  const readings: FallReading[] = [];
  for (const r of vit) {
    const value = parseFloat(String(r.value_text).replace(/,/g, ''));
    const at = r.measured_at ? Number(r.measured_at) : r.measured_on ? Date.parse(`${r.measured_on.slice(0, 10)}T12:00:00Z`) : Number(r.created_at);
    if (Number.isFinite(value) && Number.isFinite(at)) readings.push({ name: r.name, value, at, context: r.context });
  }
  if (!readings.length) return null;
  const [p] = await sql.all<{ birth_year: number | null; sex: string | null }>('SELECT birth_year, sex FROM people WHERE id = ?', personId).catch(() => []);
  const age = p?.birth_year ? new Date(now).getUTCFullYear() - Number(p.birth_year) : null;
  const medRows = await sql
    .all<{ raw_text: string; display: string | null; started_on: string | null; stopped_on: string | null; sensitive: number | null; taking: string | null }>(
      "SELECT raw_text, display, started_on, stopped_on, sensitive, taking FROM medications WHERE person_id = ? AND deleted_at IS NULL AND COALESCE(status, 'confirmed') = 'confirmed'",
      personId,
    )
    .catch(() => []);
  const meds = medRows
    .filter((m) => !m.stopped_on && m.taking !== 'no' && m.taking !== 'never_started')
    .map((m) => ({ name: String(m.display || m.raw_text).trim(), startedOn: m.started_on, sensitive: !!m.sensitive }));
  let changes: FallChange[] = [];
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const learn = require('@/lib/health-graph/learn') as typeof import('@/lib/health-graph/learn');
    changes = ((await learn.personalBaselineChanges(personId)) ?? []).map((c) => ({ name: c.name, direction: c.direction }));
  } catch {
    changes = [];
  }
  let lang = o.lang;
  if (!lang) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      lang = await (require('@/lib/i18n') as typeof import('@/lib/i18n')).savedLang();
    } catch {
      lang = 'en';
    }
  }
  return assessFallRisk({ age, sex: p?.sex ?? null, readings, meds, changes, now, lang });
}
