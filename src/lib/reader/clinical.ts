/**
 * A doctor's note, a records summary or a talked note, read with rules (no AI): the medicines with what
 * happened to each (started, stopped, kept), the conditions on the problem list or in the assessment, the
 * doctor who wrote it and their practice. Pure. extract.ts byRules adds these to what the other rules find,
 * so paste, talk, a visit note and the words of a photo all get them; the AI reader is checked against them
 * (reader/said.ts). Measured by scripts/graph-bench/read-docs.ts (free text into the graph) and tested by
 * scripts/clinical-rules-selftest.ts.
 *
 * Safe by design: a medicine needs a medicine word from the bundled drug list AND a medicine context (a
 * medicines list, a dose, or a verb like start, stop, continue); a condition needs a known condition name
 * (data/codes.ts) in a reason, assessment or problem line, or a line of a problem list; "no", "denies",
 * "family history" and "rule out" lines give no condition.
 */
import { CONDITION_CODES } from '@/data/codes';
import type { Found } from '@/lib/extract';
import { fixSpelling, genericName } from '@/lib/kb/vocab';
import { treatsPrior } from '@/lib/health-graph/treats-prior';
import { isDrugWord } from '@/lib/med-name';

type Item = Omit<Found, 'key' | 'on'>;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** 01/18/2022, 1/18/22, 2022-01-18, January 18, 2022, 18 Jan 2022 → YYYY-MM-DD. */
export function dayOf(s: string): string | undefined {
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /\b(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  m = /\b([A-Z][a-z]{2,8})\.? (\d{1,2}),? (\d{4})\b/.exec(s);
  if (m && MONTHS.includes(m[1].slice(0, 3).toLowerCase())) return `${m[3]}-${String(MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  m = /\b(\d{1,2}) ([A-Z][a-z]{2,8})\.? (\d{4})\b/.exec(s);
  if (m && MONTHS.includes(m[2].slice(0, 3).toLowerCase())) return `${m[3]}-${String(MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return undefined;
}

export const NOTE_DATE = /\b(?:visit date|date of (?:visit|service)|visit|dos|seen on|encounter date|report date|date)\s*:\s*([^\n]{6,24})/i;
const CRED = '(?:MD|M\\.D\\.|DO|NP|PA-C|PA|DPM|OD|DDS)';
/** "Provider: Miguel Ruiz, MD", "Samuel Hale, MD - Cardiology", "Electronically signed by Rebecca Hale, MD". */
export const PROVIDER_LINE = new RegExp(`(?:^|provider:|signed by|seen by|physician:|doctor:)\\s*(?:Dr\\.?\\s+)?([A-Z][a-z'’-]+(?:\\s+[A-Z]\\.)?\\s+[A-Z][a-z'’-]+(?:-[A-Z][a-z]+)?),?\\s+${CRED}\\b(?:\\s*[-–,]\\s*([A-Za-z ]{4,40}))?`, 'im');
const DR_NAMED = /\b(?:with|by|from|see|saw)\s+Dr\.?\s+([A-Z][a-z'’-]+(?:\s+[A-Z][a-z'’-]+)?)/g;
const PLACE = /\b(CLINIC|CARE|CENTER|CENTRE|ASSOCIATES|MEDICINE|HEALTH|PRACTICE|PEDIATRICS|GROUP|MEDICAL|PARTNERS|PHYSICIANS|SPECIALISTS|INSTITUTE)\b/i;
/** A letterhead that is not a practice: an insurer, a card, a records report. */
const NOT_PRACTICE = /\b(PLAN|INSURANCE|CARD|IDENTIFICATION|MEMBER|BENEFITS|RECORD|REPORT|SUMMARY|STATEMENT|BILL|INVOICE|PHARMACY)\b/;
const SPECIALTY = /\b(cardiology|nephrology|endocrinology|internal medicine|family medicine|pediatrics|obstetrics|ob\/?gyn|ophthalmology|optometry|rheumatology|pulmonology|gastroenterology|neurology|dermatology|psychiatry|oncology|urology|primary care)\b/i;

/** A section heading: in capitals ("3. PROBLEMS") or ending in a colon ("Current medications:"). */
const HEAD = /^\s*(?:\d+\.\s*)?([A-Z][A-Z /&(),-]{2,60}|[A-Z][A-Za-z /&-]{2,40}:)\s*$/;
const MED_HEAD = /\b(medications?|medicines?|meds|med list|prescriptions?)\b/i;
const PROBLEM_HEAD = /\b(problems?|problem list|diagnos[ie]s|active conditions|conditions|assessment)\b/i;
const OTHER_HEAD = /\b(allerg|vital|lab|result|immuniz|vaccin|appointment|demograph|objective|subjective|history|plan|follow|contents)\b/i;
const ASSESS_LINE = /^\s*(?:\d+\.\s+|[-•*]\s*)|\b(assessment|impression|diagnos|reason(?: for visit)?|plan|hpi|history of present illness|pmh|past medical history|problem)\b\s*:?|\b\d+ ?(?:yo|y\/o|year[- ]old)\b|\bweeks? pregnant\b/i;
const NEGATED = /\b(no|not|denies|denied|without|negative for|rule out|r\/o|ruled out|family history|mother|father|sister|brother|screening for|risk of|risk for)\b/i;

/** A clause that records an allergy or a side effect ("added X to intolerances", "allergic to X"). */
const INTOLERANCE = /\b(intoleran\w*|allerg\w*|side effects? list|adverse reaction)\b/i;
// English, Spanish and Haitian Creole. `(?![a-zà-ÿ])`: "quit" is not the start of "quitó" (a plain \b stops at "ó").
const STOP = /\b(stop|stopped|stopping|discontinue|discontinued|d\/c|quit|no longer|came off|taken off|hold|held|inactive|dej[eéoó]|dej[oó] de|suspend[ií][oó]?|suspendido|quit[oó]|quitaron|ya no (?:tomo|toma)|sispann|kanpe)(?![a-zà-ÿ])/i;
const START = /\b(start|started|starting|begin|began|add|added|initiate|initiated|new prescription|prescribed|switch(?:ed)? to|change(?:d)? to|empec[eé]|empez[oó]|comenc[eé]|inici[oó]|me (?:dio|dieron|recet[oó]|recetaron|mand[oó])|recet[oó]|k[oò]manse)(?![a-zà-ÿ])/i;
const KEEP = /\b(now|still|continue|continued|keep|kept|on(?!\s+(?:\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d))|taking|takes|tolerating|refill|refilled|increase|increased|decrease|decreased|raise|raised|lower|lowered|active|current)\b/i;
const DOSE = /\b(\d{1,3}(?:,\d{3})+(?:\.\d+)?\s?(?:mg|mcg|µg|g|units?|meq|ml|puffs?|iu)|\d+(?:\.\d+)?\s?(?:mg|mcg|µg|g|units?|meq|ml|puffs?|iu)(?:\/\d*\s?(?:ml|actuation|hr))?)\b/i;
const HOW = /\b(once|twice|three times|four times|daily|nightly|at bedtime|every \d+ (?:hours|days)|weekly|monthly|bid|tid|qid|qd|qhs|prn|as needed|in the morning|with meals)\b[^.;\n]{0,40}/i;

/** Minerals and sugars that are also blood tests: followed by a plain number they are a result. */
const LAB_WORD = /^(potassium|sodium|calcium|magnesium|iron|glucose|phosphorus|zinc|vitamin d|vitamin b12|b12|folate|ferritin)$/i;

/** Words of the drug list that are how or when, not what ("twice daily", "tablet"). */
const NOT_A_DRUG = /^(ace|arb|skin|weight|bid|tid|qid|qd|qhs|prn|po|one|two|three|half|whole|daily|once|twice|tablets?|capsules?|caps?|tabs?|oral|release|extended|delayed|morning|evening|bedtime|night|nightly|weekly|units?|dose|doses|mouth|take|takes|solution|injection|pen|pens|inhaler|cream|drops?|patch|chewable|strength|regular|plus|day|hours?|every|with|meals?|blood|sugar|test|guide|strips?|meter|monitor|sensor|lancets?|needles?|syringes?|supplies)$/i;
/** A medicine word followed by one of these is a supply ("glucose test strips", "insulin pen needles"), not a medicine. */
const SUPPLY = /^(test|strips?|meter|monitor|sensor|lancets?|needles?|syringes?|supplies|pen needles?)$/i;

/** The medicine words starting at a token, as long as they are drug words ("insulin glargine", "potassium chloride"). */
function drugAt(words: string[], i: number): string | null {
  const out: string[] = [];
  for (let j = i; j < words.length && out.length < 3; j++) {
    // "apixaban (Eliquis)": the brand in brackets is the same medicine, not more of its name.
    if (out.length && /^[(\[]/.test(words[j])) break;
    // "vitamin D3", "vitamin B12": the letter is part of the name.
    if (out.length && /^vitamin$/i.test(out[out.length - 1]) && /^[A-Za-z]\d{0,2}[,.]?$/.test(words[j])) {
      out.push(words[j].replace(/[,.]$/, '').toUpperCase());
      continue;
    }
    let w = words[j].replace(/[^A-Za-z-]/g, '');
    if (w.length < 3 || NOT_A_DRUG.test(w)) break;
    // Said or typed with a slip ("lisinipril", "losarten"): the medicine it is one or two letters from.
    if (!isDrugWord(w)) {
      const fixed = w.length >= 6 ? fixSpelling(w) : null;
      if (!fixed || !isDrugWord(fixed)) break;
      w = fixed;
    }
    out.push(w);
  }
  return out.length ? out.join(' ') : null;
}

export const cap = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(Ckd|Copd|Gerd|Adhd|Hiv)\b/g, (w) => w.toUpperCase());
/** Condition names the code list has no entry for (words only, never a code: data/codes.ts keeps the codes). */
const MORE_CONDITIONS = ['gestational hypertension', 'preeclampsia', 'gestational diabetes', 'pregnancy', 'diabetic retinopathy', 'retinopathy', 'heart failure with reduced ejection fraction', 'iron deficiency', 'anemia', 'pregnant'];
const NAMES = [...CONDITION_CODES.flatMap((c) => c.names.filter((n) => (n.length >= 4 && !/^[a-z0-9]{2,4}$/.test(n)) || /^(copd|ckd|gerd|adhd)$/.test(n))), ...MORE_CONDITIONS].sort((a, b) => b.length - a.length);
export const conditionsIn = (line: string): string[] => {
  const l = ` ${line.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')} `;
  const out: string[] = [];
  let rest = l;
  for (const n of NAMES)
    if (rest.includes(` ${n} `)) {
      out.push(n);
      rest = rest.replace(` ${n} `, ' ');
    }
  return out;
};

/** Problem shorthand doctors write at the start of an assessment line ("HTN:", "DM2 -"), in capitals only. */
const PROBLEM_SHORT: Record<string, string> = {
  HTN: 'hypertension', DM2: 'type 2 diabetes', T2DM: 'type 2 diabetes', DM: 'diabetes', HLD: 'hyperlipidemia', CHF: 'heart failure',
  HFREF: 'heart failure with reduced ejection fraction', AFIB: 'atrial fibrillation', 'A-FIB': 'atrial fibrillation', CKD: 'chronic kidney disease',
  COPD: 'copd', GERD: 'gerd', OA: 'osteoarthritis', RA: 'rheumatoid arthritis', CAD: 'coronary artery disease', OSA: 'sleep apnea',
};
/**
 * The problem a line opens with ("Hypertension. BP 148/92 ...", "HTN: continue lisinopril", "1. Type 2 diabetes - A1c 8.2"):
 * a known condition (or shorthand) before the line's first colon, dash or full stop.
 */
function problemOf(line: string): string | undefined {
  const lead = line.replace(/^\s*(?:\d+[.)]|[-•*])\s*/, '');
  const head = lead.split(/:|\s[-–—]\s|\.\s|\.$|,/)[0];
  if (!head || head.length > 60) return undefined;
  const short = /^([A-Za-z][A-Za-z0-9-]{1,5})\b/.exec(head)?.[1];
  if (short && short === short.toUpperCase() && PROBLEM_SHORT[short.toUpperCase()]) return PROBLEM_SHORT[short.toUpperCase()];
  const c = conditionsIn(head)[0];
  return c && !NEGATED.test(head) ? c : undefined;
}

/** Medicines named in one clause, with what the clause says happened to them. */
function medsIn(clause: string, inList: boolean): { name: string; status: 'active' | 'stopped'; start: boolean; detail?: string; how?: string }[] {
  const words = clause.split(/\s+/);
  const out: { name: string; status: 'active' | 'stopped'; start: boolean; detail?: string; how?: string }[] = [];
  const dose = DOSE.exec(clause)?.[1];
  const ctx = inList || !!dose || STOP.test(clause) || START.test(clause) || KEEP.test(clause);
  if (!ctx) return out;
  // "switch from lisinopril to losartan": the first is stopped, the second started.
  const from = /\bfrom\s+([A-Za-z-]+)(?:\s+\S+){0,3}?\s+to\s+([A-Za-z-]+)/i.exec(clause);
  for (let i = 0; i < words.length; i++) {
    const found = drugAt(words, i);
    if (!found) continue;
    // The words before and after it, by position (a fixed slip is not in the clause as spelled).
    const before = words.slice(0, i).join(' ');
    i += found.split(' ').length - 1;
    const after = words.slice(i + 1).join(' ');
    if (SUPPLY.test((words[i + 1] ?? '').replace(/[^A-Za-z]/g, ''))) continue;
    const name = found;
    // A lab line ("Potassium 4.3 mmol/L", "Glucose 187 High") is not a medicine.
    if (!inList && /\b(mmol|mg\/dl|iu\/l|u\/l|ng\/ml|uiu|high|low|ref|range|result)\b/i.test(clause) && !STOP.test(clause) && !START.test(clause)) continue;
    // A blood level said with its number ("sodium 131", "potassium was 5.6", "calcium of 10.9") is a lab, not a medicine,
    // unless a dose unit or a start or stop verb says it is taken.
    if (LAB_WORD.test(name) && new RegExp(`\\b${name}\\b(?:\\s+(?:level|levels|was|is|of|at|=|:|came back|today))*\\s*[<>]?\\d`, 'i').test(clause) && !DOSE.test(after) && !STOP.test(clause) && !START.test(clause)) continue;
    let status: 'active' | 'stopped' = 'active';
    let start = false;
    if (from && from[1].toLowerCase() === name.split(' ')[0].toLowerCase()) status = 'stopped';
    else if (from && from[2].toLowerCase() === name.split(' ')[0].toLowerCase()) start = true;
    else if (/\((discontinued|stopped|inactive|expired)\b/i.test(after) && !words.slice(i + 1).some((x) => drugAt([x], 0))) status = 'stopped';
    else {
      // The verb nearest before the medicine decides ("stopped the lisinopril, now on losartan").
      const last = (re: RegExp) => Math.max(-1, ...[...before.matchAll(new RegExp(re.source, 'gi'))].map((x) => x.index ?? -1));
      const [st, sa, ke] = [last(STOP), last(START), last(KEEP)];
      if (st > sa && st > ke) status = 'stopped';
      else if (sa > ke) start = true;
    }
    // One name per medicine: the generic for a brand ("Glucophage" → metformin), without salt or form words.
    out.push({ name: cap(genericName(name) || name.toLowerCase()), status, start, detail: DOSE.exec(after)?.[1], how: HOW.exec(after)?.[0]?.trim() });
  }
  return out;
}

const PHONE = /\(?\b(\d{3})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})\b/;
/**
 * The phone on a letterhead: the lines above the patient or date line (at most the first 6). A number after "fax"
 * or "F:" is skipped; "Tel", "Phone", "Ph", "Office" or a bare number is taken.
 */
export function letterheadPhone(lines: string[]): string | undefined {
  for (const raw of lines.slice(0, 6)) {
    const l = raw.trim();
    if (/^(patient|name|re|dob|date|visit|member|to|from|subject)\b\s*:?/i.test(l) || /\b(patient|dob|date of birth)\s*:/i.test(l)) break;
    // Each number on the line, with the word before it.
    for (const m of l.matchAll(new RegExp(PHONE.source, 'g'))) {
      const before = l.slice(0, m.index ?? 0);
      if (/\b(fax|f)\s*[:.#]?\s*$/i.test(before)) continue;
      return `(${m[1]}) ${m[2]}-${m[3]}`;
    }
  }
  return undefined;
}

/** Drug families named in notes instead of the medicine ("ACE inhibitor cough", "statin myalgias"). */
const DRUG_FAMILY: [RegExp, string][] = [
  [/pril$/i, 'ace[- ]?inhibitors?|ace-?i'],
  [/sartan$/i, 'arbs?|angiotensin receptor blockers?'],
  [/statin$/i, 'statins?'],
  [/olol$/i, 'beta[- ]?blockers?'],
  [/dipine$/i, 'calcium channel blockers?'],
  [/gliflozin$/i, 'sglt-?2(?: inhibitors?)?'],
  [/glutide$|tide$/i, 'glp-?1(?: agonists?)?'],
  [/^(metformin)$/i, 'metformin'],
];
/** Side effects a note may give as why a medicine was stopped (English, Spanish, Haitian Creole). */
const SIDE = 'dry cough|cough|rash|hives|itching|angioedema|swelling|ankle swelling|leg swelling|edema|dizziness|lightheadedness|nausea|vomiting|diarrhea|constipation|muscle pain|muscle aches?|muscle cramps|myalgias?|headaches?|fatigue|low blood sugars?|hypoglycemia|upset stomach|stomach upset|insomnia|tos seca|tos|mareos?|n[aá]useas?|diarrea|picaz[oó]n|ronchas|erupci[oó]n|hinchaz[oó]n|dolor muscular|tous|gratel|vètij|anvi vomi';
/**
 * Why a stopped medicine was stopped, when the same note says it gave a side effect (a cause word, never "on":
 * "swelling on furosemide" is the illness the medicine did not fix, not what it caused): "cough from lisinopril",
 * "lisinopril-induced cough", "ACE inhibitor cough", "stopped metformin because of diarrhea", "tos por el
 * lisinopril". Only what the note says ("side_effect: cough"); never a guess from what the medicine can do.
 */
export function stopReasonIn(text: string, med: string): string | undefined {
  const m = med.toLowerCase().split(' ')[0];
  if (m.length < 4) return undefined;
  const fam = DRUG_FAMILY.find(([re]) => re.test(m))?.[1];
  const who = `(?:${m}${fam ? `|${fam}` : ''})`;
  const t = text.toLowerCase().replace(/\s+/g, ' ');
  const pats = [
    new RegExp(`\\b(${SIDE})\\b[^.;]{0,40}?\\b(?:from|due to|caused by|secondary to|because of|related to|por|debido a|akoz)\\s+(?:the |his |her |el |la |su )?${who}\\b`),
    new RegExp(`\\b${who}[- ](?:induced |related |associated |intolerance[: ]+)?(${SIDE})\\b`),
    new RegExp(`\\b(?:stop(?:ped)?|discontinued?|d\\/c|held|suspend\\w*|dej\\w*|sispann)\\s+(?:the |el |la )?${m}\\b[^.;]{0,30}?\\b(?:because of|due to|for|from|por|debido a|akoz)\\s+(?:the |a |la |el )?(${SIDE})\\b`),
    new RegExp(`\\b${m}\\b\\s*\\((${SIDE})\\)`),
  ];
  for (const re of pats) {
    const hit = re.exec(t);
    // "no cough on lisinopril", "denies rash": not a side effect.
    if (hit && !/\b(no|not|denies|denied|without|sin|pa gen)\s+(?:\w+\s+)?$/.test(t.slice(Math.max(0, (hit.index ?? 0) - 20), hit.index))) return `side_effect: ${hit[1]}`;
  }
  return undefined;
}

export function clinicalByRules(text: string): Item[] {
  const out: Item[] = [];
  const lines = text.split(/\n/);
  const date = dayOf(NOTE_DATE.exec(text)?.[1] ?? '') ?? dayOf(lines.slice(0, 6).join(' '));
  // The doctor who wrote it, and the practice on the letterhead.
  const pm = PROVIDER_LINE.exec(text);
  const practice = lines
    .slice(0, 4)
    .map((l) => l.trim())
    .find((l) => l.length <= 60 && l.split(/\s+/).length >= 2 && /^[A-Z][A-Z &'.-]+$/.test(l) && PLACE.test(l) && !NOT_PRACTICE.test(l));
  const practiceName = practice ? cap(practice.toLowerCase()).replace(/'S\b/g, "'s") : undefined;
  let doctor: string | undefined;
  // The office phone printed on the letterhead ("Tel (555) 201-3344"), never the fax: the practice's, and the
  // signing doctor's when the note has one.
  const phone = practice || pm ? letterheadPhone(lines) : undefined;
  if (pm) {
    doctor = `Dr. ${pm[1].trim()}`;
    const spec = (pm[2] && SPECIALTY.exec(pm[2])?.[1]) || SPECIALTY.exec(lines.slice(0, 5).join(' '))?.[1];
    out.push({ type: 'provider', name: doctor, ...(spec ? { detail: cap(spec.toLowerCase()) } : {}), ...(practiceName ? { org: practiceName } : {}), ...(phone ? { phone } : {}) });
  }
  if (practiceName) out.push({ type: 'provider', name: practiceName, detail: 'clinic', ...(phone ? { phone } : {}) });
  for (const m of text.matchAll(DR_NAMED)) if (m[1].includes(' ') && !out.some((x) => x.type === 'provider' && x.name.endsWith(m[1]))) out.push({ type: 'provider', name: `Dr. ${m[1]}` });

  let section: 'meds' | 'problems' | 'other' | null = null;
  const seenMed = new Set<string>();
  // The problem the lines are about, in an assessment or plan ("Hypertension. ... Start losartan"): a medicine started
  // or kept on the line that names it is for it; on a later line, only when it is known to treat it.
  let problem: string | undefined;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const h = HEAD.exec(line) ?? /^\s*(?:\d+\.\s*)?([A-Z][A-Z /&-]{3,40}):/.exec(line);
    if (h) {
      const w = h[1];
      section = MED_HEAD.test(w) && !/allerg/i.test(w) ? 'meds' : PROBLEM_HEAD.test(w) && !OTHER_HEAD.test(w.replace(/assessment/i, '')) ? 'problems' : OTHER_HEAD.test(w) ? 'other' : section;
      if (HEAD.test(line)) {
        problem = undefined;
        continue;
      }
    }
    const lead = section !== 'meds' ? problemOf(line) : undefined;
    if (lead) problem = lead;
    else if (/^\s*(?:\d+[.)])\s+/.test(raw)) problem = undefined; // a new numbered item about something else
    const item = /^\s*(?:[-•*]|\d+[.)])\s+/.test(raw) || section === 'meds' || section === 'problems';
    // Medicines, clause by clause ("Stop warfarin today. Start apixaban 5 mg twice daily.").
    for (const clause of line.split(/;\s+|(?<=\.)\s+(?=[A-Z])/)) {
      // "Added lisinopril (cough) to intolerances": an allergy or side effect, not a medicine started.
      if (INTOLERANCE.test(clause)) {
        for (const m of medsIn(clause.replace(INTOLERANCE, ' '), true)) out.push({ type: 'allergy', name: m.name, detail: /\(([^)]{2,40})\)/.exec(clause)?.[1], said: clause.slice(0, 200) });
        continue;
      }
      for (const m of medsIn(clause, section === 'meds' && item)) {
        const key = `${m.name}|${m.status}|${m.start}`;
        if (seenMed.has(key)) continue;
        seenMed.add(key);
        const said = conditionsIn(clause).filter((c) => !NEGATED.test(clause.slice(0, clause.toLowerCase().indexOf(c))))[0];
        // Never a reason for a medicine stopped under a problem ("cough ... stop lisinopril": it caused it).
        const under = m.status === 'active' && problem && (lead === problem || treatsPrior(m.name, problem)) ? problem : undefined;
        const why = said ?? under;
        const stoppedOn = m.status === 'stopped' ? dayOf(clause) ?? date : undefined;
        const why2 = m.status === 'stopped' ? stopReasonIn(text, m.name) : undefined;
        out.push({
          type: 'medication',
          name: m.name,
          detail: m.detail,
          how: m.how,
          status: m.status,
          // A start date only from a visit note (its author started it); a records summary's date is not a start.
          ...(m.status === 'stopped' ? { date: stoppedOn } : m.start && date && doctor ? { date } : {}),
          ...(m.start && doctor ? { by: doctor } : {}),
          ...(why ? { for: why } : {}),
          ...(why2 ? { why: why2 } : {}),
          said: clause.slice(0, 200),
        });
      }
    }
    // Conditions: a problem-list line as written, or a known name in a reason or assessment line.
    if (NEGATED.test(line) && !/\bno longer\b/i.test(line)) continue;
    // A test's or panel's name ("Lab Panel: DIABETES MONITORING", "Test: Diabetes screen") is not a condition.
    if (/^\s*(?:lab panel|panel|lab test|test|order|orderable|screening)\s*:/i.test(line)) continue;
    // A problem-list line ("Gout"), never a field ("Date Entered: 2024") or a list of what a report includes.
    if (section === 'problems' && item && !/\d{2,3}\/\d{2,3}/.test(line) && !/^[A-Za-z /()#.-]{2,40}:\s*\S/.test(line) && !/^\s*[*•]\s*VA\b/.test(raw)) {
      const whole = line.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').split(/[.:;(]| - /)[0].trim();
      // "Type 2 diabetes since 2019": the condition, and the year it began.
      const since = /\s+(?:since|dx|diagnosed)\s+(?:in\s+)?(\d{4})\b.*$/i.exec(whole);
      const name = since ? whole.slice(0, since.index).trim() : whole;
      // A sentence under a heading the reader does not know ("Readings you entered in the portal.") is not a problem.
      const sentence = /\.\s*$/.test(line) && name.split(/\s+/).length > 4;
      if (name.length >= 4 && name.length <= 70 && /[a-z]/i.test(name) && !isDrugWord(name.split(' ')[0]) && (conditionsIn(name).length || (/^[A-Z]/.test(name) && !sentence))) {
        out.push({ type: 'condition', name, ...(since ? { date: since[1] } : {}), said: line.slice(0, 200) });
        continue;
      }
    }
    if (ASSESS_LINE.test(line) || section === 'problems')
      for (const c0 of conditionsIn(line)) {
        // "20 weeks pregnant": the condition is the pregnancy; "type 2 diabetes since 2021": since then.
        const c = c0 === 'pregnant' ? 'pregnancy' : c0;
        if (out.some((x) => x.type === 'condition' && x.name.toLowerCase().includes(c))) continue;
        const since = new RegExp(`${c}\\s+(?:since|dx|diagnosed)\\s+(?:in\\s+)?(\\d{4})`, 'i').exec(line)?.[1];
        out.push({ type: 'condition', name: cap(c), ...(since ? { date: since } : {}), said: line.slice(0, 200) });
      }
  }
  // A medicine the note names, with no reason said, is for the one condition this note names that it treats
  // (treats-pairs.json: MED-RT, Hetionet). Two such conditions: no reason (losartan with both type 2 diabetes and
  // high blood pressure in the note could be for either). Never for a stopped medicine.
  const named = new Set<string>(out.filter((x) => x.type === 'condition').map((x) => x.name.toLowerCase()));
  for (const l of lines) if (/^\s*(reason for visit|chief complaint|reason)\s*:/i.test(l)) for (const c of conditionsIn(l)) named.add(c);
  // A lab named on the medicine's own line says what it is for ("LDL 162. Start Lipitor": cholesterol, though the
  // note also names high blood pressure, which a statin may treat too and was filed as its reason).
  const MARKER: [RegExp, string][] = [
    [/\b(ldl|cholesterol|triglycerides?|lipids?|hyperlipid\w*|dyslipid\w*|hypercholesterol\w*)\b/i, 'high cholesterol'],
    [/\b(a1c|hba1c|glucose|sugar)\b/i, 'type 2 diabetes'],
    [/\b(tsh|thyroid)\b/i, 'hypothyroidism'],
    [/\b(uric acid)\b/i, 'gout'],
  ];
  for (const x of out)
    if (x.type === 'medication' && x.status !== 'stopped' && !x.for) {
      // The whole line it was said on, and the line before ("LDL 162." / "Start Lipitor 40 mg").
      const at = x.said ? lines.findIndex((l) => l.includes(x.said!.slice(0, 40))) : -1;
      const line = at >= 0 ? `${lines[at - 1] ?? ''} ${lines[at]}` : (x.said ?? '');
      const marked = MARKER.filter(([re, c]) => re.test(line) && treatsPrior(x.name, c) > 0).map(([, c]) => c);
      if (marked.length === 1) {
        x.for = marked[0];
        continue;
      }
      const hits = [...named].filter((c) => treatsPrior(x.name, c) > 0);
      if (hits.length === 1 && !MARKER.some(([re, c]) => re.test(line) && c !== hits[0])) x.for = hits[0];
    }
  // "Insulin" next to "Insulin Glargine" in the same note is that medicine, said short.
  // One row per medicine: a stop anywhere in the note wins ("cough on lisinopril" … "stop lisinopril").
  const meds = new Map<string, Item>();
  const once = out.filter((x) => {
    if (x.type !== 'medication') return true;
    const k = x.name.toLowerCase();
    const had = meds.get(k);
    if (!had) return meds.set(k, x), true;
    if (x.status === 'stopped') Object.assign(had, { status: 'stopped', ...(x.date ? { date: x.date } : {}), ...(x.why ? { why: x.why } : {}) });
    for (const f of ['detail', 'how', 'for', 'by'] as const) if (!had[f] && x[f]) had[f] = x[f];
    if (had.status === 'stopped' && !had.why) {
      const w = stopReasonIn(text, had.name);
      if (w) had.why = w;
    }
    return false;
  });
  return once.filter((x) => x.type !== 'medication' || x.name.includes(' ') || !once.some((y) => y.type === 'medication' && y.name.startsWith(`${x.name} `)));
}
