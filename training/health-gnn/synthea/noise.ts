/**
 * Making a Synthea chart look like a real phone (gnn-build-50.md §2e). Seeded per person (the same seed and
 * person give the same rows), and every change is logged, so a shard can be rebuilt exactly.
 *
 * Built so far (the starter set): partial records, family history, duplicates, missing reasons (half written
 * into a visit note instead), OCR confusions, partial dates. Version 2 (converter 0.3.0, its own random stream so
 * the starter set is unchanged): typos, abbreviations (HTN, T2DM, HCTZ, mg, tab), unit spellings and converted
 * units, look-alike medicines and same-class medicines (never-same pairs), look-alike doctors (never-same), a seller
 * written down as the prescriber (oddity label). Not yet: off-label uses, screening and sensitive tests, prices,
 * switches, language.
 *
 * Labels are never lost: a blanked reason keeps its gold link (hidden: true); a duplicate adds a gold same-thing
 * pair; a family history adds a never-same pair with the person's own condition of the same name.
 */
import type { Gold, Mapped, Row, Rows } from './map';
import { NOW } from './map';
import { noteFor } from './notes';

export type NoiseOpts = {
  partial: boolean;
  /** p(blank) for medications.reason and contact_events.reason. */
  medReason: number;
  visitReason: number;
  /** Of the blanked medicine reasons, the share written into a visit note. */
  inNote: number;
  familyHistory: number;
  /** Of the people given a family history, the share who also have that condition themselves. */
  familyAlsoOwn: number;
  dupDoctor: number;
  dupMedicine: number;
  dupClinic: number;
  /** Rows read "from a photo" (OCR confusions on their names). */
  ocrMed: number;
  ocrLab: number;
  partialDates: number;
  /** Version-2 mess (converter 0.3.0), drawn from a second random stream so steps 1-6 are unchanged. */
  misspell: number;
  abbreviate: number;
  unitVariant: number;
  lookAlike: number;
  sameClass: number;
  lookAlikeDoctor: number;
  sellerAsPrescriber: number;
};
export const DEFAULT_NOISE: NoiseOpts = {
  partial: true,
  medReason: 0.6,
  visitReason: 0.5,
  inNote: 0.5,
  familyHistory: 0.1,
  familyAlsoOwn: 0.3,
  dupDoctor: 0.3,
  dupMedicine: 0.5,
  dupClinic: 0.2,
  ocrMed: 0.3,
  ocrLab: 0.2,
  partialDates: 0.15,
  misspell: 0.12,
  abbreviate: 0.35,
  unitVariant: 0.2,
  lookAlike: 0.5,
  sameClass: 0.15,
  lookAlikeDoctor: 0.12,
  sellerAsPrescriber: 0.05,
};
export const NO_NOISE: NoiseOpts = {
  partial: false,
  medReason: 0,
  visitReason: 0,
  inNote: 0,
  familyHistory: 0,
  familyAlsoOwn: 0,
  dupDoctor: 0,
  dupMedicine: 0,
  dupClinic: 0,
  ocrMed: 0,
  ocrLab: 0,
  partialDates: 0,
  misspell: 0,
  abbreviate: 0,
  unitVariant: 0,
  lookAlike: 0,
  sameClass: 0,
  lookAlikeDoctor: 0,
  sellerAsPrescriber: 0,
};

export type NoiseEvent = { kind: string; ref?: string; detail?: string };
export type NoiseLog = {
  seed: number;
  keep_frac: number | null;
  events: NoiseEvent[];
  counts: Record<string, number>;
};

/** FNV-1a 32-bit. */
export function h32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h >>> 0;
}
/** mulberry32: small, fast, seeded. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- OCR confusions (src/lib/reader/ocr-fix.ts repairs these; here they are made) ----------
const TO_DIGIT: Record<string, string> = {
  O: '0',
  o: '0',
  I: '1',
  l: '1',
  S: '5',
  B: '8',
  G: '6',
};
/** 1-3% of characters (at least one change): a letter read as a digit, rn↔m, a dropped space. */
export function ocrNoise(s: string, r: () => number): string {
  const rate = 0.01 + r() * 0.02;
  let out = '';
  let changed = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (r() < rate) {
      if (TO_DIGIT[c]) {
        out += TO_DIGIT[c];
        changed = true;
        continue;
      }
      if (c === 'm') {
        out += 'rn';
        changed = true;
        continue;
      }
      if (c === 'r' && s[i + 1] === 'n') {
        out += 'm';
        i++;
        changed = true;
        continue;
      }
      if (c === ' ' && i > 0) {
        changed = true;
        continue;
      }
    }
    out += c;
  }
  if (changed) return out;
  // At least one change: the first letter that has a confusion.
  const i = [...s].findIndex((c) => TO_DIGIT[c] || c === 'm');
  return i < 0 ? s : s.slice(0, i) + (s[i] === 'm' ? 'rn' : TO_DIGIT[s[i]]) + s.slice(i + 1);
}

// ---------- brand names for the brand/generic duplicate (public, well-known pairs) ----------
const BRAND: [RegExp, string][] = [
  [/\blisinopril\b/i, 'Zestril'],
  [/\bmetformin\b/i, 'Glucophage'],
  [/\bsimvastatin\b/i, 'Zocor'],
  [/\batorvastatin\b/i, 'Lipitor'],
  [/\bamlodipine\b/i, 'Norvasc'],
  [/\bhydrochlorothiazide\b/i, 'Microzide'],
  [/\bacetaminophen\b/i, 'Tylenol'],
  [/\bibuprofen\b/i, 'Advil'],
  [/\bnaproxen\b/i, 'Aleve'],
  [/\bclopidogrel\b/i, 'Plavix'],
  [/\bfluticasone\b/i, 'Flovent'],
  [/\balbuterol\b/i, 'ProAir'],
  [/\bamoxicillin\b/i, 'Amoxil'],
  [/\bloratadine\b/i, 'Claritin'],
  [/\bcetirizine\b/i, 'Zyrtec'],
  [/\bwarfarin\b/i, 'Coumadin'],
  [/\bnitroglycerin\b/i, 'Nitrostat'],
  [/\bmetoprolol\b/i, 'Lopressor'],
  [/\bsertraline\b/i, 'Zoloft'],
  [/\bfluoxetine\b/i, 'Prozac'],
];
const strengthOf = (s: string) => /(\d+(?:\.\d+)?\s*(?:MG|MCG|UNT|ML|%)(?:\/\w+)?)/i.exec(s)?.[1] ?? '';

/** Conditions that run in families (names as Synthea writes them, without the tag). */
const FAMILY = [
  'Essential hypertension',
  'Diabetes mellitus type 2',
  'Coronary heart disease',
  'Malignant neoplasm of breast',
  'Primary malignant neoplasm of colon',
  'Cerebrovascular accident',
  'Asthma',
  "Alzheimer's disease",
  'Osteoporosis',
  'Neoplasm of prostate',
  'Hyperlipidemia',
  'Obesity',
];
const RELATIVES = ['mother', 'father', 'sister', 'brother', 'grandmother', 'grandfather'];
const DATE_COLS: Record<string, string[]> = {
  conditions: ['since', 'resolved_on'],
  medications: ['started_on', 'stopped_on'],
  lab_reports: ['collected_on'],
  lab_results: ['observed_on'],
  procedures: ['done_on'],
  vaccines: ['given_on'],
  vitals: ['measured_on'],
  allergies: ['onset_on'],
};
const YEAR_MS = 365.25 * 86_400_000;

const dayOfRow = (t: string, r: Row): number | null => {
  const v = t === 'contact_events' ? r.at : (r[DATE_COLS[t]?.[0] ?? ''] ?? null);
  if (v == null || v === '') return null;
  return typeof v === 'number' ? v : Date.parse(String(v));
};

/** Apply the noise in place; returns the log. */
export function applyNoise(m: Mapped, seed: number, o: NoiseOpts = DEFAULT_NOISE): NoiseLog {
  const s = h32(`${seed}|${m.person}`);
  const r = rng(s);
  const rows = m.rows;
  const gold = m.gold;
  const log: NoiseLog = { seed: s, keep_frac: null, events: [], counts: {} };
  const ev = (kind: string, ref?: string, detail?: string) => {
    log.counts[kind] = (log.counts[kind] ?? 0) + 1;
    log.events.push({ kind, ref, detail });
  };
  let n = 0;
  const nid = (pre: string) => `${pre}x${++n}`;
  const T = (t: string): Row[] => rows[t] ?? [];

  // ---- 1. Partial records: a random 10-60% of rows, biased to the last 3 years; medicines kept more than visits.
  if (o.partial) {
    const f = 0.1 + r() * 0.5;
    log.keep_frac = Math.round(f * 1000) / 1000;
    let last = 0;
    for (const t of Object.keys(DATE_COLS).concat('contact_events')) for (const x of T(t)) last = Math.max(last, dayOfRow(t, x) ?? 0);
    const recent = (t: string, x: Row) => (dayOfRow(t, x) ?? 0) >= last - 3 * YEAR_MS;
    const boost: Record<string, number> = {
      medications: 1.6,
      contact_events: 0.8,
      lab_reports: 1,
      vitals: 0.3,
      procedures: 0.8,
      vaccines: 0.8,
      facts: 0.6,
    };
    const dropped = new Set<string>();
    for (const [t, b] of Object.entries(boost)) {
      const before = T(t).length;
      rows[t] = T(t).filter((x) => {
        const keep = r() < Math.min(1, f * b * (recent(t, x) ? 1 : 0.35));
        if (!keep) dropped.add(`${t}:${x.id}`);
        return keep;
      });
      if (before) log.counts[`partial.${t}.dropped`] = before - T(t).length;
    }
    // Conditions: the list people keep themselves; open ones, and the ones a kept medicine is for, stay more.
    const cBefore = T('conditions').length;
    const reasonOfKept = new Set(gold.links.filter((l) => l.rel === 'for' && !dropped.has(l.a)).map((l) => l.b));
    rows.conditions = T('conditions').filter((x) => {
      const keep = r() < (x.clinical_status === 'active' || reasonOfKept.has(`conditions:${x.id}`) ? 0.9 : f);
      if (!keep) dropped.add(`conditions:${x.id}`);
      return keep;
    });
    log.counts['partial.conditions.dropped'] = cBefore - T('conditions').length;
    // A report's results go with it.
    const reps = new Set(T('lab_reports').map((x) => String(x.id)));
    rows.lab_results = T('lab_results').filter((x) => reps.has(String(x.report_id)));
    // Contacts nothing points at any more.
    const used = new Set<string>();
    for (const x of T('medications')) if (x.prescriber_id) used.add(String(x.prescriber_id));
    for (const x of T('contact_events')) if (x.contact_id) used.add(String(x.contact_id));
    for (const x of T('lab_results')) if (x.lab_id) used.add(String(x.lab_id));
    const named = new Set<string>([...T('lab_reports').flatMap((x) => [x.ordering_doctor, x.lab_name]), ...T('procedures').map((x) => x.facility)].filter(Boolean).map(String));
    rows.care_contacts = T('care_contacts').filter((x) => used.has(String(x.id)) || named.has(String(x.name)));
    gold.links = gold.links.filter((l) => !dropped.has(l.a));
    for (const l of gold.links) l.target_kept = !dropped.has(l.b);
  } else for (const l of gold.links) l.target_kept = true;

  // ---- 2. Family history (ontology review Blocker case): never the person's own condition, never "same as" it.
  if (r() < o.familyHistory) {
    const own = T('conditions').filter((x) => x.category === 'condition' && FAMILY.includes(String(x.label)));
    const alsoOwn = own.length > 0 && r() < o.familyAlsoOwn;
    const label = alsoOwn ? String(own[Math.floor(r() * own.length)].label) : FAMILY[Math.floor(r() * FAMILY.length)];
    const rel = RELATIVES[Math.floor(r() * RELATIVES.length)];
    const id = nid('fhx');
    (rows.conditions ||= []).push({
      id,
      person_id: m.person,
      label,
      category: 'family_history',
      relative: rel,
      note: rel,
      status: 'confirmed',
      source: 'typed',
      created_at: NOW,
      updated_at: NOW,
    });
    ev('family_history', `conditions:${id}`, `${rel}: ${label}`);
    const twin = T('conditions').find((x) => x.category === 'condition' && x.label === label);
    if (twin) {
      gold.never_same.push({
        a: `conditions:${id}`,
        b: `conditions:${twin.id}`,
        why: "family history is not the person's own condition",
      });
      ev('family_history.also_own', `conditions:${twin.id}`);
    }
  }

  // ---- 3. Duplicates: one doctor under two names, a medicine as brand and generic, a clinic with a suite number.
  const doctors = T('care_contacts').filter((x) => x.kind === 'doctor');
  if (doctors.length && r() < o.dupDoctor) {
    const d = doctors[Math.floor(r() * doctors.length)];
    const parts = String(d.name)
      .replace(/^Dr\.\s*/, '')
      .split(' ');
    const first = parts[0] ?? '';
    const last = parts[parts.length - 1] ?? '';
    const alias = r() < 0.5 ? `Dr. ${first[0] ?? ''}. ${last}` : `${first} ${last} MD`;
    const id = nid('cc');
    (rows.care_contacts ||= []).push({
      ...d,
      id,
      name: alias,
      source: 'photo',
      npi: null,
      address: null,
    });
    // Something must point at the second name, as a photo of a visit summary or a report would.
    const e = T('contact_events').find((x) => x.contact_id === d.id);
    if (e) e.contact_id = id;
    gold.same.push({
      a: `care_contacts:${d.id}`,
      b: `care_contacts:${id}`,
      why: 'doctor name variant',
    });
    ev('duplicate.doctor', `care_contacts:${id}`, `${d.name} / ${alias}`);
  }
  const brandable = T('medications')
    .map((x) => ({
      x,
      b: BRAND.find(([re]) => re.test(String(x.display)))?.[1],
    }))
    .filter((y) => y.b);
  if (brandable.length && r() < o.dupMedicine) {
    const { x, b } = brandable[Math.floor(r() * brandable.length)];
    const name = `${b} ${strengthOf(String(x.display))}`.trim();
    const id = nid('med');
    (rows.medications ||= []).push({
      ...x,
      id,
      raw_text: name,
      display: name,
      rxcui: null,
      reason: null,
      source: 'photo',
    });
    gold.same.push({
      a: `medications:${x.id}`,
      b: `medications:${id}`,
      why: 'brand and generic',
    });
    ev('duplicate.medicine', `medications:${id}`, `${x.display} / ${name}`);
  }
  const clinics = T('care_contacts').filter((x) => x.kind === 'clinic');
  if (clinics.length && r() < o.dupClinic) {
    const c = clinics[Math.floor(r() * clinics.length)];
    const id = nid('cc');
    const name = `${c.name}, Suite ${200 + Math.floor(r() * 300)}`;
    (rows.care_contacts ||= []).push({ ...c, id, name, source: 'photo' });
    const lr = T('lab_results').find((x) => x.lab_id === c.id);
    if (lr) lr.lab_id = id;
    gold.same.push({
      a: `care_contacts:${c.id}`,
      b: `care_contacts:${id}`,
      why: 'clinic with and without suite number',
    });
    ev('duplicate.clinic', `care_contacts:${id}`, name);
  }

  // ---- 4. Missing reasons (labels kept); half the blanked medicine reasons go into a visit note instead.
  const linkOf = new Map(gold.links.map((l) => [l.a, l]));
  const contacts = new Map(T('care_contacts').map((x) => [String(x.id), x]));
  for (const x of T('medications')) {
    const l = linkOf.get(`medications:${x.id}`);
    if (!x.reason || !l || r() >= o.medReason) continue;
    x.reason = null;
    l.hidden = true;
    ev('missing_reason.medicine', `medications:${x.id}`);
    if (r() < o.inNote) {
      const id = nid('doc');
      const on = String(x.started_on ?? '').slice(0, 10) || '2026-01-01';
      const doc = x.prescriber_id ? String(contacts.get(String(x.prescriber_id))?.name ?? '') : '';
      const text = noteFor(
        {
          date: on,
          doctor: doc,
          medicine: String(x.display),
          reason: l.reason,
        },
        r,
      );
      (rows.documents ||= []).push({
        id,
        person_id: m.person,
        kind: 'visit_notes',
        subkind: 'visit_note',
        title: `Visit note ${on}`,
        file_path: `files/${id}.pdf`,
        mime: 'application/pdf',
        extracted_text: text,
        received_at: Date.parse(`${on}T12:00:00Z`) || NOW,
        page_count: 1,
        source: 'photo',
        created_at: Date.parse(`${on}T12:00:00Z`) || NOW,
        updated_at: NOW,
      });
      l.in_note = true;
      ev('reason_in_note', `documents:${id}`, `medications:${x.id}`);
    }
  }
  for (const x of T('contact_events')) {
    const l = linkOf.get(`contact_events:${x.id}`);
    if (!x.reason || !l || r() >= o.visitReason) continue;
    x.reason = null;
    l.hidden = true;
    ev('missing_reason.visit', `contact_events:${x.id}`);
  }

  // ---- 5. OCR confusions on names read "from a photo".
  for (const x of T('medications')) {
    if (r() >= o.ocrMed) continue;
    const before = String(x.display);
    const after = ocrNoise(before, r);
    if (after === before) continue;
    x.display = after;
    x.raw_text = after;
    x.source = 'photo';
    ev('ocr.medicine', `medications:${x.id}`, `${before} -> ${after}`);
  }
  for (const x of T('lab_results')) {
    if (r() >= o.ocrLab) continue;
    const before = String(x.name);
    const after = ocrNoise(before, r);
    if (after === before) continue;
    x.name = after;
    x.source = 'photo';
    ev('ocr.lab', `lab_results:${x.id}`, `${before} -> ${after}`);
  }

  // ---- 6. Partial dates: a day cut to YYYY-MM or YYYY.
  for (const [t, cols] of Object.entries(DATE_COLS))
    for (const x of T(t))
      for (const c of cols) {
        const v = x[c];
        if (typeof v !== 'string' || v.length !== 10 || r() >= o.partialDates) continue;
        x[c] = r() < 2 / 3 ? v.slice(0, 7) : v.slice(0, 4);
        log.counts['partial_date'] = (log.counts['partial_date'] ?? 0) + 1;
      }
  messV2(m, s, o, ev, nid);
  return log;
}

// ---------- version-2 mess (converter 0.3.0): its own random stream, appended after steps 1-6 ----------
/** Common written abbreviations (as on lists people type and on photographed notes). */
const ABBR_COND: [RegExp, string[]][] = [
  [/^essential hypertension$/i, ['HTN', 'High blood pressure', 'hypertension']],
  [/^diabetes mellitus type 2$/i, ['T2DM', 'DM2', 'Type 2 diabetes', 'diabetes']],
  [/^prediabetes$/i, ['pre-diabetes', 'borderline diabetes']],
  [/^hyperlipidemia$/i, ['HLD', 'high cholesterol']],
  [/^chronic kidney disease stage (\d)/i, ['CKD', 'kidney disease']],
  [/^coronary heart disease$/i, ['CAD', 'heart disease']],
  [/^chronic obstructive bronchitis$/i, ['COPD']],
  [/^gastroesophageal reflux disease$/i, ['GERD', 'acid reflux']],
  [/^osteoarthritis of knee$/i, ['OA knee', 'knee arthritis']],
  [/^anemia$/i, ['anaemia', 'low iron']],
];
const ABBR_MED: [RegExp, string][] = [
  [/hydrochlorothiazide/i, 'HCTZ'],
  [/\bMG\b/g, 'mg'],
  [/\bOral Tablet\b/i, 'tab'],
  [/\bOral Capsule\b/i, 'cap'],
  [/\bExtended Release\b/i, 'ER'],
  [/\b24 HR\b/i, 'XL'],
  [/\bacetaminophen\b/i, 'APAP'],
  [/\bnitroglycerin\b/i, 'NTG'],
];
/** Unit spellings that mean the same unit; and a few unit changes with the value converted. */
const UNIT_SPELL: Record<string, string[]> = {
  'mg/dL': ['mg/dl', 'MG/DL', 'mg per dL'],
  'mmol/L': ['mmol/l', 'mM'],
  'mm[Hg]': ['mmHg', 'mm Hg'],
  '%': ['percent', ' %'],
  'kg': ['KG', 'kilograms'],
  'g/dL': ['g/dl', 'gm/dL'],
  'mL/min/{1.73_m2}': ['mL/min/1.73m2', 'ml/min'],
};
/** loinc -> [new unit, factor] (mg/dL -> mmol/L, as on reports from other countries). */
const UNIT_CONVERT: Record<string, [string, number]> = {
  '2339-0': ['mmol/L', 1 / 18.016],
  '2345-7': ['mmol/L', 1 / 18.016],
  '2093-3': ['mmol/L', 1 / 38.67],
  '18262-6': ['mmol/L', 1 / 38.67],
  '2085-9': ['mmol/L', 1 / 38.67],
  '2571-8': ['mmol/L', 1 / 88.57],
  '38483-4': ['umol/L', 88.42],
  '2160-0': ['umol/L', 88.42],
};
/** Names that look or sound alike and must never merge (ISMP confused-name list, public). */
export const LOOK_ALIKE: [RegExp, string][] = [
  [/\bhydralazine\b/i, 'Hydroxyzine 25 MG Oral Tablet'],
  [/\bhydroxyzine\b/i, 'Hydralazine 25 MG Oral Tablet'],
  [/\bclonidine\b/i, 'Klonopin 0.5 MG Oral Tablet'],
  [/\bmetformin\b/i, 'Metronidazole 500 MG Oral Tablet'],
  [/\bmetoprolol\b/i, 'Metolazone 5 MG Oral Tablet'],
  [/\bamlodipine\b/i, 'Amiloride 5 MG Oral Tablet'],
  [/\btramadol\b/i, 'Trazodone 50 MG Oral Tablet'],
  [/\bglipizide\b/i, 'Glyburide 5 MG Oral Tablet'],
  [/\bprednisone\b/i, 'Prednisolone 5 MG Oral Tablet'],
  [/\blisinopril\b/i, 'Lisinopril / Hydrochlorothiazide 20 MG / 12.5 MG Oral Tablet'],
  [/\bcelecoxib\b/i, 'Celexa 20 MG Oral Tablet'],
  [/\bcitalopram\b/i, 'Celebrex 200 MG Oral Capsule'],
  [/\bcetirizine\b/i, 'Zantac 150 MG Oral Tablet'],
  [/\bsimvastatin\b/i, 'Simethicone 80 MG Chewable Tablet'],
  [/\bnaproxen\b/i, 'Nexium 20 MG Delayed Release Oral Capsule'],
  [/\bacetaminophen\b/i, 'Acetazolamide 250 MG Oral Tablet'],
  [/\bamoxicillin\b/i, 'Amoxapine 50 MG Oral Tablet'],
  [/\balbuterol\b/i, 'Atenolol 25 MG Oral Tablet'],
];
/** Same drug class, different drug: never the same thing. */
export const SAME_CLASS: [RegExp, string[]][] = [
  [/\b(simvastatin|atorvastatin|rosuvastatin|pravastatin|lovastatin)\b/i, ['Atorvastatin 20 MG Oral Tablet', 'Rosuvastatin 10 MG Oral Tablet', 'Pravastatin 40 MG Oral Tablet', 'Simvastatin 20 MG Oral Tablet']],
  [/\b(lisinopril|enalapril|ramipril|benazepril)\b/i, ['Enalapril 10 MG Oral Tablet', 'Ramipril 5 MG Oral Capsule', 'Benazepril 10 MG Oral Tablet', 'Lisinopril 10 MG Oral Tablet']],
  [/\b(losartan|valsartan|irbesartan|olmesartan)\b/i, ['Valsartan 80 MG Oral Tablet', 'Losartan 50 MG Oral Tablet', 'Irbesartan 150 MG Oral Tablet']],
  [/\b(metoprolol|atenolol|carvedilol|propranolol)\b/i, ['Atenolol 25 MG Oral Tablet', 'Carvedilol 6.25 MG Oral Tablet', 'Metoprolol Tartrate 25 MG Oral Tablet']],
  [/\b(amlodipine|nifedipine|diltiazem)\b/i, ['Nifedipine 30 MG Extended Release Oral Tablet', 'Amlodipine 5 MG Oral Tablet']],
  [/\b(sertraline|fluoxetine|citalopram|escitalopram|paroxetine)\b/i, ['Escitalopram 10 MG Oral Tablet', 'Sertraline 50 MG Oral Tablet', 'Fluoxetine 20 MG Oral Capsule']],
  [/\b(omeprazole|pantoprazole|esomeprazole)\b/i, ['Pantoprazole 40 MG Delayed Release Oral Tablet', 'Omeprazole 20 MG Delayed Release Oral Capsule']],
  [/\b(ibuprofen|naproxen|meloxicam)\b/i, ['Naproxen sodium 220 MG Oral Tablet', 'Meloxicam 15 MG Oral Tablet', 'Ibuprofen 200 MG Oral Tablet']],
  [/\b(amoxicillin|penicillin|ampicillin)\b/i, ['Penicillin V Potassium 250 MG Oral Tablet', 'Amoxicillin 500 MG Oral Capsule']],
  [/\b(glipizide|glyburide|glimepiride)\b/i, ['Glimepiride 2 MG Oral Tablet', 'Glipizide 5 MG Oral Tablet']],
];
const SELLERS = ['Cost Plus Drugs', 'Walgreens Pharmacy', 'CVS Pharmacy', 'Amazon Pharmacy', 'GoodRx', 'Walmart Pharmacy'];
const FIRSTS = ['James', 'Maria', 'Robert', 'Linda', 'David', 'Susan', 'Ana', 'Jean', 'Michael', 'Rosa'];

/** A typo: a dropped, doubled or swapped letter in the longest word (never the first letter). */
export function misspell(s: string, r: () => number): string {
  const words = s.split(' ');
  let w = 0;
  for (let i = 1; i < words.length; i++) if (words[i].length > words[w].length) w = i;
  const x = words[w];
  if (x.length < 5 || !/^[A-Za-z]+$/.test(x)) return s;
  const i = 1 + Math.floor(r() * (x.length - 2));
  const k = r();
  words[w] = k < 1 / 3 ? x.slice(0, i) + x.slice(i + 1) : k < 2 / 3 ? x.slice(0, i) + x[i] + x.slice(i) : x.slice(0, i) + x[i + 1] + x[i] + x.slice(i + 2);
  return words.join(' ');
}

function messV2(m: Mapped, seed: number, o: NoiseOpts, ev: (k: string, ref?: string, d?: string) => void, nid: (p: string) => string) {
  if (!(o.misspell || o.abbreviate || o.unitVariant || o.lookAlike || o.sameClass || o.lookAlikeDoctor || o.sellerAsPrescriber)) return;
  const r = rng(h32(`${seed}|v2`));
  const rows = m.rows;
  const gold = m.gold;
  const T = (t: string): Row[] => rows[t] ?? [];
  const pick = <X>(xs: X[]) => xs[Math.floor(r() * xs.length)];
  // a. typos on typed or photographed medicine and condition names
  for (const x of T('medications'))
    if (r() < o.misspell) {
      const b = String(x.display);
      const a = misspell(b, r);
      if (a !== b) {
        x.display = a;
        x.raw_text = a;
        ev('misspell.medicine', `medications:${x.id}`, `${b} -> ${a}`);
      }
    }
  for (const x of T('conditions'))
    if (x.category !== 'family_history' && r() < o.misspell / 2) {
      const b = String(x.label);
      const a = misspell(b, r);
      if (a !== b) {
        x.label = a;
        ev('misspell.condition', `conditions:${x.id}`, `${b} -> ${a}`);
      }
    }
  // b. abbreviations
  for (const x of T('conditions')) {
    const hit = ABBR_COND.find(([re]) => re.test(String(x.label)));
    if (hit && r() < o.abbreviate) {
      const a = pick(hit[1]);
      ev('abbrev.condition', `conditions:${x.id}`, `${x.label} -> ${a}`);
      x.label = a;
    }
  }
  for (const x of T('medications'))
    if (r() < o.abbreviate / 2) {
      let a = String(x.display);
      for (const [re, to] of ABBR_MED) a = a.replace(re, to);
      if (a !== x.display) {
        ev('abbrev.medicine', `medications:${x.id}`, `${x.display} -> ${a}`);
        x.display = a;
        x.raw_text = a;
      }
    }
  // c. unit spellings, and a few results reported in other units (value converted)
  for (const x of T('lab_results')) {
    if (r() >= o.unitVariant) continue;
    const conv = UNIT_CONVERT[String(x.loinc)];
    if (conv && typeof x.value === 'number' && r() < 0.25) {
      const v = Math.round(x.value * conv[1] * 100) / 100;
      ev('unit.convert', `lab_results:${x.id}`, `${x.value} ${x.unit} -> ${v} ${conv[0]}`);
      x.value = v;
      x.value_text = String(v);
      x.unit = conv[0];
      continue;
    }
    const alt = UNIT_SPELL[String(x.unit)];
    if (alt) {
      x.unit = pick(alt).trim();
      log1(ev, 'unit.spelling');
    }
  }
  for (const x of T('vitals'))
    if (r() < o.unitVariant / 2) {
      const alt = UNIT_SPELL[String(x.unit)];
      if (alt) {
        x.unit = pick(alt).trim();
        log1(ev, 'unit.spelling');
      }
    }
  // d. look-alike and same-class medicines (never the same thing)
  const meds = [...T('medications')];
  const addMed = (x: Row, name: string, why: string, kind: string) => {
    const id = nid('med');
    (rows.medications ||= []).push({ ...x, id, raw_text: name, display: name, rxcui: null, reason: null, source: 'photo' });
    gold.never_same.push({ a: `medications:${x.id}`, b: `medications:${id}`, why });
    ev(kind, `medications:${id}`, `${x.display} / ${name}`);
  };
  for (const x of meds) {
    const la = LOOK_ALIKE.find(([re]) => re.test(String(x.display)));
    if (la && r() < o.lookAlike) addMed(x, la[1], 'look-alike name, different medicine', 'lookalike.medicine');
    const sc = SAME_CLASS.find(([re]) => re.test(String(x.display)));
    if (sc && r() < o.sameClass) {
      const own = sc[0].exec(String(x.display))?.[1]?.toLowerCase() ?? '';
      const alts = sc[1].filter((n) => !n.toLowerCase().startsWith(own));
      if (alts.length) addMed(x, pick(alts), 'same drug class, different medicine', 'sameclass.medicine');
    }
  }
  // e. a look-alike doctor: same last name, another first name, another practice
  const docs = T('care_contacts').filter((x) => x.kind === 'doctor');
  if (docs.length && r() < o.lookAlikeDoctor) {
    const d = pick(docs);
    const parts = String(d.name).replace(/^Dr\.\s*/, '').split(' ');
    const last = parts[parts.length - 1] ?? '';
    const first = pick(FIRSTS.filter((f) => f !== parts[0]));
    const id = nid('cc');
    (rows.care_contacts ||= []).push({ ...d, id, name: `Dr. ${first} ${last}`, npi: null, address: null, practice: null, source: 'typed' });
    const lr = T('lab_reports').find((x) => x.ordering_doctor && x.ordering_doctor !== d.name);
    if (lr) lr.ordering_doctor = `Dr. ${first} ${last}`;
    gold.never_same.push({ a: `care_contacts:${d.id}`, b: `care_contacts:${id}`, why: 'same last name, different doctor' });
    ev('lookalike.doctor', `care_contacts:${id}`, `${d.name} / Dr. ${first} ${last}`);
  }
  // f. a seller written down as the prescriber (a pharmacy label read as the doctor): an oddity label
  const withDoc = T('medications').filter((x) => x.prescriber_id);
  if (withDoc.length && r() < o.sellerAsPrescriber) {
    const x = pick(withDoc);
    const id = nid('cc');
    const name = pick(SELLERS);
    (rows.care_contacts ||= []).push({ id, person_id: m.person, kind: 'doctor', name, status: 'confirmed', source: 'photo', created_at: NOW, updated_at: NOW });
    x.prescriber_id = id;
    (gold.odd ||= []).push({ a: `medications:${x.id}`, rel: 'prescribed by', b: `care_contacts:${id}`, why: 'a seller is not a prescriber' });
    ev('odd.seller_as_prescriber', `medications:${x.id}`, name);
  }
}
const log1 = (ev: (k: string) => void, k: string) => ev(k);

/** Gold labels as counts (for the run report). */
export function goldCounts(g: Gold) {
  const c = {
    for: 0,
    for_usable: 0,
    visit_for: 0,
    hidden: 0,
    in_note: 0,
    same: g.same.length,
    never_same: g.never_same.length,
  };
  for (const l of g.links) {
    if (l.rel === 'for') {
      c.for++;
      if (l.target_kept) c.for_usable++;
    } else c.visit_for++;
    if (l.hidden) c.hidden++;
    if (l.in_note) c.in_note++;
  }
  return c;
}
export type { Rows };
