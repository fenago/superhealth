/**
 * An answer from the saved records, in words, for when the AI is off or can't answer (chat.ts).
 * Lists only what is saved: no advice, no judgment. Pure: scripts/chat-selftest.ts.
 */
import type { MessageKey, Vars } from '@/i18n';
import { fmtDate } from '@/lib/format';
import type { RecordsAnswer } from '@/lib/graph';

type T = (key: MessageKey, vars?: Vars) => string;
const TITLE: Record<string, MessageKey> = {
  conditions: 'voice.cxT_conditions',
  medications: 'voice.cxT_medications',
  allergies: 'voice.cxT_allergies',
  vitals: 'voice.cxT_vitals',
  lab_results: 'voice.cxT_labs',
  visit_summaries: 'voice.cxT_visits',
  contact_events: 'voice.cxT_visits',
  care_orders: 'voice.cxT_orders',
  care_contacts: 'voice.cxT_team',
  procedures: 'voice.cxT_procedures',
  vaccines: 'voice.cxT_vaccines',
  coverages: 'voice.cxT_coverage',
};
/** The heading already says what it is. */
const bare = (s: string) => s.replace(/^(Allergy|Vaccine|Coverage|Order): /, '');
/** Markdown marks in a saved name are just characters. */
const plain = (s: string) => s.replace(/([*_`#|<>])/g, '\\$1');

/** Numbers typed into a form are saved under short keys; people read names. (Blood pressure: pressures() below.) */
const SHORT: Record<string, string> = { a1c: 'Hemoglobin A1c', glu: 'Glucose', ldl: 'LDL cholesterol', hdl: 'HDL cholesterol', tg: 'Triglycerides', apob: 'ApoB', lpa: 'Lp(a)', cac: 'Coronary calcium score', crp: 'C-reactive protein', tt: 'Testosterone', psa: 'PSA', vitd: 'Vitamin D', egfr: 'eGFR' };
const named = (s: string) => s.replace(/^([a-z0-9]+)(?=[:,])/, (k) => SHORT[k] ?? k);
/** "sbp: 128, 2026-12-16" and "dbp: 80, 2026-12-16" are one reading: "Blood pressure: 128/80 mmHg, 2026-12-16". */
function pressures(items: RecordsAnswer['groups'][number]['items']): typeof items {
  const part = (l: string) => /^(sbp|dbp):\s*(\d+)[^,]*(, .+)?$/i.exec(l);
  const out: typeof items = [];
  for (const i of items) {
    const p = part(i.label);
    if (!p) out.push(i);
    else if (/sbp/i.test(p[1])) {
      const low = items.map((x) => part(x.label)).find((x) => x && /dbp/i.test(x[1]) && x[3] === p[3]);
      out.push({ ...i, label: `Blood pressure: ${p[2]}${low ? `/${low[2]}` : ''} mmHg${p[3] ?? ''}` });
    } else if (!items.some((x) => /^sbp:/i.test(x.label))) out.push({ ...i, label: `Blood pressure, lower number: ${p[2]} mmHg${p[3] ?? ''}` });
  }
  return out;
}
/** 2026-12-16 is how the app saves a date, not how people read one. */
export const friendlyDates = (text: string, lang: string) => text.replace(/\b(?:19|20)\d\d-[01]\d-[0-3]\d\b(?!T)/g, (d) => fmtDate(`${d}T12:00:00`, lang));

const list = (g: RecordsAnswer['groups'][number], t: T) => `**${t(TITLE[g.table] ?? 'voice.cxT_other')}**\n${pressures(g.items).map((i) => `- ${plain(bare(named(i.label)))}${i.suggested ? ` (${t('voice.cxUnsure')})` : ''}`).join('\n')}`;

/** Under the AI's answer: the lists themselves, copied by the app, never by the AI. */
export function recordsUnder(raw: RecordsAnswer | null, tables: readonly string[], t: T): string {
  const a = withoutInternal(raw);
  const groups = a?.groups.filter((g) => tables.includes(g.table)) ?? [];
  if (!groups.length) return '';
  return [...groups.map((g) => list(g, t)), a?.hidden ? t('voice.cxPrivateItems', { count: a.hidden }) : ''].filter(Boolean).join('\n\n');
}

/**
 * Rows the app keeps for itself, not health facts: what they came for at setup (profile-graph-rows.ts NEED_FACT,
 * "Came for: lab tests") and the step goal. Never shown as an answer to a health question.
 */
export const isInternalRow = (label: string) => /^\s*(came for:|step goal:)/i.test(label);
const withoutInternal = (a: RecordsAnswer | null): RecordsAnswer | null =>
  a && { ...a, groups: a.groups.map((g) => ({ ...g, items: g.items.filter((i) => !isInternalRow(i.label)) })).filter((g) => g.items.length) };

export function recordsSay(raw: RecordsAnswer | null, why: string, t: T): string {
  const a = withoutInternal(raw);
  if (a?.other) return `${why}\n\n${t('voice.cxOther', { who: a.other })}`;
  if (!a?.groups.length) return `${why}\n\n${a?.hidden ? t('voice.cxPrivateItems', { count: a.hidden }) : t(a?.whole ? 'voice.cxEmptyRecord' : 'voice.cxNotFound')}`;
  const out = [why, t(a.whole ? 'voice.cxYourRecord' : 'voice.cxFromRecords')];
  for (const g of a.groups) out.push(list(g, t));
  if (a.hidden) out.push(t('voice.cxPrivateItems', { count: a.hidden }));
  out.push(t('voice.cxRecordsEnd'));
  return out.filter(Boolean).join('\n\n');
}
