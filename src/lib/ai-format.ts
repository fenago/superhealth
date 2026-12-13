/**
 * Post-checks on every AI answer, run by code after the model is done (docs/ai-v2.md):
 *
 * 1. enrichAnswer(): "show, don't just tell" even when the model forgets.
 *    - A plain list of prices (2 to 6 lines with "$") becomes a ```compare block. Places to get care
 *      (video visit, urgent care, ER…) use the app's own price table (care-costs.ts), never the
 *      model's numbers; other prices are tagged "estimate".
 *    - A plain list of 3 to 6 amounts with the same everyday unit (minutes, days, steps…) becomes a
 *      ```chart block. Never for lab results, blood pressure, doses or anything that looks like a
 *      person's own health number (clinical rule: their number only ever goes in a range block).
 *    - A numbered list of 3 to 6 short steps becomes a ```flow block, when the answer has no visual yet.
 *    - At most 2 visuals per answer. No visuals at all in an emergency answer (911/988 first).
 * 2. safetyPostCheck(): adds a fixed reminder when the answer talks about changing a medicine
 *    or uses diagnosis wording ("you have diabetes"). B-082.
 *
 * Pure: no React Native or app-state imports, so `bun src/lib/__tests__/ai-format.test.ts` can run it.
 */
import { CARE_COSTS, type CareId } from '@/lib/care-costs';

export const VIZ_LANGS = ['chart', 'flow', 'compare', 'prices', 'range', 'timeline'] as const;
const VIZ_FENCE = new RegExp('```\\s*(' + VIZ_LANGS.join('|') + ')\\b[\\s\\S]*?(```|$)', 'gi');
export const MAX_VISUALS = 2;

export type EnrichOptions = {
  /** The person's message had emergency or crisis words (red-flags.ts): no visuals at all. */
  emergency?: boolean;
  /** Names for places to get care in the person's language; English is used when missing. */
  careLabel?: (id: CareId) => string;
  /** Title for an app-filled care price block. */
  careTitle?: string;
};

const CARE_WORDS: [CareId, RegExp][] = [
  ['tele', /\b(video visit|telehealth|telemedicine|virtual visit|online doctor|visita (por|en) video|telemedicina|vizit (an|sou) videyo)\b/i],
  ['urgent', /\b(urgent care|atenci[oó]n urgente|urgencias? menores?|swen ijan)\b/i],
  ['er', /\b(er|emergency room|emergency department|sala de emergencias?|emergencias|ijans|sal ijans)\b/i],
  ['chc', /\b(community (health )?(center|clinic)|health center|sliding[- ]fee|centro de salud|klinik kominote|sant sante)\b/i],
  ['retail', /\b(pharmacy clinic|retail clinic|minuteclinic|cl[ií]nica de (la )?farmacia|klinik famasi)\b/i],
];
const ENGLISH_CARE: Record<CareId, string> = {
  pharm: 'Pharmacist',
  chc: 'Health center',
  tele: 'Video visit',
  retail: 'Pharmacy clinic',
  urgent: 'Urgent care',
  er: 'ER',
};

const MONEY = /\$\s?(\d[\d,]*(?:\.\d+)?)(?:\s*(?:-|–|—|to|a|and|y|ak)\s*\$?\s?(\d[\d,]*(?:\.\d+)?))?/i;
const LIST_LINE = /^(\s*)([-*•+]|\d+[.)])\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+/;
/** Units it is safe to chart. Lab, blood pressure and dose units are deliberately missing. */
const SAFE_UNITS = /^(min|mins|minutes?|hours?|hrs?|days?|weeks?|months?|years?|steps|miles?|km|cups?|glasses|servings?|times|visits?|calories|kcal|minutos?|horas?|d[ií]as|semanas?|meses|pasos|vasos?|minit|è|jou|semèn|mwa|pa)$/i;
const HEALTH_NUMBER =
  /\b(a1c|hba1c|glucose|sugar|az[uú]car|cholesterol|colesterol|ldl|hdl|triglycerides?|egfr|creatinine|tsh|psa|vitamin|vitamina|pressure|presi[oó]n|tansyon|bp|heart rate|pulse|pulso|weight|peso|bmi|dose|dosis|mg|mcg|ml|units?|iu|tablets?|pills?|pastillas?|grenn)\b/i;

const plain = (s: string) =>
  s
    .replace(/\*\*|__|`/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
const num = (s: string) => Number(s.replace(/,/g, ''));
const countVisuals = (text: string) => (text.match(VIZ_FENCE) ?? []).length;

/** Split one list line into a short label and the rest. "**Walmart:** $4 for 30" → ["Walmart", "$4 for 30"]. */
function labelAndRest(body: string): [string, string] {
  const b = plain(body);
  const m = b.match(/^(.{1,40}?)\s*(?::|\s[–—-]\s)\s*(.*)$/);
  if (m) return [m[1].trim(), m[2]];
  const money = b.search(/\$/);
  if (money > 0) return [b.slice(0, money).replace(/\b(about|around|costs?|is|are|:)\s*$/i, '').trim(), b.slice(money)];
  return [b, ''];
}

type Run = { start: number; end: number; lines: string[] }; // [start, end) line indexes

/** Consecutive list lines (blank lines end a run). Lines inside code fences are skipped. */
function listRuns(lines: string[]): Run[] {
  const runs: Run[] = [];
  let fence = false;
  let cur: Run | null = null;
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) fence = !fence;
    const isList = !fence && LIST_LINE.test(line) && !/^\s*```/.test(line);
    if (isList) {
      if (!cur) cur = { start: i, end: i + 1, lines: [] };
      cur.lines.push(line);
      cur.end = i + 1;
    } else if (cur) {
      runs.push(cur);
      cur = null;
    }
  });
  if (cur) runs.push(cur);
  return runs;
}

/** A heading or "…:" line just before a list, used as the block's title. */
function titleBefore(lines: string[], start: number): string | undefined {
  for (let i = start - 1; i >= 0 && i >= start - 2; i--) {
    const l = lines[i].trim();
    if (!l) continue;
    const h = l.match(/^#{1,6}\s+(.*)$/);
    const t = plain(h ? h[1] : l.endsWith(':') ? l.slice(0, -1) : '');
    return t && t.length <= 70 ? t : undefined;
  }
  return undefined;
}

type Item = { label: string; low: number; high?: number };

function priceItems(run: Run): (Item & { line: number; care?: CareId })[] {
  const out: (Item & { line: number; care?: CareId })[] = [];
  run.lines.forEach((line, k) => {
    const body = line.match(LIST_LINE)?.[3] ?? '';
    const [label, rest] = labelAndRest(body);
    const m = (rest || body).match(MONEY);
    if (!m || !label || label.length > 40 || /\$/.test(label)) return;
    const low = num(m[1]);
    const high = m[2] ? num(m[2]) : undefined;
    if (!Number.isFinite(low) || (high !== undefined && (!Number.isFinite(high) || high < low))) return;
    const care = CARE_WORDS.find(([, re]) => re.test(label))?.[0];
    out.push({ label, low, high, line: run.start + k, care });
  });
  return out;
}

function chartItems(run: Run): { items: { label: string; value: number }[]; unit: string } | null {
  let unit: string | null = null;
  const items: { label: string; value: number }[] = [];
  for (const line of run.lines) {
    const body = line.match(LIST_LINE)?.[3] ?? '';
    const [label, rest] = labelAndRest(body);
    const m = rest.match(/^(?:about |around |unos |anviwon )?(\d[\d,]*(?:\.\d+)?)\s*([A-Za-zÀ-ÿ]+)?\b/i);
    if (!m || !label || label.length > 40 || HEALTH_NUMBER.test(body) || /\$|%/.test(body)) return null;
    const u = (m[2] ?? '').toLowerCase();
    if (!u || !SAFE_UNITS.test(u)) return null;
    if (unit !== null && u !== unit) return null;
    unit = u;
    items.push({ label, value: num(m[1]) });
  }
  return items.length >= 3 && items.length <= 6 && unit ? { items, unit } : null;
}

const fence = (lang: string, body: string) => ['```' + lang, body, '```'];

/** Add visuals the model left out. Returns the answer unchanged when nothing fits. */
export function enrichAnswer(text: string, opts: EnrichOptions = {}): string {
  if (!text.trim()) return text;
  if (opts.emergency) return text.replace(VIZ_FENCE, '').replace(/\n{3,}/g, '\n\n').trim();
  let visuals = countVisuals(text);
  if (visuals >= MAX_VISUALS) return text;
  const lines = text.replace(/\r/g, '').split('\n');
  // Work from the bottom so earlier line numbers stay valid while lines are replaced.
  const edits: { start: number; end: number; keep: string[]; block: string[] }[] = [];
  const runs = listRuns(lines);

  for (const run of runs) {
    if (visuals >= MAX_VISUALS) break;
    const prices = priceItems(run);
    if (prices.length >= 2 && prices.length <= 6 && prices.length >= Math.ceil(run.lines.length * 0.6)) {
      const title = titleBefore(lines, run.start);
      const allCare = prices.every((p) => p.care);
      const items = prices.map((p) => {
        if (allCare) {
          const c = CARE_COSTS[p.care!];
          return { label: opts.careLabel?.(p.care!) ?? ENGLISH_CARE[p.care!], low: c.low, high: c.high === c.low ? undefined : c.high };
        }
        return { label: p.label, low: p.low, high: p.high, estimate: true };
      });
      items.sort((a, b) => a.low - b.low);
      const body = JSON.stringify({ title: allCare ? (opts.careTitle ?? title) : title, unit: '$', items });
      const used = new Set(prices.map((p) => p.line));
      const keep = run.lines.filter((_, k) => !used.has(run.start + k));
      edits.push({ start: run.start, end: run.end, keep, block: fence('compare', body) });
      visuals++;
      continue;
    }
    const chart = chartItems(run);
    if (chart) {
      const body = JSON.stringify({ title: titleBefore(lines, run.start), unit: chart.unit, bars: chart.items });
      edits.push({ start: run.start, end: run.end, keep: [], block: fence('chart', body) });
      visuals++;
    }
  }

  // Numbered steps → a step diagram, only when the answer still has no visual at all.
  if (visuals === 0) {
    const steps = runs.find(
      (r) =>
        r.lines.length >= 3 &&
        r.lines.length <= 6 &&
        r.lines.every((l) => NUMBERED.test(l) && !/\$/.test(l) && plain(l).length <= 110 && !/^\s{2,}/.test(l)),
    );
    if (steps && !edits.some((e) => e.start === steps.start)) {
      const body = steps.lines.map((l) => (l.match(LIST_LINE)?.[3] ?? '').trim()).join('\n');
      edits.push({ start: steps.start, end: steps.end, keep: [], block: fence('flow', body) });
    }
  }

  if (!edits.length) return text;
  edits.sort((a, b) => b.start - a.start);
  for (const e of edits) lines.splice(e.start, e.end - e.start, ...e.block, ...(e.keep.length ? ['', ...e.keep] : []));
  return lines.join('\n');
}

// ---------------------------------------------------------------- safety post-check (B-082)
const MED_CHANGE =
  /\b(stop|stopping|quit|skip|skipping|double|doubling|increase|increasing|decrease|decreasing|lower|raise|cut|halve|deja(r)? de tomar|suspend(a|er)|aumente|disminuya|sispann|ogmante|diminye)\b[^.\n]{0,40}\b(taking|dose|doses|dosage|medicine|medication|meds|pills?|insulin|tablets?|medicina|medicamento|dosis|pastillas?|insulina|medikaman|grenn|dòz)\b/i;
const MED_SAFE = /\b(prescriber|pharmacist|farmac[eé]utic[oa]|famasyen)\b/i;
const DIAGNOSIS =
  /\b(you have|you've got|you are|you're|usted tiene|tienes|usted es|ou genyen|ou gen)\s+(a |an |una? )?(diabet\w*|prediabet\w*|pre-diabet\w*|hypertension|hipertensi[oó]n|tansyon wo|high blood pressure|kidney disease|heart disease|cancer|c[aá]ncer|depression|depresi[oó]n|anxiety|ansiedad|asthma|asma|copd|pneumonia|neumon[ií]a|strep|anemi\w*|hypothyroid\w*|hipotiroid\w*|a uti|an infection|una infecci[oó]n|enfeksyon)\b/i;
const DOCTOR_SAYS = /\bonly your doctor\b|\bsolo su m[eé]dico\b|\bse s[eè]lman dokt[eè] ou\b/i;

export type SafetyNotes = { meds: string; diagnosis: string };
export const ENGLISH_SAFETY_NOTES: SafetyNotes = {
  meds: 'Don’t start, stop or change a medicine without your prescriber or pharmacist.',
  diagnosis: 'Only your doctor can say what this means for you.',
};

/** Adds a fixed reminder line when the answer talks about changing a medicine or sounds like a diagnosis. */
export function safetyPostCheck(text: string, notes: SafetyNotes = ENGLISH_SAFETY_NOTES): { text: string; flags: ('meds' | 'diagnosis')[] } {
  const flags: ('meds' | 'diagnosis')[] = [];
  const outside = text.replace(VIZ_FENCE, ''); // numbers inside charts are not advice
  if (MED_CHANGE.test(outside) && !MED_SAFE.test(outside)) flags.push('meds');
  if (DIAGNOSIS.test(outside) && !DOCTOR_SAYS.test(outside)) flags.push('diagnosis');
  if (!flags.length) return { text, flags };
  const add = flags.map((f) => `> ${notes[f]}`).join('\n\n');
  return { text: `${text.trimEnd()}\n\n${add}`, flags };
}

/** An answer whose first line says to call 911 or 988 is an emergency answer: no visuals in it. */
export const looksLikeEmergency = (text: string) =>
  /^[^a-z0-9]*(call|llame|llama|rele)\b[^\n]{0,40}\b(911|988)\b/i.test(text.trim().split('\n')[0] ?? '');

/** Both checks, in the order the screen needs them. */
export function polishAnswer(text: string, opts: EnrichOptions & { notes?: SafetyNotes } = {}): string {
  const emergency = opts.emergency ?? looksLikeEmergency(text);
  return safetyPostCheck(enrichAnswer(text, { ...opts, emergency }), opts.notes).text;
}
