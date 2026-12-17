/**
 * The health plug-in's hooks on things (graph-db-v3.md §1c; moved from kb/build.ts thingOf, TEXT_THINGS,
 * WEAK_NAME, SENSITIVE_TEXT and the topic rule): which real thing a row is, the names it goes by, the names
 * looked for in free text, and the rules over names (what topic a thing is about).
 *
 * Ontology fixes (graph-ontology-review.md §0, §4):
 *  - a family history row is a `family_history` thing (key fhx:<condition>), never the person's own condition;
 *  - a diet or "about me" row is a fact with no thing;
 *  - an allergy row carries its type and severity, and a side effect or an intolerance is named so, not "Allergy:";
 *  - an allergy is "allergic to" its medicine or substance; a price is "at" its seller; a lab test is
 *    "part of" its panel. The allergen, seller and panel are things of their own.
 */
import { TOPICS } from '@/data/approved-links';
import { LAB_TESTS, testById } from '@/data/lab-catalog';
import { codeOf, loincOf } from '@/lib/graph/integrity';
import { vitalLoinc } from '@/lib/codes';
import { allergyWord, type Point, type Row } from '@/lib/graph/points';
import { BRANDS, canon, fixSpelling, genericName, norm, sameAs, toks } from '@/lib/kb/vocab';
import type { EdgeIn, RecordIn, TextThing, ThingKeyOut } from '@/lib/pocket-graph/core/plugin';
import { nodeId, type Origin, type Props } from '@/lib/pocket-graph/core/model';
import type { ThingIn, ThingView } from '@/lib/pocket-graph/derive/types';
import { condKey } from './derive';
import { allergyProps, conditionKind, letterheadOf, pointOf, sellerIsContact } from './records';

const CONTACT_KIND: Record<string, string> = { doctor: 'doctor', pharmacy: 'pharmacy', lab: 'lab' };
const NAME_NOISE = new Set(['dr', 'doctor', 'md', 'do', 'np', 'pa', 'pac', 'aprn', 'fnp', 'dnp', 'rn', 'od', 'mph', 'facp', 'faafp', 'the', 'of', 'and', 'inc', 'llc']);

const personName = (s: string) =>
  toks(s)
    .filter((w) => !NAME_NOISE.has(w) && w.length > 1)
    .sort()
    .join(' ');
export const cap = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const BRANDS_OF = new Map<string, string[]>();
for (const [b, g] of Object.entries(BRANDS)) BRANDS_OF.set(g, [...(BRANDS_OF.get(g) ?? []), b]);
const brandsOf = (g: string) => BRANDS_OF.get(g) ?? [];
const GENERICS = new Set(Object.values(BRANDS));

/**
 * A medicine's ingredients, by generic name, sorted: "Acetaminophen 300 MG / Hydrocodone 5 MG" → [acetaminophen,
 * hydrocodone]. A combination product is its own thing (never plain acetaminophen: totals of acetaminophen and of
 * opioids depend on it).
 */
export function ingredientsOf(raw: string): string[] {
  const parts = raw
    // "A / B", "A + B", "A/B", and "sacubitril-valsartan" (a hyphen between two drug-length words).
    .split(raw.includes('-') ? /\s+\/\s+|\s*\+\s*|\s*\/\s*(?=[a-z])|(?<=[a-z]{5})-(?=[a-z]{5})/i : /\s+\/\s+|\s*\+\s*|\s*\/\s*(?=[a-z])/i)
    .map((x) => x.trim())
    .filter((x) => /[a-z]{3}/i.test(x));
  if (parts.length < 2) return [];
  return [...new Set(parts.map((x) => genericName(x)).filter(Boolean))].sort();
}

/** An allergy's substance key: a medicine by its generic name; anything else by its whole name ("tree nut" ≠ "tree pollen"). */
export function allergenKeyOf(r: Row): { key: string; drug: boolean; generic: string } | null {
  const raw = String(r.substance ?? '').replace(/\ballerg(y|ies|ic)\b/gi, '').trim();
  if (!raw) return null;
  const g = genericName(raw);
  const drug = r.category === 'drug' || r.category === 'medication' || !!r.rxcui || GENERICS.has(g) || !!BRANDS[norm(raw)] || (r.category == null && GENERICS.has(toks(raw)[0] ?? ''));
  if (drug && g) return { key: g, drug, generic: g };
  const whole = toks(raw).join(' ');
  return whole ? { key: whole, drug: false, generic: g } : null;
}

/** A standard code the row carries from record_codes (`_codes`, graph/store.ts), first of the given systems. */
const stdCode = (r: Row, systems: string[]): { system: string; code: string } | null => {
  const cs = (r._codes ?? []) as { system: string; code: string }[];
  for (const s of systems) {
    const c = cs.find((x) => x.system === s);
    if (c) return { system: s, code: c.code };
  }
  return null;
};

/** Which thing a row is, as a stable key, a kind, a display name and the names it goes by. Null for event rows. */
export function thingOfPoint(p: Point): ThingKeyOut | null {
  const r = p.row;
  if (!r || !p.person) return null;
  const code = codeOf(p);
  switch (p.table) {
    case 'medications': {
      const raw = String(r.display || r.raw_text || '');
      // Supplies and glucose tablets are named by what they are, not by one word ("Glucose test strips"
      // and "Glucose tablets" are two things).
      const supply = /\b(strips?|lancets?|needles?|syringes?|meter|sensors?|monitor|tablets?)\b/i.test(raw) && /\b(glucose|test|pen|insulin|blood)\b/i.test(raw) && !BRANDS[toks(raw)[0]];
      const combo = supply ? [] : ingredientsOf(raw);
      const g = supply ? toks(raw.replace(/\s+\d.*$/, '')).slice(0, 4).join(' ') : combo.length > 1 ? combo.join(' + ') : genericName(raw);
      if (!g) return null;
      if (combo.length > 1)
        return {
          key: `med:${combo.join('+')}`,
          kind: p.kind === 'supplement' ? 'supplement' : 'medicine',
          name: combo.map(cap).join(' / '),
          code: r.rxcui ? { system: 'rxnorm', code: String(r.rxcui) } : { system: 'name', code: `med:${combo.join('+')}` },
          names: [combo.join(' and '), combo.join(' / ')],
        };
      const brand = toks(raw).find((w) => BRANDS[w]);
      return {
        key: `med:${g}`,
        kind: p.kind === 'supplement' ? 'supplement' : 'medicine',
        name: cap(g),
        code: r.rxcui ? { system: 'rxnorm', code: String(r.rxcui) } : (stdCode(r, ['rxnorm']) ?? { system: 'name', code: `med:${g}` }),
        names: [g, raw.replace(/\s+\d.*$/, ''), ...(brand ? [brand] : []), ...brandsOf(g)],
      };
    }
    case 'lab_results': {
      const t = (r.catalog_id && testById(String(r.catalog_id))) || LAB_TESTS.find((x) => x.engine === r.test_key) || testById(String(r.test_key ?? ''));
      const loinc = loincOf(r);
      const name = t?.name ?? String(r.name || r.test_key || '');
      const key = `lab:${t?.id ?? loinc ?? (canon(String(r.name ?? '')) || r.test_key)}`;
      return { key, kind: 'lab_test', name, code: loinc ? { system: 'loinc', code: loinc } : null, names: [name, String(r.name ?? ''), ...(t?.aliases ?? [])] };
    }
    case 'care_contacts': {
      const kind = CONTACT_KIND[r.kind] ?? 'clinic';
      const pn = personName(String(r.name ?? ''));
      if (!pn) return null;
      const npi = r.npi && /^\d{10}$/.test(String(r.npi)) ? String(r.npi) : null;
      const ws = toks(String(r.name)).filter((w) => !NAME_NOISE.has(w));
      const last = ws[ws.length - 1];
      return {
        key: `${kind}:${pn}`,
        kind,
        name: String(r.name),
        code: npi ? { system: 'npi', code: npi } : null,
        names: [
          String(r.name),
          ws.join(' '),
          ...(kind === 'doctor' && last ? [`dr ${last}`, `doctor ${last}`, `dra ${last}`] : []),
          // An emergency room is "the ER" in a question.
          ...(/\b(emergency|er)\b/i.test(`${r.name} ${r.specialty ?? ''} ${r.kind ?? ''} ${r.notes ?? ''}`) ? ['er', 'emergency room', 'emergencias', 'sala de emergencias'] : []),
        ],
      };
    }
    case 'conditions': {
      const label = String(r.label ?? '');
      if (!label) return null;
      const kind = conditionKind(r);
      if (kind === 'fact') return null;
      const k = condKey(label);
      // A family member's condition is its own thing: "Do I have diabetes?" is never answered by it.
      if (kind === 'family_history') return { key: `fhx:${k}`, kind, name: `Family history: ${label}`, code: stdCode(r, ['icd10']) ?? (code && code.system !== 'name' ? code : null), names: [`family history ${label}`, `family history of ${label}`] };
      return { key: `${kind}:${k}`, kind, name: label, code: stdCode(r, ['icd10', 'snomed']) ?? code, names: [label, ...sameAs(label), ...(canon(label) !== norm(label) ? [canon(label)] : [])] };
    }
    case 'allergies': {
      const a = allergenKeyOf(r);
      return a ? { key: `allergy:${a.key}`, kind: 'allergy', name: `${allergyWord(r.type)}: ${r.substance}`, code: code?.system === 'name' ? (stdCode(r, ['rxnorm']) ?? code) : code, names: [String(r.substance), ...(a.drug ? [a.generic] : [])] } : null;
    }
    case 'vaccines': {
      const n = canon(String(r.name ?? '').replace(/\b(vaccine|shot|dose|booster)\b/gi, ''));
      return n ? { key: `vx:${n}`, kind: 'vaccine', name: String(r.name), code: stdCode(r, ['cvx']), names: [String(r.name), n] } : null;
    }
    case 'procedures':
      return r.name ? { key: `proc:${canon(r.name)}`, kind: 'procedure', name: String(r.name), code: null, names: [String(r.name)] } : null;
    case 'coverages': {
      const n = String(r.plan_name || r.payer || r.kind || '');
      return n ? { key: `cov:${norm(n)}`, kind: 'insurance', name: n, code: null, names: [n, String(r.payer ?? '')].filter(Boolean) } : null;
    }
    case 'vitals': {
      const n = String(r.name ?? r.kind ?? '');
      // Blood pressure has three codes (panel, top, bottom): the thing is the panel, the first in the list.
      const main = vitalLoinc(n)[0];
      const vcode = main && ((r._codes ?? []) as { code: string }[]).some((c) => c.code === main) ? { system: 'loinc', code: main } : stdCode(r, ['loinc']);
      return n ? { key: `vital:${canon(n)}`, kind: 'vital', name: n, code: vcode, names: [n] } : null;
    }
    case 'people':
      return { key: `person:${r.id}`, kind: 'person', name: String(r.name ?? 'Me'), code: null, names: [] };
  }
  return null;
}

/** The thing a record is (the plug-in's thingKey). */
export const thingKey = (r: RecordIn): ThingKeyOut | null => {
  const p = pointOf.get(r);
  return p ? thingOfPoint(p) : null;
};

/** Props a thing takes from its rows: an allergy's type and severity. */
export function thingProps(r: RecordIn, t: ThingKeyOut, had: Props = {}): Props {
  const row = pointOf.get(r)?.row;
  if (t.kind === 'person') return r.kind === 'person' && r.props.none ? { none: r.props.none } : {};
  if (t.kind === 'allergy') {
    if (had.type != null) return {};
    return row ? allergyProps(row) : { type: 'allergy' };
  }
  // A condition the records only suspect (an unconfirmed diagnosis read from FHIR) says so; one confirmed
  // record anywhere makes the thing confirmed.
  if ((t.kind === 'condition' || t.kind === 'symptom') && row && r.kind === t.kind) {
    const s = conditionStatus(row);
    if (!s) return {};
    if (had.clinical_status == null) return { clinical_status: s };
    if (had.clinical_status === 'suspected' && s !== 'suspected') return { clinical_status: s };
  }
  return {};
}

/** A conditions row's clinical status (active, resolved, suspected, …), or null when not given. */
export const conditionStatus = (row: Record<string, unknown>): string | null => (row.clinical_status ? String(row.clinical_status).toLowerCase() : null);
/** An unconfirmed diagnosis: never a confirmed link, and its words say so. */
export const isSuspected = (row: Record<string, unknown> | undefined | null) => !!row && conditionStatus(row) === 'suspected';

// ---------- things a row names besides itself ----------

/** What an allergy is to: a medicine (by its generic name) or another substance (a food, latex). */
export function allergenOf(r: Row): ThingKeyOut | null {
  const a = allergenKeyOf(r);
  if (!a) return null;
  // No names to look for: the allergy itself goes by the substance's names (and a medicine's are found anyway).
  if (a.drug) return { key: `med:${a.key}`, kind: 'medicine', name: cap(a.key), code: r.rxcui ? { system: 'rxnorm', code: String(r.rxcui) } : null, names: [] };
  const n = norm(String(r.substance ?? ''));
  return n ? { key: `substance:${n}`, kind: 'substance', name: cap(n), code: null, names: [] } : null;
}
/** The panel a lab result was printed in ("Lipid panel", "CMP"). */
export function panelOf(r: Row): ThingKeyOut | null {
  const n = norm(String(r.panel ?? ''));
  if (!n || n.length < 3) return null;
  // A test printed under its own name ("Hemoglobin A1c" under "Hemoglobin A1c") is in no panel.
  const own = thingOfPoint({ ref: '', table: 'lab_results', kind: 'lab_result', person: 'x', label: '', text: '', date: null, sensitive: false, suggested: false, row: r });
  if (own && [own.name, ...own.names].some((x) => norm(x) === n || canon(x) === canon(n))) return null;
  // Not looked for in text: the panel's name is shown, its tests are what is found.
  return { key: `panel:${n}`, kind: 'lab_panel', name: String(r.panel).trim(), code: null, names: [] };
}
/** Where a price was checked, when it is not one of the person's own pharmacies. */
export function sellerOf(r: Row): ThingKeyOut | null {
  const n = norm(String(r.seller ?? ''));
  return n ? { key: `seller:${n}`, kind: 'seller', name: String(r.seller).trim(), code: null, names: [] } : null;
}

/**
 * The practice a doctor works at, from the doctor's own row ("cardiology, Bayview Heart Clinic"): a proper name
 * (two or more capitalized words) that sounds like a place. Keyed as a clinic row of that name is, so a practice
 * saved as its own contact is the same thing. Current while the doctor is.
 */
const PLACE_WORD = /\b(clinic|care|center|centre|associates|medicine|health|practice|pediatrics|group|hospital|medical|partners|physicians|family|women'?s|specialists|institute|eye|heart|kidney)\b/i;
export function practiceOf(r: Row): ThingKeyOut | null {
  if (CONTACT_KIND[String(r.kind)] !== 'doctor') return null;
  const parts = [...String(r.practice ?? r.notes ?? '').split(/[,;\n]/), letterheadOf.get(r) ?? ''].map((x) => x.replace(/\([^)]*\)/g, '').trim());
  const place = parts.find((x) => PLACE_WORD.test(x) && (x.match(/\b[A-Z][\w'’&.-]*/g) ?? []).length >= 2 && x.length <= 60);
  if (!place) return null;
  const pn = personName(place);
  if (!pn) return null;
  const ended = r.active === 0 || !!r.ended_on;
  return { key: `clinic:${pn}`, kind: 'clinic', name: place, code: null, names: [place], state: ended ? 'past' : 'current' };
}

/** Things a record names besides itself (made as 'mentioned' when no record is them). */
export function alsoThings(r: RecordIn): ThingKeyOut[] {
  const p = pointOf.get(r);
  const row = p?.row;
  if (!row) return [];
  const out: (ThingKeyOut | null)[] = [];
  if (p.table === 'allergies') out.push(allergenOf(row));
  else if (p.table === 'lab_results') out.push(panelOf(row));
  else if (p.table === 'med_prices' && !sellerIsContact.get(row)) out.push(sellerOf(row));
  else if (p.table === 'care_contacts') out.push(practiceOf(row));
  return out.filter((x): x is ThingKeyOut => !!x);
}

// ---------- names ----------

/** Mention-only things: names in documents that no record has yet. */
export const TEXT_THINGS: TextThing[] = [
  ...[...new Set(Object.values(BRANDS))].map((g) => ({ key: `med:${g}`, kind: 'medicine', name: cap(g), names: [g, ...brandsOf(g)] })),
  ...LAB_TESTS.map((t) => ({ key: `lab:${t.id}`, kind: 'lab_test', name: t.name, names: [t.name.replace(/\s*\(.*?\)/g, ''), ...t.aliases] })),
  ...TOPICS.map((t) => ({ key: `topic:${t.id}`, kind: 'topic', name: t.name, names: t.words })),
];

/** Names too short or too common to find by themselves in free text. */
const WEAK_NAME = (n: string) => n.length < 3 || /^(iron|sugar|plan|lab|test|tests|heart|calcium|bp|er|hr|ca|k|na|cl|co2|bun|ast|alt|tg|hdl|ldl|crp|esr|pt|inr|t3|t4|wbc|rbc|mcv|mch|rdw|mpv)$/.test(n);
const SHORT_OK = /^(a1c|hba1c|ldl|hdl|tsh|psa|wbc|rbc|egfr|bun|alt|ast|inr|bmi|crp|hiv|hcv|hpv)$/;
export const weakName = (n: string) => WEAK_NAME(n) && !SHORT_OK.test(n);

const SENSITIVE_TEXT = /\b(hiv|hepatitis c|hcv|syphilis|rpr|chlamydia|gonorrh|trichomon|herpes|hsv|std|sti|pregnan|hcg|drug screen|urine drug|tox screen)\w*/i;
export const isSensitiveText = (text: string) => SENSITIVE_TEXT.test(text);

export const fixWord = (w: string, own: readonly string[]) => fixSpelling(w, own);

/** Topics are what things are about, never named together with them. */
export const coMentionSkip = (kind: string) => kind === 'topic';

/**
 * Topics a thing belongs to (metformin → diabetes and blood sugar), from the approved word lists. A family
 * member's condition is not about the person's own topics.
 */
export function nameRules(things: readonly ThingView[], scope: string): { nodes: ThingIn[]; edges: EdgeIn[] } {
  const nodes: ThingIn[] = [];
  const edges: EdgeIn[] = [];
  const topicId = new Map<string, string>();
  for (const th of things) if (th.node.kind === 'topic') topicId.set(th.node.key, th.node.id);
  const idOf = (key: string) => topicId.get(key) ?? nodeId(scope, 'thing', key);
  for (const th of things) {
    if (th.node.kind === 'topic' || th.node.kind === 'family_history') continue;
    for (const t of TOPICS) {
      if (!t.words.some((w) => th.names.has(norm(w)) || [...th.names].some((n) => n.split(' ').includes(norm(w))))) continue;
      const key = `topic:${t.id}`;
      if (!topicId.has(key) && !nodes.some((x) => x.key === key)) nodes.push({ key, kind: 'topic', name: t.name, names: t.words, suggested: false });
      edges.push({ a: th.node.id, rel: 'about', b: idOf(key), origin: 'rule:topic-words' as Origin });
    }
  }
  return { nodes, edges };
}
