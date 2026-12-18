/**
 * Synthea → Super Health rows (gnn-build-50.md §2d). One person's Synthea CSV rows become rows of the app's own
 * tables (src/lib/repo/schema.ts), plus the gold labels Synthea gives for free: a medicine's REASONCODE is a gold
 * "for" link, an encounter's or a procedure's REASONCODE a gold "visit for" link.
 *
 * Rules:
 *  - SNOMED codes are dropped from rows (no SNOMED license); they are kept in memory only to join reasons to
 *    conditions for the labels.
 *  - Synthea's made-up names carry digits ("Mauro926"): the digits are removed.
 *  - "(disorder)" → condition, "(finding)" → symptom, social findings (employment, education, housing, …) →
 *    category 'about' (a fact), "(situation)" (e.g. "Medication review due") → not a row.
 *  - A medicine or condition prescribed or diagnosed many times is one row (first start, last stop).
 *  - Devices, imaging studies and claims are counted (build 50 adds their categories; no table yet).
 * Pure: no I/O, no randomness (noise.ts adds the mess).
 */
import type { Rec } from './csv';
import { matchTest } from '@/data/lab-catalog';

export type Row = Record<string, string | number | null>;
export type Rows = Record<string, Row[]>;

/** One person's Synthea rows by file (file name without .csv). */
export type SyntheaPerson = { patient: Rec; files: Record<string, Rec[]> };
/** Shared lookups (providers.csv, organizations.csv, payers.csv). */
export type SyntheaRefs = {
  providers: Map<string, Rec>;
  organizations: Map<string, Rec>;
  payers: Map<string, Rec>;
};

export type GoldLink = {
  rel: 'for' | 'visit for' | 'test for';
  /** Record refs (`table:id`) as derive names record nodes. */
  a: string;
  b: string;
  /** The Synthea reason as written (cleaned). */
  reason: string;
  code: string;
  /** Set by noise.ts: the row's reason was blanked (the label stays); the reason was written into a note instead;
   *  the condition it points at was left out of this phone's partial record. */
  hidden?: boolean;
  in_note?: boolean;
  target_kept?: boolean;
};
export type GoldSame = { a: string; b: string; why: string };
export type GoldNever = { a: string; b: string; why: string };
export type GoldOdd = { a: string; rel: string; b: string; why: string };
export type Gold = {
  links: GoldLink[];
  same: GoldSame[];
  never_same: GoldNever[];
  /** Edges made wrong on purpose by noise.ts (oddity labels; converter 0.3.0). */
  odd?: GoldOdd[];
  reasons_unmatched: number;
};

export type Mapped = {
  person: string;
  rows: Rows;
  gold: Gold;
  /** Counts of rows read but not mapped (devices, imaging studies, claims, situations, other observations). */
  extra: Record<string, number>;
  /** condition code → conditions row id (for noise and labels). */
  condByCode: Map<string, string>;
};

export const NOW = Date.UTC(2026, 11, 15);
const day = (s: string | undefined) => (s ? s.slice(0, 10) : null);
const ms = (s: string | undefined) => (s ? Date.parse(s.length === 10 ? `${s}T12:00:00Z` : s) : NOW);
/** Synthea names without their digits ("Mauro926 Braun514" → "Mauro Braun"). */
export const cleanName = (s: string) => s.replace(/\d+/g, '').replace(/\s+/g, ' ').trim();
/** A SNOMED description without its semantic tag: "Acute bronchitis (disorder)" → "Acute bronchitis". */
export const cleanDesc = (s: string) =>
  s
    .replace(
      /\s*\((disorder|finding|situation|procedure|regime\/therapy|observable entity|qualifier value|event|morphologic abnormality|body structure|substance|product|physical object|environment|record artifact|navigational concept|person)\)\s*$/i,
      '',
    )
    .trim();
const tagOf = (s: string) => (/\(([^()]+)\)\s*$/.exec(s)?.[1] ?? '').toLowerCase();

/** Social and administrative findings: facts about the person's life, not symptoms. */
const SOCIAL =
  /employment|employed|labor force|education|housing|homeless|criminal|incarcerat|refugee|transport|social isolation|social contact|stress|violence|abuse|intimate partner|unemploy|income|poverty|risk activity|lack of access|military service|reports of|unhealthy alcohol|misuses drugs|has a criminal|received certificate|not in labor/i;

export function conditionCategory(desc: string): 'condition' | 'symptom' | 'about' | null {
  const tag = tagOf(desc);
  if (tag === 'situation') return null;
  if (SOCIAL.test(desc)) return 'about';
  if (tag === 'finding') return 'symptom';
  return 'condition';
}

/** Tables without a status column (schema.ts). */
const NO_STATUS = new Set(['contact_events', 'lab_reports', 'documents', 'visit_summaries']);
const ENCOUNTER_KIND: Record<string, string> = {
  emergency: 'er',
  virtual: 'telehealth',
};
const ALLERGY_CAT: Record<string, string> = {
  medication: 'drug',
  food: 'food',
  environment: 'environment',
};
const slug = (x: string) =>
  x
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'test';

/** Map one person (no noise). Ids are `<table-prefix><n>` scoped by the person, so they are stable for a seed. */
export function mapPerson(p: SyntheaPerson, refs: SyntheaRefs): Mapped {
  const pid = p.patient.Id;
  const rows: Rows = {};
  const gold: Gold = {
    links: [],
    same: [],
    never_same: [],
    reasons_unmatched: 0,
  };
  const extra: Record<string, number> = {};
  const bump = (k: string, n = 1) => (extra[k] = (extra[k] ?? 0) + n);
  let n = 0;
  const id = (pre: string) => `${pre}${++n}`;
  const add = (t: string, r: Row) => {
    if (NO_STATUS.has(t)) delete r.status;
    (rows[t] ||= []).push(r);
    return String(r.id);
  };
  const base = (at: number) => ({
    person_id: pid,
    status: 'confirmed',
    source: 'typed',
    created_at: at,
    updated_at: at,
  });
  const F = (k: string) => p.files[k] ?? [];

  // ---- The person.
  const pt = p.patient;
  add('people', {
    id: pid,
    name: cleanName(`${pt.FIRST} ${pt.LAST}`),
    relation: 'me',
    birth_year: Number(pt.BIRTHDATE.slice(0, 4)),
    birth_date: pt.BIRTHDATE,
    sex: pt.GENDER === 'F' ? 'F' : 'M',
    zip: pt.ZIP || null,
    us_state: pt.STATE || null,
    created_at: NOW,
    updated_at: NOW,
  });

  // ---- Care contacts: the providers and organizations the person's encounters name.
  const contactOf = new Map<string, string>();
  const contact = (key: string, make: () => Row) => {
    let c = contactOf.get(key);
    if (!c) contactOf.set(key, (c = add('care_contacts', make())));
    return c;
  };
  const doctor = (provId: string) => {
    const pr = refs.providers.get(provId);
    if (!pr) return null;
    const org = refs.organizations.get(pr.ORGANIZATION);
    return contact(`prov:${provId}`, () => ({
      id: id('cc'),
      ...base(NOW),
      kind: 'doctor',
      name: `Dr. ${cleanName(pr.NAME)}`,
      specialty: pr.SPECIALITY ? pr.SPECIALITY.toLowerCase() : null,
      practice: org ? org.NAME : null,
      address: [pr.ADDRESS, pr.CITY, pr.STATE, pr.ZIP].filter(Boolean).join(', ') || null,
      npi: pr.NPI || null,
    }));
  };
  const clinic = (orgId: string) => {
    const o = refs.organizations.get(orgId);
    if (!o) return null;
    return contact(`org:${orgId}`, () => ({
      id: id('cc'),
      ...base(NOW),
      kind: 'clinic',
      name: o.NAME,
      address: [o.ADDRESS, o.CITY, o.STATE, o.ZIP].filter(Boolean).join(', ') || null,
      phone: o.PHONE ? o.PHONE.split(' Or ')[0] : null,
      npi: o.NPI || null,
    }));
  };

  // ---- Conditions: one row per code.
  const condByCode = new Map<string, string>();
  const conds = new Map<string, { first: string; last: string | null; open: boolean; desc: string }>();
  for (const c of F('conditions')) {
    const x = conds.get(c.CODE);
    if (!x)
      conds.set(c.CODE, {
        first: c.START,
        last: c.STOP || null,
        open: !c.STOP,
        desc: c.DESCRIPTION,
      });
    else {
      if (c.START < x.first) x.first = c.START;
      if (!c.STOP) x.open = true;
      else if (!x.last || c.STOP > x.last) x.last = c.STOP;
    }
  }
  for (const [code, c] of conds) {
    const cat = conditionCategory(c.desc);
    if (!cat) {
      bump('conditions.situation');
      continue;
    }
    const cid = add('conditions', {
      id: id('cond'),
      ...base(ms(c.first)),
      label: cleanDesc(c.desc),
      category: cat,
      since: day(c.first),
      clinical_status: c.open ? 'active' : 'resolved',
      resolved_on: c.open ? null : day(c.last ?? undefined),
    });
    condByCode.set(code, cid);
  }
  const reasonLink = (rel: GoldLink['rel'], a: string, code: string, desc: string) => {
    if (!code) return;
    const b = condByCode.get(code);
    if (!b) {
      gold.reasons_unmatched++;
      return;
    }
    gold.links.push({
      rel,
      a,
      b: `conditions:${b}`,
      reason: cleanDesc(desc),
      code,
    });
  };

  // ---- Encounters → visits (and the contacts they name).
  const encounter = new Map<string, { ev: string; doc: string | null; clinic: string | null; date: string; reasonCode: string; reasonDesc: string }>();
  for (const e of F('encounters')) {
    const doc = e.PROVIDER ? doctor(e.PROVIDER) : null;
    const cl = e.ORGANIZATION ? clinic(e.ORGANIZATION) : null;
    const k = ENCOUNTER_KIND[e.ENCOUNTERCLASS] ?? 'visit';
    const ev = add('contact_events', {
      id: id('ev'),
      ...base(ms(e.START)),
      contact_id: doc ?? cl,
      kind: k,
      kind_detail: e.ENCOUNTERCLASS || null,
      at: ms(e.START),
      end_at: e.STOP ? ms(e.STOP) : null,
      cost_cents: e.BASE_ENCOUNTER_COST ? Math.round(Number(e.BASE_ENCOUNTER_COST) * 100) : null,
      notes: cleanDesc(e.DESCRIPTION),
      location: cl ? (refs.organizations.get(e.ORGANIZATION)?.NAME ?? null) : null,
      reason: e.REASONDESCRIPTION ? cleanDesc(e.REASONDESCRIPTION) : null,
      state: 'done',
    });
    encounter.set(e.Id, { ev, doc, clinic: cl, date: day(e.START)!, reasonCode: e.REASONCODE || '', reasonDesc: e.REASONDESCRIPTION || '' });
    reasonLink('visit for', `contact_events:${ev}`, e.REASONCODE, e.REASONDESCRIPTION);
  }

  // ---- Medications: one row per code (a chronic medicine is re-prescribed many times).
  const meds = new Map<
    string,
    {
      first: string;
      last: string | null;
      open: boolean;
      desc: string;
      reasonCode: string;
      reasonDesc: string;
      enc: string;
    }
  >();
  for (const m of F('medications')) {
    const x = meds.get(m.CODE);
    if (!x)
      meds.set(m.CODE, {
        first: m.START,
        last: m.STOP || null,
        open: !m.STOP,
        desc: m.DESCRIPTION,
        reasonCode: m.REASONCODE,
        reasonDesc: m.REASONDESCRIPTION,
        enc: m.ENCOUNTER,
      });
    else {
      if (m.START < x.first) x.first = m.START;
      if (!m.STOP) x.open = true;
      else if (!x.last || m.STOP > x.last) x.last = m.STOP;
      // The newest stated reason and prescriber win.
      if (m.REASONCODE) {
        x.reasonCode = m.REASONCODE;
        x.reasonDesc = m.REASONDESCRIPTION;
      }
      x.enc = m.ENCOUNTER;
    }
  }
  for (const [code, m] of meds) {
    const enc = encounter.get(m.enc);
    const reason = m.reasonDesc ? cleanDesc(m.reasonDesc) : null;
    const mid = add('medications', {
      id: id('med'),
      ...base(ms(m.first)),
      raw_text: m.desc,
      display: m.desc,
      rxcui: code,
      kind: 'rx',
      started_on: day(m.first),
      stopped_on: m.open ? null : day(m.last ?? undefined),
      taking: m.open ? 'yes' : 'stopped',
      reason,
      prescriber_id: enc?.doc ?? null,
    });
    reasonLink('for', `medications:${mid}`, m.reasonCode, m.reasonDesc);
  }

  // ---- Observations: labs (one report per encounter) and vitals; the rest counted.
  const reportOf = new Map<string, Row>();
  const contactRow = (cid: string | null | undefined) => (cid ? rows.care_contacts?.find((c) => c.id === cid) : undefined);
  for (const o of F('observations')) {
    if (o.CATEGORY === 'laboratory') {
      const enc = encounter.get(o.ENCOUNTER);
      let r = reportOf.get(o.ENCOUNTER);
      if (!r) {
        const prov = contactRow(enc?.doc);
        const lab = contactRow(enc?.clinic);
        r = {
          id: id('rep'),
          ...base(ms(o.DATE)),
          collected_on: day(o.DATE),
          lab_name: lab ? String(lab.name) : null,
          ordering_doctor: prov ? String(prov.name) : null,
          result_count: 0,
          report_status: 'final',
        };
        add('lab_reports', r);
        reportOf.set(o.ENCOUNTER, r);
      }
      r.result_count = Number(r.result_count) + 1;
      const num = o.TYPE === 'numeric' && o.VALUE !== '' && Number.isFinite(Number(o.VALUE));
      // v51 'test for': a lab drawn at a visit for a condition watches that condition (weak: the visit's reason).
      const labId = id('lab');
      if (enc?.reasonCode) reasonLink('test for', `lab_results:${labId}`, enc.reasonCode, enc.reasonDesc);
      add('lab_results', {
        id: labId,
        ...base(ms(o.DATE)),
        test_key: matchTest(o.DESCRIPTION)?.id ?? slug(o.DESCRIPTION),
        name: o.DESCRIPTION,
        loinc: o.CODE || null,
        value: num ? Number(o.VALUE) : null,
        value_text: o.VALUE || null,
        unit: o.UNITS || null,
        observed_on: day(o.DATE),
        report_id: String(r.id),
        lab_id: enc?.clinic ?? null,
        result_type: num ? 'numeric' : 'text',
      });
    } else if (o.CATEGORY === 'vital-signs') {
      add('vitals', {
        id: id('vit'),
        ...base(ms(o.DATE)),
        name: o.DESCRIPTION,
        value_text: o.VALUE || '?',
        unit: o.UNITS || null,
        measured_on: day(o.DATE),
      });
    } else bump(`observations.${o.CATEGORY || 'none'}`);
  }

  // ---- Procedures, vaccines, allergies, care plans, coverage.
  for (const x of F('procedures')) {
    const enc = encounter.get(x.ENCOUNTER);
    const pr = add('procedures', {
      id: id('proc'),
      ...base(ms(x.START)),
      name: cleanDesc(x.DESCRIPTION),
      done_on: day(x.START),
      facility: (contactRow(enc?.clinic)?.name as string | undefined) ?? null,
      reason: x.REASONDESCRIPTION ? cleanDesc(x.REASONDESCRIPTION) : null,
    });
    reasonLink('visit for', `procedures:${pr}`, x.REASONCODE, x.REASONDESCRIPTION);
  }
  for (const v of F('immunizations'))
    add('vaccines', {
      id: id('vax'),
      ...base(ms(v.DATE)),
      name: v.DESCRIPTION,
      given_on: day(v.DATE),
    });
  for (const a of F('allergies')) {
    const sev = (a.SEVERITY1 || '').toLowerCase();
    add('allergies', {
      id: id('alg'),
      ...base(ms(a.START)),
      substance: cleanDesc(a.DESCRIPTION),
      type: a.TYPE === 'intolerance' ? 'intolerance' : 'allergy',
      category: ALLERGY_CAT[a.CATEGORY] ?? 'other',
      reaction: a.DESCRIPTION1 ? cleanDesc(a.DESCRIPTION1) : null,
      severity: ['mild', 'moderate', 'severe'].includes(sev) ? sev : 'unknown',
      onset_on: day(a.START),
    });
  }
  for (const c of F('careplans')) {
    if (c.STOP) continue;
    add('facts', {
      id: id('fact'),
      ...base(ms(c.START)),
      kind: 'care',
      text: `Care plan: ${cleanDesc(c.DESCRIPTION)}${c.REASONDESCRIPTION ? ` (for ${cleanDesc(c.REASONDESCRIPTION)})` : ''}`,
    });
  }
  const pts = F('payer_transitions');
  const cur = pts.length ? pts.reduce((a, b) => (b.START_DATE > a.START_DATE ? b : a)) : null;
  const payer = cur ? refs.payers.get(cur.PAYER) : null;
  if (cur && payer && payer.NAME !== 'NO_INSURANCE') {
    add('coverages', {
      id: id('cov'),
      ...base(ms(cur.START_DATE)),
      kind: 'medical',
      payer: payer.NAME,
      plan_name: cur.PLAN_OWNERSHIP || null,
      member_id: cur.MEMBERID || null,
      start_on: day(cur.START_DATE),
      end_on: day(cur.END_DATE),
      rank: 1,
    });
  }
  for (const f of ['devices', 'imaging_studies', 'claims', 'supplies']) if (F(f).length) bump(f, F(f).length);

  return { person: pid, rows, gold, extra, condByCode };
}
