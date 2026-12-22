import { staleNoDoctor } from '@/lib/stale-facts';
import { conditionForAI } from '@/lib/condition-status';
import { aiLanguageName, languageInfo } from '@/lib/languages';
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * The person's profile, as a short block added to the system prompt of EVERY AI call
 * (runAI in ai.ts adds it for Gemma on the phone, the Google key and the Anthropic key, so every
 * entry point gets it: the Ask tab, hub agents via askAI, the Home mic, lab and pill readers).
 * Confirmed items are listed plainly; anything only suggested is marked "possible".
 *
 * Consent: when a cloud model (own key) is used and the person has not allowed sending their saved
 * list, only the language is sent, plus a note telling the AI to say once that answers are general.
 *
 * formatProfile and composeSystem are pure (checked by scripts/ai-selftest.ts with bun).
 * loadProfileSnapshot reads the phone's stores and is loaded lazily.
 */
import { isSensitiveName } from '@/lib/sensitive';
import { VA_INSURANCE_LABEL, vaAiRule } from '@/lib/va';

export type ProfileSnapshot = {
  name?: string;
  /** Who the chat is about when it isn't the person themselves, e.g. "their mother Ana". */
  about?: string;
  lang?: string;
  age?: string;
  sex?: string;
  insurance?: string[];
  area?: string;
  conditions?: string[];
  meds?: string[];
  allergies?: string[];
  careTeam?: string[];
  caresFor?: string[];
  /** Preferred pharmacy, last doctor visit and follow-up, blood type. */
  pharmacy?: string;
  lastVisit?: string;
  blood?: string;
  /** Height, weight over time, BMI, waist, smoking, alcohol, exercise (body-basics.ts bodyLine). */
  body?: string;
  /** Last dental visit and eye exam, the next ones, the glasses prescription (dental-eye.ts dentalEyeLine). */
  teethEyes?: string;
  /** Partner, kids, pets, home, work, who they look after (life-basics.ts lifeLine). */
  life?: string;
  /** The diabetes eating plan: carb goals and eating hours (diabetes-plan.ts planFact). */
  eatingPlan?: string;
  /** Personal facts by category ("fear: scared of needles") and how to adapt answers to them. */
  personal?: string[];
  adapt?: string[];
  readings?: string[];
  labs?: string[];
  money?: string[];
  goals?: string[];
  /** Suggested but not confirmed (from chat or "Possible:" facts). */
  possible?: string[];
};

export const PROFILE_HEADER = 'About the person (private profile; use it so every answer fits them):';
export const PROFILE_WITHHELD =
  'About the person: their saved health profile is private and was NOT shared with this cloud AI (their choice in AI settings). Answer in general terms, and say once, briefly, that they can allow sharing in AI settings for answers that fit them.';

const list = (xs?: string[]) => (xs ?? []).map((x) => x.trim()).filter(Boolean);

/** The compact profile block. Always starts with PROFILE_HEADER. */
export function formatProfile(p: ProfileSnapshot): string {
  const lines: string[] = [PROFILE_HEADER];
  const row = (label: string, xs?: string[]) => {
    const v = list(xs);
    if (v.length) lines.push(`- ${label}: ${v.join('; ')}`);
  };
  if (p.name) lines.push(`- Name: ${p.name}`);
  if (p.about) lines.push(`- This chat is about: ${p.about}`);
  if (p.lang) lines.push(`- Language: ${aiLanguageName(p.lang)}`);
  if (p.age || p.sex) lines.push(`- Age/sex: ${[p.age, p.sex].filter(Boolean).join(', ')}`);
  row('Insurance', p.insurance && p.insurance.length ? p.insurance : ['not saved (ask gently if it matters; many users have none)']);
  if (p.area) lines.push(`- Area: ${p.area}`);
  row('Conditions', p.conditions);
  row('Medicines', p.meds);
  row('Allergies', p.allergies);
  row('Care team', p.careTeam);
  if (p.pharmacy) lines.push(`- Pharmacy: ${p.pharmacy}`);
  if (p.lastVisit) lines.push(`- Last doctor visit: ${p.lastVisit}`);
  if (p.body) lines.push(`- ${p.body}`);
  if (p.teethEyes) lines.push(`- ${p.teethEyes}`);
  if (p.life) lines.push(`- ${p.life}`);
  if (p.eatingPlan) lines.push(`- ${p.eatingPlan} Use these numbers for food and carb answers.`);
  if (p.blood) lines.push(`- ${p.blood}`);
  row('About them', p.personal);
  row('Cares for', p.caresFor);
  row('Recent readings', p.readings);
  row('Lab results', p.labs);
  row('Money', p.money);
  row('Goals', p.goals);
  row('Possible (not confirmed, don’t treat as fact)', p.possible);
  for (const a of list(p.adapt)) lines.push(`- Adapt: ${a}`);
  const va = vaAiRule(p.insurance);
  if (va) lines.push(`- ${va}`);
  lines.push(
    'Make every answer personal: name their own medicines, conditions and situation ("Your rosuvastatin…", "Since you don’t have insurance…"), use their area for places and prices, and never repeat the whole list back.',
  );
  return lines.join('\n');
}

/**
 * The profile without private items (HIV, PrEP, opioid treatment, pregnancy, STIs, drug screens…;
 * sensitive.ts), for a cloud model: conditions, medicines, labs, personal facts and "possible" items
 * that match are left out.
 */
export function withoutSensitive(p: ProfileSnapshot): ProfileSnapshot {
  const keep = (xs?: string[]) => (xs ? xs.filter((x) => !isSensitiveName(x)) : xs);
  return { ...p, conditions: keep(p.conditions), meds: keep(p.meds), labs: keep(p.labs), personal: keep(p.personal), possible: keep(p.possible), readings: keep(p.readings), goals: keep(p.goals) };
}

/** Add the profile block to a system prompt. `withheld` = cloud model without consent to send the list. */
export function composeSystem(base: string, profile: string | null, withheld = false): string {
  if (withheld) return `${base}\n\n${PROFILE_WITHHELD}`;
  return profile ? `${base}\n\n${profile}` : base;
}

const POSSIBLE = /^possible:\s*/i;

/** Read the active person's profile from the phone. Never throws. */
export async function loadProfileSnapshot(): Promise<ProfileSnapshot> {
  const snap: ProfileSnapshot = {};
  try {
    const AsyncStorage = (require('@/lib/store') as typeof import('@/lib/store')).default;
    const { peopleReady, activePerson } = require('@/lib/people') as typeof import('@/lib/people');
    const { loadForm, toProfile } = require('@/lib/profile') as typeof import('@/lib/profile');
    const { loadFacts, CHECKS, displayName } = require('@/lib/memory') as typeof import('@/lib/memory');
    const { loadHousehold } = require('@/lib/household') as typeof import('@/lib/household');
    const { loadReadings } = require('@/lib/readings') as typeof import('@/lib/readings');
    const Engine = (require('@/lib/engine') as typeof import('@/lib/engine')).default;
    await peopleReady;
    const p = activePerson();
    const [f, facts, lang, h, readings] = await Promise.all([
      loadForm(p.id).catch(() => null),
      loadFacts(p.id).catch(() => []),
      AsyncStorage.getItem('hsl-lang').catch(() => null),
      p.id === 'me' ? loadHousehold().catch(() => null) : Promise.resolve(null),
      loadReadings(p.id).catch(() => []),
    ]);
    snap.lang = languageInfo(lang)?.code ?? 'en';
    if (p.id === 'me') {
      const me = displayName();
      if (me) snap.name = me;
    } else snap.about = `${p.name} (their ${p.relation})`;
    // The people they care for (family profiles), plus ZIP and insurance saved on the person, read the way people.ts does.
    const { dbAvailable } = require('@/lib/db') as typeof import('@/lib/db');
    let row: { zip: string | null; insurance: string | null; us_state: string | null } | null = null;
    let others: { id: string; name: string; relation: string }[] = [];
    if (dbAvailable) {
      const repo = require('@/lib/repo') as typeof import('@/lib/repo');
      others = await repo.people.list().catch(() => []);
      row = (await repo.people.get(p.id).catch(() => null)) ?? null;
    } else others = JSON.parse((await AsyncStorage.getItem('hsl-people').catch(() => null)) ?? '[]');
    others = others.filter((o) => o.id !== 'me' && o.id !== p.id);
    if (others.length) snap.caresFor = others.map((o) => `${o.name} (${o.relation})`);
    if (f) {
      if (f.age) snap.age = String(f.age);
      if (f.sex) snap.sex = f.sex === 'F' ? 'female' : 'male';
      snap.conditions = f.on.map((x) => CHECKS[x]).filter(Boolean);
      snap.meds = f.meds ? f.meds.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean) : [];
      if (f.allergy) snap.allergies = [f.allergy];
      const plan = Engine.plan(toProfile(f));
      snap.labs = plan.labs.map((l: { name: string; val: string | number; label: string }) => `${l.name} ${l.val} (${l.label})`);
    }
    // Saved lab results with dates and trends (lab-store.ts): imported reports and typed values.
    if (dbAvailable) {
      const { labProfileLines } = require('@/lib/lab-store') as typeof import('@/lib/lab-store');
      const lines = await labProfileLines(p.id).catch(() => [] as string[]);
      if (lines.length) snap.labs = [...(snap.labs ?? []), ...lines.map((l) => `saved result: ${l}`)];
    }
    // A condition the record lists as possible (condition-status.ts) goes with "possible", never with their conditions.
    const by = (k: string) => facts.filter((x) => x.kind === k && !x.unconfirmed && !POSSIBLE.test(x.text)).map((x) => x.text);
    snap.conditions = [...(snap.conditions ?? []), ...by('condition')];
    snap.meds = [...new Set([...(snap.meds ?? []), ...by('med')])];
    snap.allergies = [...new Set([...(snap.allergies ?? []), ...by('allergy')])];
    const INS: Record<string, string> = { none: 'none (uninsured)', medicaid: 'Medicaid', medicare: 'Medicare', employer: 'through work', marketplace: 'Marketplace plan', other: 'other plan' };
    snap.insurance = [...(row?.insurance && INS[row.insurance] ? [INS[row.insurance]] : []), ...by('insurance')];
    // VA coverage (the For veterans screen's switch, or a VA coverage row) so the AI offers VA options first.
    {
      const { loadIsVeteran } = require('@/lib/va-coverage') as typeof import('@/lib/va-coverage');
      if (await loadIsVeteran(p.id).catch(() => false)) snap.insurance = [VA_INSURANCE_LABEL, ...snap.insurance];
    }
    snap.careTeam = by('care');
    // The care team, pharmacy, last visit, blood type and personal facts from the record (You tab).
    try {
      const { loadYou } = require('@/lib/you') as typeof import('@/lib/you');
      const { careTeamOf, pharmaciesOf, staffByOrg, lastVisit } = require('@/lib/care-team') as typeof import('@/lib/care-team');
      const { LOOSE_ADAPT } = require('@/lib/care-parse') as typeof import('@/lib/care-parse');
      const { getBloodType } = require('@/lib/blood-type') as typeof import('@/lib/blood-type');
      const { bloodProfileLine } = require('@/data/blood-types') as typeof import('@/data/blood-types');
      const [d, blood] = await Promise.all([loadYou(p.id).catch(() => null), getBloodType(p.id).catch(() => null)]);
      if (d) {
        const team = careTeamOf(d).map((m) => [m.isPrimary ? 'primary: ' : '', m.name, m.role && m.role !== 'other' ? ` (${m.role})` : m.specialty ? ` (${m.specialty})` : '', m.practice ? `, ${m.practice}` : ''].join(''));
        const staff = staffByOrg(d).flatMap((o) => o.people.map((m) => `${m.name}${o.org ? ` at ${o.org}` : ''}${m.specialty ? ` (${m.specialty})` : ''}`));
        // A doctor on the record replaces an old "no regular doctor" answer.
        snap.careTeam = [...team, ...staff, ...snap.careTeam.filter((x) => !staleNoDoctor(x, team.length > 0))].slice(0, 10);
        const ph = pharmaciesOf(d)[0];
        if (ph) snap.pharmacy = ph.name;
        const v = lastVisit(d);
        if (v) snap.lastVisit = [v.date, v.doctor ? `with ${v.doctor}` : '', v.followUpOn ? `follow-up due ${v.followUpOn}` : ''].filter(Boolean).join(', ');
        const cats = new Set<string>();
        snap.personal = d.loose.filter((r) => !/^(Partner|Child|Pet|Home|Work|Looks after): /.test(r.title) && !/^Diabetes eating plan/.test(r.title)).slice(0, 12).map((r) => {
          const cat = r.values.category || 'other';
          cats.add(cat);
          return cat === 'other' ? r.title : `${cat}: ${r.title}`;
        });
        snap.adapt = [...cats].map((c) => (LOOSE_ADAPT as Record<string, string>)[c]).filter(Boolean);
      }
      const bl = bloodProfileLine(blood as never);
      if (bl) snap.blood = bl;
      const { loadBody, bodyLine } = require('@/lib/body-basics') as typeof import('@/lib/body-basics');
      const body = bodyLine(await loadBody(p.id).catch(() => null));
      if (body) snap.body = body;
      const { loadDentalEye } = require('@/lib/dental-eye-store') as typeof import('@/lib/dental-eye-store');
      const { dentalEyeLine } = require('@/lib/dental-eye') as typeof import('@/lib/dental-eye');
      const te = await loadDentalEye(p.id).then(dentalEyeLine).catch(() => '');
      if (te) snap.teethEyes = te;
      const { loadLife, lifeLine } = require('@/lib/life-basics') as typeof import('@/lib/life-basics');
      const life = lifeLine(await loadLife(p.id).catch(() => null));
      if (life) snap.life = life;
      // The diabetes eating plan (the Diabetes page): one line, so food answers use their own carb goals.
      if (dbAvailable) {
        const { planFact, planFromFacts } = require('@/lib/diabetes-plan') as typeof import('@/lib/diabetes-plan');
        const repo = require('@/lib/repo') as typeof import('@/lib/repo');
        const plan = planFromFacts(await repo.looseFacts.list(p.id).catch(() => []));
        if (plan) snap.eatingPlan = planFact(plan).text;
      }
    } catch {}
    snap.money = by('money');
    snap.goals = by('goal');
    snap.possible = [...facts.filter((x) => POSSIBLE.test(x.text)).map((x) => x.text.replace(POSSIBLE, '')), ...facts.filter((x) => x.unconfirmed).map((x) => conditionForAI(x.text, true))];
    const area = [row?.zip, row?.us_state ?? h?.state].filter(Boolean).join(', ');
    if (area) snap.area = area;
    if (h) {
      if (h.income) snap.money = [...snap.money, `household of ${h.size}, about $${Number(h.income).toLocaleString('en-US')} a year`];
    }
    snap.readings = readings.slice(0, 3).map((r) =>
      r.kind === 'bp' ? `BP ${r.sys}/${r.dia} on ${new Date(r.t).toLocaleDateString('en-US')}` : `sugar ${r.mgdl} mg/dL${r.fasting ? ' fasting' : ''} on ${new Date(r.t).toLocaleDateString('en-US')}`,
    );
  } catch {}
  return snap;
}

let cache: { at: number; text: string } | null = null;
/**
 * The formatted block for the active person, cached for a few seconds so a chat turn doesn't reread every store.
 * `noSensitive`: leave out private items (withoutSensitive), for a cloud model; never cached.
 */
export async function profileBlock(opts: { noSensitive?: boolean } = {}): Promise<string> {
  if (opts.noSensitive) return formatProfile(withoutSensitive(await loadProfileSnapshot()));
  if (cache && Date.now() - cache.at < 5000) return cache.text;
  const text = formatProfile(await loadProfileSnapshot());
  cache = { at: Date.now(), text };
  return text;
}
/** Call after the profile changes (Save on a "Remember this?" card) so the next answer sees it. */
export const forgetProfileBlock = () => {
  cache = null;
};
