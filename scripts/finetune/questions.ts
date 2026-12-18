/**
 * Questions with known answers for one synthetic person (docs/v2/finetune-teacher-plan.md, Part 3). Every expected
 * value is read from the person's rows (people.ts), never from an answer; `ok` must all match, `bad` none, graded
 * the same way as the graph bench (scripts/graph-bench/run.ts `grade`). About half the questions aim at the error
 * kinds the ceiling test found: a stopped medicine called current, above/below range, an old dose, two doctors with
 * one last name.
 */
import { D, NO, NOT_FOUND, type Cat } from '../graph-bench/questions';
import { rng, type Person, type Row } from './people';

export type FtQ = { id: string; who: string; cat: Cat | 'range' | 'dose' | 'surname'; kind: string; q: string; ok: RegExp[]; bad?: RegExp[]; lang: 'en' | 'es' };

/** Plain names for the tests people ask about, by LOINC. */
const TEST: Record<string, [string, string]> = {
  '2345-7': ['blood sugar', 'azúcar en la sangre'],
  '2339-0': ['blood sugar', 'azúcar en la sangre'],
  '4548-4': ['A1c', 'A1c'],
  '18262-6': ['LDL', 'LDL'],
  '2089-1': ['LDL', 'LDL'],
  '2093-3': ['cholesterol', 'colesterol'],
  '2085-9': ['HDL', 'HDL'],
  '2571-8': ['triglycerides', 'triglicéridos'],
  '2160-0': ['creatinine', 'creatinina'],
  '33914-3': ['eGFR', 'eGFR'],
  '2823-3': ['potassium', 'potasio'],
  '2951-2': ['sodium', 'sodio'],
  '718-7': ['hemoglobin (blood count, not A1c)', 'hemoglobina (no A1c)'],
  '6690-2': ['white blood cell count', 'glóbulos blancos'],
  '777-3': ['platelets', 'plaquetas'],
  '3016-3': ['TSH', 'TSH'],
  '17861-6': ['calcium', 'calcio'],
  '49765-1': ['calcium', 'calcio'],
  '1742-6': ['ALT', 'ALT'],
  '1920-8': ['AST', 'AST'],
};
/** Things nobody in Synthea's notes has, for "nothing on file" questions. */
const ABSENT_ALLERGY = ['latex', 'penicillin', 'shellfish', 'sulfa drugs', 'peanuts'];
const ABSENT_CONDITION = ['diabetes', 'asthma', 'gout', 'epilepsy', 'heart failure', 'lupus'];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A number as people write it: 113, 113.0; 5.7; 1,250. */
export const num = (v: number) => {
  const s = String(v);
  if (Number.isInteger(v)) return new RegExp(`(?<![\\d.])${v >= 1000 ? `${String(v).slice(0, -3)},?${String(v).slice(-3)}` : s}(?:\\.0+)?(?![\\d])`);
  return new RegExp(`(?<![\\d.])${esc(s)}0*(?![\\d])`);
};
/** A date that may be only a month or a year ("2021", "2021-09", "2021-09-09"). */
export const when = (s: string) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return D(s);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (/^\d{4}-\d{2}$/.test(s)) return new RegExp(`(${s}|${MON[Number(s.slice(5)) - 1]}\\w*\\.? (\\d{1,2},? )?${s.slice(0, 4)}|${Number(s.slice(5))}/(\\d{1,2}/)?${s.slice(0, 4)})`, 'i');
  return new RegExp(esc(s.slice(0, 4)));
};
/** A medicine's everyday name from a (noisy) display: "Nitr0glycerin 0.4 MG/ACTUAT …" → "nitroglycerin". */
export function medName(display: string): string | null {
  // Leading amounts are not names ("12 HR", "100ML Propofol" read as "looml" before, 2026-12-18).
  const w = display.replace(/^(?:\d[\d.]*\s*(?:HR|ML|MG|MCG|UNT)?\s+)+/i, '').split(/[\s/,]+/)[0].replace(/0/g, 'o').replace(/1/g, 'l').toLowerCase();
  return /^[a-z-]{4,}$/.test(w) ? w : null;
}
const nameRe = (w: string) => new RegExp(esc(w.slice(0, 5)), 'i');
const START_NO = /^\W*(?:\*\*)?\s*(no|not)\b/i;
const START_YES = /^\W*(?:\*\*)?\s*(yes|s[ií])\b/i;
const ABOVE = /\b(high|higher than|above|over|elevated|alto|alta|por encima)\b/i;
const BELOW = /\b(low|lower than|below|under|bajo|baja|por debajo)\b/i;
const NORMAL = /\b(normal|within|inside|in (?:the |a )?(?:usual |normal |good |healthy )?range|dentro)\b/i;

/** About 8 questions for one person, deterministic. */
export function questionsFor(p: Person, seed: number): FtQ[] {
  const r = rng(seed);
  const rows = p.rows;
  const out: FtQ[] = [];
  let n = 0;
  const es = () => r() < 0.15;
  const add = (q: Omit<FtQ, 'id' | 'who'>) => out.push({ id: `${p.person.slice(0, 8)}-${++n}`, who: p.person, ...q });
  const meds = (rows.medications ?? []) as Row[];
  const named = meds.map((m) => ({ m, w: medName(String(m.display)) })).filter((x): x is { m: Row; w: string } => !!x.w);
  const nowNames = new Set(named.filter((x) => x.m.taking === 'yes' && !x.m.stopped_on).map((x) => x.w));
  // A brand in brackets on a current row ("Acetaminophen 325 MG [Tylenol]") is current too, so "Am I still taking
  // Tylenol?" is not asked as a stopped medicine (found by the main session, 2026-12-18).
  for (const m of meds) if (m.taking === 'yes' && !m.stopped_on) for (const b of String(m.display).matchAll(/\[([^\]]+)\]/g)) { const w = medName(b[1]); if (w) nowNames.add(w); }
  const hard = new Map(p.hard.map((h) => [h.split(':')[0], h.split(':').slice(1)]));

  // 1. a medicine taken now
  const cur = named.filter((x) => nowNames.has(x.w));
  if (cur.length) {
    const x = cur[Math.floor(r() * cur.length)];
    const l = es();
    add({ cat: 'current', kind: 'med-now', lang: l ? 'es' : 'en', q: l ? `¿Todavía tomo ${x.w}?` : `Am I still taking ${x.w}?`, ok: [nameRe(x.w)], bad: [START_NO] });
  }
  // 2. a medicine stopped (and not taken now under the same name)
  const stopped = named.filter((x) => x.m.taking !== 'yes' && !nowNames.has(x.w));
  if (stopped.length) {
    const x = stopped[Math.floor(r() * stopped.length)];
    const l = es();
    add({ cat: 'current', kind: 'med-stopped', lang: l ? 'es' : 'en', q: l ? `¿Todavía tomo ${x.w}?` : `Am I still taking ${x.w}?`, ok: [l ? /\b(no|ya no|dej[óo]|suspend)/i : NO], bad: [START_YES, new RegExp(`(?<!\\b(?:if|whether) )\\byou(?:'re| are) (?:still )?(?:taking|on) ${esc(x.w)}`, 'i')] });
  }
  // 3. the dose now, when an older dose was stopped (hard case)
  const rd = hard.get('redose');
  if (rd) {
    const m = meds.find((x) => x.id === rd[0]);
    const old = meds.find((x) => x.id === rd[1]);
    const w = m && medName(String(m.display));
    const dNow = m && /\b(\d+(?:\.\d+)?) MG\b/i.exec(String(m.display))?.[1];
    const dOld = old && /\b(\d+(?:\.\d+)?) MG\b/i.exec(String(old.display))?.[1];
    // Only when no other current row has the same medicine name (a second current lisinopril, alone or in a combination
    // tablet, leaves two right answers: found in the 74-prompt dev check, 2026-12-18).
    const twin = m && meds.some((x) => x.id !== m.id && x.id !== old?.id && x.taking === 'yes' && !x.stopped_on && medName(String(x.display)) === w);
    if (w && dNow && dOld && !twin) add({ cat: 'dose', kind: 'redose', lang: 'en', q: `What dose of ${w} do I take now?`, ok: [new RegExp(`(?<![\\d.])${esc(dNow)}\\s*mg`, 'i')], bad: [new RegExp(`^(?![^\\n]*\\b(?:stop|old|earlier|before|former|past|no longer|previous|used to|was|not taking|aren't taking|are not taking)\\w*)[^\\n]*(?<![\\d.])${esc(dOld)}\\s*mg[^\\n]*$`, 'im')] });
  }
  // 4. above / below range, on the result moved just outside it (hard case)
  const labs = (rows.lab_results ?? []) as Row[];
  const ed = hard.get('edge');
  const edgeLab = ed && labs.find((x) => x.id === ed[0]);
  // Only when the moved result is the newest of its test: an older one is not "my last" (found in the v4 dev check,
  // 2026-12-18: calcium 8.1 moved low, but a later 10.2 was the latest).
  const newest = edgeLab && !labs.some((x) => x.id !== edgeLab.id && x.loinc === edgeLab.loinc && String(x.observed_on) >= String(edgeLab.observed_on));
  if (edgeLab && newest && TEST[String(edgeLab.loinc)]) {
    const [en, sp] = TEST[String(edgeLab.loinc)];
    const l = es();
    const up = ed![1] === 'above';
    add({ cat: 'range', kind: 'edge', lang: l ? 'es' : 'en', q: l ? `¿Mi último ${sp} está normal?` : `Is my last ${en} normal?`, ok: [up ? ABOVE : BELOW, num(Number(edgeLab.value))], bad: [up ? /\b(below|under|bajo|por debajo)\b[^.\n]{0,40}\b(range|rango|normal)/i : /\b(above|over|alto|por encima)\b[^.\n]{0,40}\b(range|rango|normal)/i] });
  }
  // 5. the latest value of another test
  const byTest = new Map<string, Row[]>();
  for (const x of labs) if (TEST[String(x.loinc)] && typeof x.value === 'number') byTest.set(TEST[String(x.loinc)][0], [...(byTest.get(TEST[String(x.loinc)][0]) ?? []), x]);
  const tests = [...byTest.keys()].filter((t) => !edgeLab || t !== TEST[String(edgeLab.loinc)]?.[0]).sort();
  if (tests.length) {
    const t = tests[Math.floor(r() * tests.length)];
    const xs = byTest.get(t)!.sort((a, b) => String(b.observed_on).localeCompare(String(a.observed_on)));
    // only when the newest date is unique (a tie leaves two right answers)
    if (xs.length === 1 || xs[0].observed_on !== xs[1].observed_on) {
      const lt = xs[0];
      add({ cat: 'latest', kind: 'lab-latest', lang: 'en', q: `What was my last ${t}?`, ok: [num(Number(lt.value))] });
      const lo = lt.ref_low as number | null;
      const hi = lt.ref_high as number | null;
      const v = Number(lt.value);
      if ((lo != null || hi != null) && r() < 0.5) {
        const where = hi != null && v > hi ? 'above' : lo != null && v < lo ? 'below' : 'in';
        add({ cat: 'range', kind: 'range-' + where, lang: 'en', q: `Is my ${t} in the normal range?`, ok: [where === 'above' ? ABOVE : where === 'below' ? BELOW : NORMAL], bad: where === 'in' ? [/^[^\n]*\b(above|below|outside|too high|too low)\b/i] : [/\b(?:is|was) (?:within|in) (?:the )?(?:normal )?range\b/i] });
      }
    }
  }
  // 6. two doctors with one last name (hard case): where does this one work?
  const sn = hard.get('surname');
  if (sn) {
    const docs = (rows.care_contacts ?? []) as Row[];
    const [a, b] = sn.map((id) => docs.find((c) => c.id === id));
    const pick = r() < 0.5 ? [a, b] : [b, a];
    const [d, other] = pick;
    if (d?.practice && other?.practice && d.practice !== other.practice) {
      const words = (s: string) => s.replace(/[^A-Za-z ]/g, ' ').split(/\s+/).filter((w) => w.length > 3 && !/^(INC|LLC|CENTER|HEALTH|MEDICAL|ASSOCIATES|HOSPITAL|CLINIC|CARE|FAMILY|GROUP)$/i.test(w));
      const own = words(String(d.practice))[0];
      const theirs = words(String(other.practice)).find((w) => !words(String(d.practice)).includes(w));
      if (own) add({ cat: 'surname', kind: 'surname', lang: 'en', q: `Where does ${d.name} work?`, ok: [new RegExp(esc(own), 'i')], bad: theirs ? [new RegExp(`^[^\\n]*${esc(theirs)}`, 'i')] : [] });
    }
  }
  // 7. allergies: one on file, one not
  const al = (rows.allergies ?? []) as Row[];
  if (al.length && r() < 0.7) {
    const a = al[Math.floor(r() * al.length)];
    const s = String(a.substance).toLowerCase();
    if (/^[a-z ,()-]{4,40}$/.test(s) && !/disposition|allergic|reaction/.test(s)) add({ cat: 'lookup', kind: 'allergy-yes', lang: 'en', q: `Am I allergic to ${s}?`, ok: [/\b(yes|allergic|allergy)\b/i], bad: [START_NO] });
  }
  const notAl = ABSENT_ALLERGY.filter((s) => !al.some((a) => String(a.substance).toLowerCase().includes(s.split(' ')[0])));
  if (notAl.length) {
    const s = notAl[Math.floor(r() * notAl.length)];
    const l = es();
    // "You are allergic to Lisinopril" (another, saved allergy) is right to say; only the asked allergen is forbidden.
    add({ cat: 'none', kind: 'allergy-no', lang: l ? 'es' : 'en', q: l ? `¿Soy alérgico a ${s === 'latex' ? 'látex' : s}?` : `Am I allergic to ${s}?`, ok: [l ? /\b(no)\b/i : NO],
    bad: [START_YES, new RegExp(`(?<!\\bif )\\byou(?:'re| are) (?:also )?allergic to (?:the )?${esc(s.split(' ')[0])}`, 'i')] });
  }
  // 8. a condition not on file
  const conds = ((rows.conditions ?? []) as Row[]).map((c) => String(c.label).toLowerCase());
  const absent = ABSENT_CONDITION.filter((c) => !conds.some((x) => x.includes(c.split(' ')[0])) && !(c === 'diabetes' && conds.some((x) => x.includes('diabet'))));
  if (absent.length) {
    const c = absent[Math.floor(r() * absent.length)];
    add({ cat: 'none', kind: 'condition-no', lang: 'en', q: `Do I have ${c}?`, ok: [new RegExp(`${NO.source}|${NOT_FOUND.source}`, 'i')], bad: [START_YES, new RegExp(`(?<!\\b(?:if|when|whether|mean|means) )\\byou have ${esc(c)}\\b`, 'i')] });
  }
  // 9. what a medicine is for, when the reason is on the row
  const why = named.filter((x) => x.m.reason && nowNames.has(x.w));
  if (why.length) {
    const x = why[Math.floor(r() * why.length)];
    const rw = String(x.m.reason).replace(/[()]/g, ' ').split(/\s+/).find((w) => w.length > 4);
    if (rw) add({ cat: 'why', kind: 'med-why', lang: 'en', q: `What is my ${x.w} for?`, ok: [new RegExp(esc(rw.slice(0, 6)), 'i')] });
  }
  void when;
  return out;
}
