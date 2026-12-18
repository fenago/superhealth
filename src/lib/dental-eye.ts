/**
 * Teeth and eyes (owner, from a tester coming back from the dentist): the last dental visit and eye exam, what was
 * done, the glasses or contact lens prescription, and when the next one is due. Shown in Body basics
 * (components/dental-eye-card.tsx), read by the AI (ai-profile.ts) and by "Your next step" (next-steps/build.ts).
 *
 * All of it is saved as the records the health graph is built from (AGENTS.md: all personal data goes into the graph):
 *  - a visit → visit_summaries ("Dental visit: cleaning, X-rays" / "Eye exam: dilated"), with the dentist or eye doctor,
 *    what was found and the next visit as a follow-up;
 *  - work done (a filling, crown, root canal, cataract surgery…) → procedures, one row each, dated;
 *  - a prescription or eye pressure → vitals ("Glasses prescription (right eye)" "-2.25 -0.50 x 180");
 *  - "I wear glasses / contacts" → one lifestyle fact (tag eye:wear).
 * So nothing lives only in kv, and an import, a chat or a snapped paper that saves the same records shows here too.
 *
 * The planning, reading back, due dates and reasons are pure (scripts/dental-eye-selftest.ts). Never a diagnosis:
 * the reasons say what the person's own record shows and who to tell, never "stop" or "change" a medicine.
 */
import { isSensitiveName } from '@/lib/sensitive';

export type Area = 'dental' | 'eye';

/** What a dental visit can include. The first four are the visit itself; the rest are work, saved as procedures too. */
export const DENTAL_DONE = ['cleaning', 'exam', 'xrays', 'deep_cleaning', 'filling', 'crown', 'root_canal', 'extraction', 'implant', 'braces', 'night_guard', 'whitening'] as const;
export const EYE_DONE = ['exam', 'dilated', 'glasses_rx', 'contacts_rx', 'pressure', 'retina_photo', 'laser', 'cataract', 'injection'] as const;
export type DentalDone = (typeof DENTAL_DONE)[number];
export type EyeDone = (typeof EYE_DONE)[number];
export type Done = DentalDone | EyeDone;

/** Stable English names in the records (the graph, the AI and other screens read these words). */
export const DONE_NAME: Record<Area, Partial<Record<Done, string>>> = {
  dental: { cleaning: 'cleaning', exam: 'exam', xrays: 'X-rays', deep_cleaning: 'deep cleaning (scaling and root planing)', filling: 'filling', crown: 'crown', root_canal: 'root canal', extraction: 'extraction (tooth pulled)', implant: 'implant', braces: 'braces', night_guard: 'night guard', whitening: 'whitening' },
  eye: { exam: 'eye exam', dilated: 'dilated eye exam', glasses_rx: 'glasses prescription', contacts_rx: 'contact lens fitting', pressure: 'eye pressure check', retina_photo: 'retina photos', laser: 'eye laser treatment', cataract: 'cataract surgery', injection: 'eye injection' },
};
/** Work that is also a procedure row (its own date in the graph). */
const WORK: Record<Area, Done[]> = {
  dental: ['deep_cleaning', 'filling', 'crown', 'root_canal', 'extraction', 'implant', 'braces'],
  eye: ['laser', 'cataract', 'injection'],
};

export const VISIT_PREFIX: Record<Area, string> = { dental: 'Dental visit', eye: 'Eye exam' };

/** One eye's prescription: plain numbers (sphere and cylinder in steps of 0.25, axis 0–180). */
export type EyeRx = { sph?: number; cyl?: number; axis?: number; add?: number };
export type VisitInput = {
  area: Area;
  /** YYYY-MM-DD, or YYYY-MM / YYYY when that's all they know. */
  on: string;
  done: Done[];
  /** The dentist or eye doctor, as saved on the care team or typed. */
  doctor?: string;
  /** What they found, in the person's words ("2 cavities", "gums look good"). */
  found?: string;
  /** Tooth number or which eye, for the work. */
  where?: string;
  rx?: { kind: 'glasses' | 'contacts'; right?: EyeRx; left?: EyeRx };
  /** Eye pressure, mmHg. */
  pressure?: { right?: number; left?: number };
  /** When they said to come back, YYYY-MM-DD; else the usual time is used. */
  next?: string;
};

export type Plan = {
  visit: { summary: string; visited_on: string; doctor: string | null; found: string | null; tests: string | null; follow_up: string; follow_up_on: string };
  procedures: { name: string; done_on: string; notes: string | null; facility: string | null }[];
  vitals: { name: string; value_text: string; unit: string; measured_on: string }[];
};

const sign = (n: number) => (n > 0 ? `+${n.toFixed(2)}` : n === 0 ? 'plano' : n.toFixed(2));
/** "-2.25 -0.50 x 180 add +2.00": the order every eye doctor writes it. */
export function rxText(r: EyeRx): string {
  const bits: string[] = [];
  if (r.sph != null) bits.push(sign(r.sph));
  if (r.cyl != null && r.cyl !== 0) bits.push(`${r.cyl.toFixed(2)}${r.axis != null ? ` x ${Math.round(r.axis)}` : ''}`);
  if (r.add != null && r.add > 0) bits.push(`add ${sign(r.add)}`);
  return bits.join(' ');
}
/** A typed lens number: "-2.25", "2.5", "+1", "pl" → steps of 0.25 between -30 and +30. */
export function lensNum(s: string): number | undefined {
  const t = s.trim().toLowerCase().replace(',', '.').replace(/[−–]/g, '-');
  if (!t) return undefined;
  if (/^(pl|plano|0)$/.test(t)) return 0;
  const n = Number(t);
  if (!Number.isFinite(n) || Math.abs(n) > 30) return undefined;
  return Math.round(n * 4) / 4;
}
/** An axis typed as a plain number, 1–180. */
export const axisNum = (s: string) => {
  const n = Number(s.trim());
  return Number.isInteger(n) && n >= 0 && n <= 180 ? n : undefined;
};

const addDays = (day: string, days: number) => new Date(Date.parse(`${full(day)}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** A partial date as a day for the math: 2025 → 2025-07-01, 2025-03 → 2025-03-15. */
const full = (d: string) => (/^\d{4}$/.test(d) ? `${d}-07-01` : /^\d{4}-\d{2}$/.test(d) ? `${d}-15` : d);

/** The records one visit becomes. Pure. */
export function visitPlan(v: VisitInput, nextDays: number): Plan {
  const names = DONE_NAME[v.area];
  const done = [...new Set(v.done)].filter((d) => names[d]);
  // "Eye exam: dilated", never "Eye exam: eye exam".
  const said = v.area === 'eye' ? done.filter((d) => d !== 'exam') : done;
  const summary = `${VISIT_PREFIX[v.area]}${said.length ? `: ${said.map((d) => names[d]).join(', ')}` : ''}`;
  const tests = done.filter((d) => d === 'xrays' || d === 'retina_photo' || d === 'pressure').map((d) => names[d]!);
  const nextOn = v.next && /^\d{4}-\d{2}-\d{2}$/.test(v.next) ? v.next : addDays(v.on, nextDays);
  const plan: Plan = {
    visit: {
      summary,
      visited_on: v.on,
      doctor: v.doctor?.trim() || null,
      found: v.found?.trim() || null,
      tests: tests.length ? tests.join(', ') : null,
      follow_up: v.area === 'dental' ? 'Next dental visit' : 'Next eye exam',
      follow_up_on: nextOn,
    },
    procedures: WORK[v.area]
      .filter((d) => done.includes(d))
      .map((d) => ({ name: v.area === 'dental' ? `Dental ${names[d]}` : names[d]!.replace(/^./, (c) => c.toUpperCase()), done_on: v.on, notes: v.where?.trim() || null, facility: v.doctor?.trim() || null })),
    vitals: [],
  };
  const day = /^\d{4}-\d{2}-\d{2}$/.test(v.on) ? v.on : full(v.on);
  if (v.rx) {
    const label = v.rx.kind === 'contacts' ? 'Contact lens prescription' : 'Glasses prescription';
    for (const [side, r] of [['right', v.rx.right], ['left', v.rx.left]] as const) {
      const text = r ? rxText(r) : '';
      if (text) plan.vitals.push({ name: `${label} (${side} eye)`, value_text: text, unit: 'D', measured_on: day });
    }
  }
  for (const [side, p] of [['right', v.pressure?.right], ['left', v.pressure?.left]] as const)
    if (p != null && p >= 5 && p <= 60) plan.vitals.push({ name: `Eye pressure (${side} eye)`, value_text: String(Math.round(p)), unit: 'mmHg', measured_on: day });
  return plan;
}

/* ---------------- reading back ---------------- */

/** Dental or eye care in a visit, a procedure or a doctor's name (en/es/ht). */
const DENTAL = /\b(dental|dentist|dentista|dentures?|teeth|tooth|orthodont|periodont|endodont|oral surg|root canal|cavit(y|ies)|gums?\b|braces\b|dientes|muelas?|limpieza dental|enc[ií]as|dantis)/i;
const EYE = /\b(eyes?\b|ophthalm|optomet|optician|retina|glaucoma|cataract|eyeglasses|glasses prescription|contact lens|vision exam|ojos?\b|oftalm|optometr|anteojos|zye\b|doktè je)/i;

export function areaOf(text: string | null | undefined): Area | null {
  const t = text ?? '';
  if (!t.trim()) return null;
  if (t.startsWith(VISIT_PREFIX.dental)) return 'dental';
  if (t.startsWith(VISIT_PREFIX.eye)) return 'eye';
  // "Eye exam" before "dental" so "eye exam, no dental" is an eye visit; then dental words.
  const e = EYE.test(t);
  const d = DENTAL.test(t);
  return e && !d ? 'eye' : d && !e ? 'dental' : e && d ? (t.search(EYE) < t.search(DENTAL) ? 'eye' : 'dental') : null;
}

type VisitLike = { id: string; title: string; values: Record<string, string>; createdAt: number };
type VitalLike = { title: string; values: Record<string, string> };

export type AreaState = {
  last?: { on: string; what: string; doctor: string; id: string };
  /** The next visit: what the dentist or eye doctor said, else the usual time from the last visit. */
  nextOn?: string;
  /** Days between visits used for the due date (the reasons below can shorten it). */
  every: number;
  /** Past `nextOn`, or never had one at all as an adult. */
  due: boolean;
  /** Why the usual time is shorter for this person (keys into teeth.*), from their own record. */
  because: string[];
};
export type DentalEye = {
  dental: AreaState;
  eye: AreaState & { glasses?: { right?: string; left?: string; on: string }; contacts?: { right?: string; left?: string; on: string }; pressure?: { right?: string; left?: string; on: string }; wears?: 'glasses' | 'contacts' | 'both' | 'none' };
  /** Things to tell the dentist or eye doctor, from their medicines (keys into teeth.*, with the medicine). */
  tell: { area: Area; key: string; med: string }[];
  /** The quick questions answered (QUICK). */
  quick?: QuickAnswers;
};

export type Context = {
  today: string;
  age?: number;
  conditions: string[];
  meds: string[];
  smokes?: boolean;
  wears?: 'glasses' | 'contacts' | 'both' | 'none';
  /** The quick questions answered (QUICK). */
  quick?: QuickAnswers;
};

const DIABETES = /diabet|\bdm2?\b|a1c|prediabet|az[uú]car alta|dyabèt/i;
const BLOOD_THIN = /\b(warfarin|coumadin|jantoven|apixaban|eliquis|rivaroxaban|xarelto|dabigatran|pradaxa|edoxaban|savaysa|clopidogrel|plavix|prasugrel|effient|ticagrelor|brilinta)\b/i;
const BONE = /\b(alendronate|fosamax|risedronate|actonel|atelvia|ibandronate|boniva|zoledronic|reclast|zometa|denosumab|prolia|xgeva)\b/i;
const HCQ = /\b(hydroxychloroquine|plaquenil)\b/i;
const STEROID = /\b(prednisone|prednisolone|methylprednisolone|medrol|dexamethasone)\b/i;
const DRY_MOUTH = /\b(oxybutynin|ditropan|amitriptyline|nortriptyline|diphenhydramine|benadryl|hydroxyzine|tolterodine|detrol|scopolamine)\b/i;
const first = (re: RegExp, meds: string[]) => meds.find((m) => re.test(m) && !isSensitiveName(m));

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(`${full(to)}T12:00:00Z`) - Date.parse(`${full(from)}T12:00:00Z`)) / DAY);

/** How often, from the person's own record. Dental: every 6 months. Eye: every 2 years; every year with diabetes, contacts, a medicine that needs it, or from 65. */
export function cadence(area: Area, c: Context): { every: number; because: string[] } {
  const because: string[] = [];
  if (area === 'dental') {
    if (c.conditions.some((x) => DIABETES.test(x))) because.push('becDiabetesGums');
    if (c.smokes) because.push('becSmokeGums');
    if (c.quick?.['tooth:gums'] === 'bleed') because.push('becGumsBleed');
    return { every: 182, because };
  }
  if (c.conditions.some((x) => DIABETES.test(x))) because.push('becDiabetesEyes');
  if (c.wears === 'contacts' || c.wears === 'both') because.push('becContacts');
  if (first(HCQ, c.meds)) because.push('becHcq');
  if ((c.age ?? 0) >= 65) because.push('becAge');
  return { every: because.length ? 365 : 730, because };
}

/** The last visit, the next one and the reasons, from the records. Pure. */
export function dentalEyeFrom(visits: VisitLike[], procedures: VisitLike[], vitals: VitalLike[], c: Context): DentalEye {
  const out: DentalEye = { dental: { every: 182, due: false, because: [] }, eye: { every: 730, due: false, because: [] }, tell: [] };
  for (const area of ['dental', 'eye'] as const) {
    const st = out[area];
    const cad = cadence(area, c);
    st.every = cad.every;
    st.because = cad.because;
    const mine = visits
      .filter((v) => areaOf(`${v.title} ${v.values.doctor ?? ''}`) === area)
      .map((v) => ({ v, on: v.values.visited_on || new Date(v.createdAt).toISOString().slice(0, 10) }))
      .sort((a, b) => full(b.on).localeCompare(full(a.on)) || b.v.createdAt - a.v.createdAt);
    const work = procedures.filter((p) => areaOf(p.title) === area && p.values.done_on).sort((a, b) => full(b.values.done_on).localeCompare(full(a.values.done_on)));
    const top = mine[0];
    if (top) st.last = { on: top.on, what: top.v.title.replace(new RegExp(`^${VISIT_PREFIX[area]}:?\\s*`), ''), doctor: top.v.values.doctor ?? '', id: top.v.id };
    else if (work[0]) st.last = { on: work[0].values.done_on, what: work[0].title, doctor: work[0].values.facility ?? '', id: work[0].id };
    if (st.last) {
      const said = top?.v.values.follow_up_on;
      const usual = new Date(Date.parse(`${full(st.last.on)}T12:00:00Z`) + st.every * DAY).toISOString().slice(0, 10);
      st.nextOn = said && /^\d{4}-\d{2}-\d{2}$/.test(said) && said < usual ? said : usual;
      st.due = st.nextOn <= c.today;
    } else st.due = (c.age ?? 18) >= 18;
  }
  // The newest prescription and pressure, per kind.
  const newest = (re: RegExp) => {
    const rows = vitals.filter((v) => re.test(v.title) || re.test(v.values.name ?? ''));
    if (!rows.length) return undefined;
    const on = rows.map((r) => r.values.measured_on ?? '').sort().pop() ?? '';
    const side = (s: 'right' | 'left') => rows.filter((r) => (r.values.measured_on ?? '') === on && new RegExp(`\\(${s} eye\\)`).test(r.values.name ?? r.title)).map((r) => r.values.value_text)[0];
    return { right: side('right'), left: side('left'), on };
  };
  out.eye.glasses = newest(/^Glasses prescription/);
  out.eye.contacts = newest(/^Contact lens prescription/);
  out.eye.pressure = newest(/^Eye pressure/);
  out.eye.wears = c.wears;
  out.quick = c.quick;
  // Tell the dentist / eye doctor: from their own medicines.
  const tell = (area: Area, key: string, re: RegExp) => {
    const m = first(re, c.meds);
    if (m) out.tell.push({ area, key, med: m });
  };
  tell('dental', 'tellBlood', BLOOD_THIN);
  tell('dental', 'tellBone', BONE);
  tell('dental', 'tellDryMouth', DRY_MOUTH);
  tell('eye', 'tellHcq', HCQ);
  tell('eye', 'tellSteroid', STEROID);
  return out;
}

/** A medicine the dentist or eye doctor should hear about (the quiet link on its row), or null. Pure. */
export function careNoteForMed(name: string): { area: Area; key: string } | null {
  if (isSensitiveName(name)) return null;
  if (BLOOD_THIN.test(name)) return { area: 'dental', key: 'tellBlood' };
  if (BONE.test(name)) return { area: 'dental', key: 'tellBone' };
  if (HCQ.test(name)) return { area: 'eye', key: 'tellHcq' };
  return null;
}

/** One line for the AI profile, or '' when nothing is known. */
export function dentalEyeLine(d: DentalEye): string {
  const bits: string[] = [];
  if (d.dental.last) bits.push(`last dental visit ${d.dental.last.on}${d.dental.last.what ? ` (${d.dental.last.what})` : ''}${d.dental.last.doctor ? ` with ${d.dental.last.doctor}` : ''}`);
  if (d.dental.nextOn) bits.push(`next dental visit about ${d.dental.nextOn}`);
  if (d.eye.last) bits.push(`last eye exam ${d.eye.last.on}${d.eye.last.what ? ` (${d.eye.last.what})` : ''}`);
  if (d.eye.nextOn) bits.push(`next eye exam about ${d.eye.nextOn}`);
  const rx = (n: string, r?: { right?: string; left?: string; on: string }) => (r && (r.right || r.left) ? `${n} ${r.on}: right ${r.right ?? '?'}, left ${r.left ?? '?'}` : '');
  bits.push(rx('glasses prescription', d.eye.glasses), rx('contact lens prescription', d.eye.contacts), rx('eye pressure (mmHg)', d.eye.pressure));
  if (d.eye.wears && d.eye.wears !== 'none') bits.push(`wears ${d.eye.wears === 'both' ? 'glasses and contacts' : d.eye.wears}`);
  for (const [tag, option] of Object.entries(d.quick ?? {})) {
    const words = (QUICK[tag as QuickTag].options as Record<string, string>)[option as string];
    if (words) bits.push(words.toLowerCase());
  }
  const line = bits.filter(Boolean).join('; ');
  return line ? `Teeth and eyes: ${line}` : '';
}

/** How long ago, for the card: in days, or null when the date can't be read. */
export const daysSince = (on: string, today: string) => {
  const n = days(on, today);
  return Number.isFinite(n) ? n : null;
};

/* ---------------- the lifestyle fact: glasses or contacts ---------------- */
export const WEAR_TAG = 'eye:wear';
export const WEAR_TEXT: Record<NonNullable<Context['wears']>, string> = { glasses: 'Wears glasses', contacts: 'Wears contact lenses', both: 'Wears glasses and contact lenses', none: 'Does not wear glasses or contacts' };
export const wearOf = (text: string): Context['wears'] => (Object.keys(WEAR_TEXT) as (keyof typeof WEAR_TEXT)[]).find((k) => WEAR_TEXT[k] === text);

/* ---------------- quick questions: one lifestyle fact each, replaced on change ---------------- */
/**
 * Short answers that say a lot (owner): missing teeth, wisdom teeth, bleeding gums, and whether they have their
 * last glasses prescription. Each answer is one fact in the record (stable English words, found by its text like
 * WEAR_TEXT), so the graph, the AI and the due dates read them.
 */
export const QUICK = {
  'tooth:missing': { area: 'dental', options: { none: 'No missing teeth', few: 'Missing 1 or 2 teeth', many: 'Missing 3 or more teeth', dentures: 'Wears dentures' } },
  'tooth:wisdom': { area: 'dental', options: { have: 'Still has wisdom teeth', removed: 'Wisdom teeth removed', some: 'Some wisdom teeth removed', unsure: 'Not sure about wisdom teeth' } },
  'tooth:gums': { area: 'dental', options: { bleed: 'Gums bleed when brushing or flossing', fine: 'Gums do not bleed when brushing' } },
  'eye:rx': { area: 'eye', options: { have: 'Has a copy of their last glasses prescription', none: 'Does not have their last glasses prescription' } },
} as const satisfies Record<string, { area: Area; options: Record<string, string> }>;
export type QuickTag = keyof typeof QUICK;
export type QuickAnswers = { [K in QuickTag]?: keyof (typeof QUICK)[K]['options'] };
/** The question and option a saved fact's text answers, or null. Pure. */
export function quickOf(text: string): { tag: QuickTag; option: string } | null {
  for (const tag of Object.keys(QUICK) as QuickTag[])
    for (const [option, words] of Object.entries(QUICK[tag].options)) if (words === text) return { tag, option };
  return null;
}
/** The answers in a person's facts (the newest one per question). Pure. */
export function quickFrom(texts: string[]): QuickAnswers {
  const out: Record<string, string> = {};
  for (const x of texts) {
    const q = quickOf(x);
    if (q) out[q.tag] = q.option;
  }
  return out as QuickAnswers;
}

/* ---------------- a snapped paper: CDT codes on a dental receipt or estimate ---------------- */
const CDT: [RegExp, DentalDone][] = [
  [/\bD0(1[2-8]\d)\b/, 'exam'],
  [/\bD0(2[1-7]\d|3[0-3]\d)\b/, 'xrays'],
  [/\bD11(10|20)\b/, 'cleaning'],
  [/\bD434[1-2]\b/, 'deep_cleaning'],
  [/\bD2(1[4-6]\d|3[3-9]\d)\b/, 'filling'],
  [/\bD2(7[1-9]\d|9[5-6]\d)\b/, 'crown'],
  [/\bD3(3[1-3]\d)\b/, 'root_canal'],
  [/\bD7(1[1-4]\d|2[1-5]\d)\b/, 'extraction'],
  [/\bD60(1\d|6\d)\b/, 'implant'],
  [/\bD8(0\d\d|6\d\d)\b/, 'braces'],
  [/\bD994[0-4]\b/, 'night_guard'],
  [/\bD997[2-5]\b/, 'whitening'],
];
/** The dental work named by CDT codes on a receipt or estimate ("D1110", "D2391"). Pure. */
export function cdtDone(text: string): DentalDone[] {
  const out = new Set<DentalDone>();
  for (const [re, d] of CDT) if (new RegExp(re.source, 'g').test(text)) out.add(d);
  return [...out];
}
/** Words on a paper or said in chat → what was done. */
export function doneFromWords(area: Area, text: string): Done[] {
  const t = text.toLowerCase();
  const out = new Set<Done>(area === 'dental' ? cdtDone(text) : []);
  const W: [RegExp, Done][] =
    area === 'dental'
      ? [[/clean|prophy|limpieza/, 'cleaning'], [/x-?ray|radiograph|bitewing|panoramic|radiograf/, 'xrays'], [/scaling|root planing|deep clean/, 'deep_cleaning'], [/filling|composite|amalgam|empaste|obturaci/, 'filling'], [/crown|corona/, 'crown'], [/root canal|endodon|conducto/, 'root_canal'], [/extract|pulled|extracci/, 'extraction'], [/implant/, 'implant'], [/braces|orthodon|frenos|brackets/, 'braces'], [/night guard|mouth guard|guarda/, 'night_guard'], [/whiten|blanquea/, 'whitening'], [/\bexam|evaluation|checkup|check-up|revisi[oó]n/, 'exam']]
      : [[/dilat/, 'dilated'], [/glasses|spectacle|\bsph\b|\bcyl\b|lentes|anteojos/, 'glasses_rx'], [/contact lens|contacts\b|lentes de contacto/, 'contacts_rx'], [/pressure|tonometr|\biop\b/, 'pressure'], [/retina|fundus|optomap/, 'retina_photo'], [/laser|yag|slt\b/, 'laser'], [/cataract|catarata/, 'cataract'], [/inject|inyecci/, 'injection'], [/exam|refraction|examen/, 'exam']];
  for (const [re, d] of W) if (re.test(t)) out.add(d);
  return [...out];
}

/** "OD -2.25 -0.50 x 180 / OS -2.00 -0.75 x 175" on a glasses or contacts paper → both eyes. Pure. */
export function rxFromText(text: string): { right?: EyeRx; left?: EyeRx } {
  const t = text.replace(/[−–]/g, '-').replace(/,/g, '.');
  const num = '([+-]?\\d{1,2}(?:\\.\\d{1,2})?|pl(?:ano)?)';
  const read = (label: string): EyeRx | undefined => {
    const m = new RegExp(`(?:${label})\\s*:?\\s*${num}(?:\\s+${num})?(?:\\s*(?:x|×|axis)\\s*(\\d{1,3}))?(?:\\s*add\\s*\\+?(\\d(?:\\.\\d{1,2})?))?`, 'i').exec(t);
    if (!m) return undefined;
    const r: EyeRx = { sph: lensNum(m[1]) };
    const cyl = m[2] != null ? lensNum(m[2]) : undefined;
    if (cyl != null && cyl !== 0) r.cyl = cyl;
    const ax = m[3] != null ? axisNum(m[3]) : undefined;
    if (ax != null && r.cyl != null) r.axis = ax;
    if (m[4]) r.add = lensNum(m[4]);
    return r.sph != null ? r : undefined;
  };
  return { right: read('\\bOD\\b|right eye|right|R\\b|ojo derecho'), left: read('\\bOS\\b|left eye|left|L\\b|ojo izquierdo') };
}
