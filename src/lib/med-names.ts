/**
 * Is this a medicine name we know, and if not, which one did they mean? Works offline from the price lists already
 * in the app (Cost Plus Drugs, NADAC) and the brand list, so nothing is sent. "Metfo" was saved as a medicine and
 * then priced, planned for and talked about; now the person is asked "Did you mean metformin?" first.
 *
 * It never refuses a name: the person can always keep what they typed (a new brand, a foreign one, a tea).
 * Pure: scripts/med-names-selftest.ts.
 */
import { SUPPLEMENTS } from '@/data/approved-links';
import { costPlusTable, nadacTable } from '@/lib/drug-data';
import { BRANDS, editDistance } from '@/lib/kb/vocab';
import { parseMed } from '@/lib/rx';

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 -]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const toks = (s: string) => plain(s).split(/[ -]+/).filter(Boolean);

/** First words of store products that are not names ("COUGH-COLD", "NIGHT TIME"), and salts. */
const NOT_NAMES = new Set(
  'acetic acid advanced alcohol alert all allergy antacid antifungal antiseptic arthritis artificial athlete baby back blue body buffered burn cal chest child children childrens chocolated clear cold complete conjugated cooling corn cough daily day daytime dental denture diaper double dry dual ear early effective extra eye eyes fast fiber first flu foot gas gentle glycerin head headache heartburn high hour hr hydrogen ice infant infants itch lactated lactic laxative lice liquid low lubricant lubricating maximum medicated menstrual migraine mild milk mineral motion mucosa mucus multi muscle my nasal natural nausea new night nighttime nose option oral original pain peroxide phase plus pre prenatal pressure pro pure regular relief severe silver sinus skin sleep smooth sodium soft soothing sore stomach stool strength super throat time topical total travel triple ultra urinary vaginal wart water whole women womens wound with zinc potassium calcium magnesium iron tears drops cream gel lotion powder solution spray tablet capsule'.split(' '),
);

/** Store and package shorthand in the NADAC list ("FT", "GNP", "chld"): too short to be a name someone types. */
const okWord = (w: string) => w.length >= 4 && !/^\d/.test(w) && !NOT_NAMES.has(w);

type Lists = { strict: Set<string>; wide: Set<string>; pool: string[] };
let lists: Lists | null = null;
function build(): Lists {
  if (lists) return lists;
  // Strict: names safe to spot inside a sentence. Wide: also every product's first word in the pharmacy list.
  const strict = new Set<string>();
  const rank = new Map<string, number>();
  const add = (w: string, n: number) => {
    if (!okWord(w)) return;
    strict.add(w);
    rank.set(w, (rank.get(w) ?? 0) + n);
  };
  for (const [b, g] of Object.entries(BRANDS)) {
    toks(b).forEach((w) => add(w, 20));
    toks(g).forEach((w) => add(w, 20));
  }
  // "Amlodipine Besylate / Benazepril" → amlodipine, benazepril (the salt and form words are left out).
  for (const r of costPlusTable().rows) for (const part of r[0].replace(/\(.*?\)/g, ' ').split('/')) add(toks(part)[0] ?? '', 1);
  const wide = new Set(strict);
  for (const r of nadacTable().rows) {
    const w = toks(r[0])[0];
    if (w && okWord(w)) {
      wide.add(w);
      if (strict.has(w)) rank.set(w, (rank.get(w) ?? 0) + 1);
    }
  }
  for (const s of SUPPLEMENTS) for (const w of s.words) toks(w).forEach((x) => x.length >= 3 && wide.add(x));
  for (const w of ['zinc', 'iron', 'magnesium', 'calcium', 'potassium', 'fiber', 'melatonin', 'vitamin', 'vitamina', 'multivitamin', 'probiotic', 'insulin', 'insulina', 'aspirina', 'prenatal']) wide.add(w);
  const pool = [...strict].filter((w) => w.length >= 5).sort((a, b) => (rank.get(b) ?? 0) - (rank.get(a) ?? 0));
  return (lists = { strict, wide, pool });
}

/** Names from other countries whose spelling is too far from the US name for a close-spelling match. */
const ELSEWHERE: Record<string, string> = {
  paracetamol: 'acetaminophen', acetaminofen: 'acetaminophen', salbutamol: 'albuterol', levotiroxina: 'levothyroxine', eutirox: 'levothyroxine',
  hidroclorotiazida: 'hydrochlorothiazide', glibenclamida: 'glyburide', glibenclamide: 'glyburide', adrenalina: 'epinephrine', adrenaline: 'epinephrine',
  hidrocortisona: 'hydrocortisone', ciprofloxacino: 'ciprofloxacin', amoxicilina: 'amoxicillin', amoksisilin: 'amoxicillin', wozouvastatin: 'rosuvastatin', warfarina: 'warfarin',
};

/** Spanish endings of a known name: "metformina" → metformin, "omeprazol" → omeprazole, "enalaprilo" → enalapril. */
function english(w: string, set: Set<string>): string | null {
  if (w.length < 6) return null;
  const tries = [w.replace(/[ao]$/, ''), `${w}e`, w.replace(/[ao]$/, 'e')];
  return tries.find((x) => x !== w && set.has(x)) ?? null;
}

/** Do we know this medicine or supplement ("metformin 500 mg", "Lipitor", "vitamin D", "metformina")? */
export function knownMedicine(typed: string): boolean {
  const { wide } = build();
  const ws = toks(parseMed(typed).name || typed);
  return ws.some((w) => wide.has(w) || !!english(w, wide));
}

/** Up to `max` names they may have meant: ones that start the same way first ("metfo" → metformin), then close spellings. */
export function suggestMedicines(typed: string, max = 3): string[] {
  if (knownMedicine(typed)) return [];
  const { pool } = build();
  const out: string[] = [];
  for (const w of toks(parseMed(typed).name || typed)) {
    if (w.length < 4 || NOT_NAMES.has(w)) continue;
    if (ELSEWHERE[w] && !out.includes(ELSEWHERE[w])) {
      out.push(ELSEWHERE[w]);
      continue;
    }
    const starts = pool.filter((p) => p.startsWith(w));
    if (starts.length) {
      starts.forEach((p) => out.includes(p) || out.push(p));
      continue;
    }
    const cap = w.length >= 9 ? 3 : w.length >= 6 ? 2 : 1;
    const near = pool
      .map((p) => {
        const whole = editDistance(w, p, cap);
        // Half typed and one letter off ("lisni" → lisinopril).
        const start = p.length > w.length + 1 && w.length >= 5 && editDistance(w, p.slice(0, w.length), 1) <= 1 ? 1.5 : 99;
        return { p, d: Math.min(whole <= cap ? whole : 99, start) };
      })
      .filter((x) => x.d <= Math.max(cap, 1.5) && (x.p[0] === w[0] || x.d <= 1 || w.length >= 9))
      .sort((a, b) => a.d - b.d)
      .map((x) => x.p);
    for (const p of near) if (!out.includes(p)) out.push(p);
  }
  return out.slice(0, max);
}

/** The entries in a typed list that we don't know, each with what they may have meant (none = just check the spelling). */
export function unknownMedicines(entries: readonly string[]): { typed: string; maybe: string[] }[] {
  return entries.filter((x) => plain(x).length > 1 && !knownMedicine(x)).map((typed) => ({ typed, maybe: suggestMedicines(typed) }));
}

/** Put the right name in place of the misspelled one, keeping the dose they typed ("metfo 500 mg" → "metformin 500 mg"). */
export function fixName(typed: string, name: string): string {
  const wrong = toks(parseMed(typed).name || typed).find((w) => !build().wide.has(w)) ?? '';
  const words = typed.trim().split(/\s+/);
  const at = words.findIndex((w) => toks(w).includes(wrong));
  if (at < 0) return name;
  words[at] = name;
  return words.join(' ');
}

export type NamedMed = { medicine: string; strength?: string };
/** Medicines named inside a question ("is atorvastatin 20 mg a lot?"), in order, at most `max`. */
export function medicinesIn(question: string, max = 2): NamedMed[] {
  const { strict } = build();
  const out: NamedMed[] = [];
  const s = plain(question.replace(/(\d)[.,](\d)/g, '$1point$2'));
  const re = /[a-z][a-z-]{3,}/g;
  for (let m = re.exec(s); m && out.length < max; m = re.exec(s)) {
    const w = m[0];
    const hit = strict.has(w) ? w : english(w, strict);
    if (!hit || EVERYDAY.has(w) || out.some((x) => x.medicine === hit)) continue;
    const dose = /^ (\d+(?:point\d+)?) ?(mg|mcg|g|ml|units?)\b/.exec(s.slice(m.index + w.length));
    out.push({ medicine: hit, ...(dose ? { strength: `${dose[1].replace('point', '.')} ${dose[2]}` } : {}) });
  }
  return out;
}
/** Names in the lists that are also plain words in a question about something else. */
const EVERYDAY = new Set(['free', 'insulin', 'glucose', 'vitamin', 'testosterone', 'estrogen', 'thyroid', 'folic', 'niacin', 'omega', 'urea', 'lipid', 'human', 'long', 'chloride', 'sulfate', 'acetate', 'phosphate', 'bicarbonate', 'citrate', 'ester', 'esters', 'ethyl', 'carbonate', 'oxide', 'extended', 'release', 'delayed', 'injection', 'generic', 'brand']);
