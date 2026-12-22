import type { MessageKey } from '@/i18n';
import type { Cue } from '@/lib/cues';
import type { RankedItem, Say, SuggestionSource } from '@/lib/health-graph/learn';

/**
 * Home's suggestions from the on-phone graph model (build 50), each with one button that gets it done: see lab
 * prices, find a lower price, set a refill reminder, book a visit. Pure: checked by scripts/home-picks-selftest.ts.
 * The model's own rules (learn-rules.ts) already limited what can come in. This only chooses: at most 2, one per
 * promise, never a second card for what a care cue already says, never one the person turned down.
 */
export type HomePick = {
  id: string;
  promise: 'doctor' | 'medicine' | 'labs';
  title: MessageKey;
  vars: Record<string, string>;
  /** Variables that are themselves translated words (the test or step name). */
  word?: { slot: string; key: MessageKey };
  why: { key: MessageKey; vars: Record<string, string> };
  action: MessageKey;
  route: string;
  source: SuggestionSource;
};

type Med = { medicine: string; because: Say[]; source: SuggestionSource };
export type HomePickInput = {
  labs: RankedItem[] | null;
  early: RankedItem[] | null;
  steps: RankedItem[] | null;
  savings: Med[] | null;
  refills: Med[] | null;
  visit: { because: Say[]; source: SuggestionSource } | null;
  /** The care cues the person has now (cues.ts). */
  cues: Pick<Cue, 'id' | 'promise'>[];
  /** Their saved doctor's page, or null. */
  doctorRoute: string | null;
  /** Names already in the refill tracker. */
  tracked: string[];
  /** Pick ids turned down, with the time they may come back. */
  hidden: Record<string, number>;
  now: number;
};

/** Lab groups Home may name, and the test to price (data/lab-catalog.ts). No entry = ask the doctor instead. */
const LABS: Record<string, string | null> = { a1c: 'a1c', lipid_panel: 'lipid', metabolic_panel: 'cmp', egfr: 'cmp', liver_panel: 'cmp', cbc: 'cbc', tsh: 'tsh', urine_albumin: null, inr: null };
const EARLY: Record<string, { word: MessageKey; action: MessageKey; route: string }> = {
  diabetes: { word: 'home.pickCheck_a1c', action: 'home.pickLabGo', route: '/tools/lab-tests?test=a1c' },
  kidney_disease: { word: 'home.pickCheck_kidney', action: 'home.pickLabGo', route: '/tools/lab-tests?test=cmp' },
  high_blood_pressure: { word: 'home.pickBp', action: 'home.pickBpGo', route: '/tools/meter' },
};
/** Steps Home may name. Mood, alcohol and anything private stay on the person's own screens. */
const SHOTS = ['flu_vaccine', 'covid_vaccine', 'tetanus_vaccine', 'pneumococcal_vaccine', 'shingles_vaccine'];
const VISITS = ['wellness_visit', 'check_up', 'colon_screening', 'mammogram', 'bone_density', 'medicine_review'];

/** Conditions that are a real reason for the tests and visits above. The model's other links are patterns, not reasons ("cholesterol, because you take alendronate"). */
const REASON = /diabet|blood pressure|hypertens|cholesterol|lipid|kidney|heart|coronary|thyroid|an(a)?emia|liver|asthma|copd|osteopor/i;

/**
 * "Because …" in the person's language: only a reason a doctor would recognize, else "your records". With no
 * reason at all (nothing saved yet, so nothing in the records pushed it), it says many adults need it instead,
 * never "based on the records on this phone".
 */
export function pickWhy(because: Say[]): HomePick['why'] {
  if (!because.length) return { key: 'home.pickWhyMany', vars: {} };
  for (const b of because) {
    const name = String(b.vars.name ?? '');
    if (b.key === 'learn.becauseListed' && REASON.test(name)) return { key: 'home.pickWhyListed', vars: { name } };
    if (b.key === 'learn.becauseOf' && b.vars.what === 'your age') return { key: 'home.pickWhyAge', vars: {} };
  }
  return { key: 'home.pickWhyRecords', vars: {} };
}

/** Sold without a prescription for a few dollars: a price search would not help. */
export const CHEAP_MEDS = /aspirin|ibuprofen|acetaminophen|tylenol|naproxen|ferrous|vitamin|calcium|folic|melatonin|loratadine|cetirizine|antacid|senna|docusate|fish oil|multivit/i;

/** "Metformin HCl 1000 mg, twice daily with meals" → "Metformin HCl": short enough for a card and a price search. */
export const shortMed = (s: string) =>
  s
    .replace(/^prescription for\s+/i, '')
    .replace(/\s*[,(·].*$/, '')
    .replace(/\s+\d[\d.,/]*\s*(mg|mcg|g|ml|units?|iu|%).*$/i, '')
    .trim();

export function pickForHome(i: HomePickInput): HomePick[] {
  const all: HomePick[] = [];
  const doctor = i.doctorRoute ?? '/need/doctor';
  const said = (p: Cue['promise']) => i.cues.some((c) => c.promise === p && c.id !== 'pharmacy');

  if (!said('labs')) {
    for (const l of i.labs ?? []) {
      if (!(l.item in LABS)) continue;
      const test = LABS[l.item];
      all.push({
        id: `lab-${l.item}`, promise: 'labs', title: 'home.pickLab', vars: {}, word: { slot: 'test', key: `home.pickLab_${l.item}` as MessageKey },
        why: pickWhy(l.because), action: test ? 'home.pickLabGo' : 'home.pickVisitGo', route: test ? `/tools/lab-tests?test=${test}` : doctor, source: l.source,
      });
    }
    for (const e of i.early ?? []) {
      const x = EARLY[e.item];
      if (x) all.push({ id: `early-${e.item}`, promise: 'labs', title: 'home.pickEarly', vars: {}, word: { slot: 'check', key: x.word }, why: pickWhy(e.because), action: x.action, route: x.route, source: e.source });
    }
  }
  const tracked = i.tracked.map((x) => shortMed(x).toLowerCase());
  for (const m of i.refills ?? []) {
    const name = shortMed(m.medicine);
    if (name && !tracked.includes(name.toLowerCase()))
      all.push({ id: `refill-${name.toLowerCase()}`, promise: 'medicine', title: 'home.pickRefill', vars: { name }, why: { key: 'home.pickWhyRecords', vars: {} }, action: 'home.pickRefillGo', route: '/tools/refills', source: m.source });
  }
  for (const m of i.savings ?? []) {
    const name = shortMed(m.medicine);
    if (name && !CHEAP_MEDS.test(name))
      all.push({ id: `save-${name.toLowerCase()}`, promise: 'medicine', title: 'home.pickSave', vars: { name }, why: { key: 'home.pickSaveWhy', vars: {} }, action: 'home.pickSaveGo', route: `/tools/cheaper?q=${encodeURIComponent(name)}`, source: m.source });
  }
  {
    const cue = said('doctor'); // it already sends them to a doctor; a shot or a dentist is something else
    for (const s of i.steps ?? []) {
      const shot = SHOTS.includes(s.item);
      const dentist = s.item === 'dental_cleaning';
      if (!shot && !dentist && (cue || !VISITS.includes(s.item))) continue;
      all.push({
        id: `step-${s.item}`, promise: 'doctor', title: 'home.pickStep', vars: {}, word: { slot: 'step', key: `home.pickStep_${s.item}` as MessageKey },
        why: pickWhy(s.because), action: shot ? 'home.pickShotGo' : dentist ? 'home.pickDentistGo' : 'home.pickVisitGo', route: shot ? '/tools/prevention' : dentist ? '/tools/nearby' : doctor, source: s.source,
      });
    }
    if (i.visit && !cue) all.push({ id: 'visit', promise: 'doctor', title: 'home.pickVisit', vars: {}, why: pickWhy(i.visit.because), action: 'home.pickVisitGo', route: doctor, source: i.visit.source });
  }
  const out: HomePick[] = [];
  for (const p of all) {
    if (out.length === 2) break;
    if ((i.hidden[p.id] ?? 0) > i.now || out.some((o) => o.promise === p.promise)) continue;
    out.push(p);
  }
  return out;
}
