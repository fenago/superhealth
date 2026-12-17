/**
 * Readings that arrive every day or come from a check that keeps its own list, as vitals rows the graph can hold:
 *
 *  - watch, cuff, scale and meter readings (Apple Health, Health Connect), steps and other device vitals;
 *  - check lists kept in `entries`: hearing, vision, night sounds, mood, evening check-ins, the daily symptom list,
 *    healing photos and the dose log.
 *
 * Nothing is left out and the graph stays small: this month and last month keep every reading as its own record;
 * older months become one record per reading kind per month (the average, how many, lowest and highest), worked out
 * here from the rows, which all stay in the database. Pure (scripts/logged-readings-selftest.ts).
 */
import type { Row } from '@/lib/graph/points';
import { vitalNumbers } from '@/lib/vital-numbers';

/** Pitches the hearing check plays, in the order its lists keep them (tools/hearing.tsx). */
export const HEARING_HZ = [500, 1000, 2000, 4000, 6000];

const localDay = (t = Date.now()) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const monthOf = (day: string) => day.slice(0, 7);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
/** The first day kept reading by reading: the first of last month. */
export const detailFrom = (today: string = localDay()): string => {
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`;
};

type Reading = Row & { name: string; value_text: string; unit: string | null; measured_on: string };
const data = (r: Row): any => {
  try {
    return typeof r.data === 'string' ? JSON.parse(r.data) : (r.data ?? {});
  } catch {
    return {};
  }
};
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const SYMPTOM: Record<string, string> = { joint: 'joint pain', mood: 'low mood' };

/** One `entries` row → its readings (none for lists that are not health readings, or already saved as vitals). */
export function entryReadings(e: Row): Reading[] {
  const d = data(e);
  const day = String(e.day ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
  const out: Reading[] = [];
  const add = (part: string, name: string, value: string | number, unit: string | null, context: string | null, tool: string, sum = false) =>
    out.push({ id: `log-${e.id}-${part}`, person_id: e.person, name, value_text: String(value), unit, measured_on: day, measured_at: isNum(e.at) ? e.at : null, context, source_detail: tool, status: 'confirmed', _sum: sum } as unknown as Reading);
  switch (e.kind) {
    case 'hearing':
      for (const ear of ['right', 'left'] as const) {
        const xs = Array.isArray(d[ear]) ? (d[ear] as (number | null)[]) : [];
        if (!xs.length) continue;
        const each = xs.map((x, i) => `${HEARING_HZ[i] ?? '?'} Hz ${x == null ? 'not heard' : `${x} dB`}`).join(', ');
        add(ear, `Hearing check (${ear} ear)`, xs.filter((x) => x != null).length, `of ${xs.length} pitches heard`, `phone tones through headphones, quietest tone heard below full volume: ${each}`, 'hearing');
      }
      break;
    case 'vision':
      for (const eye of ['right', 'left'] as const) if (Array.isArray(d[eye])) add(eye, `Vision grid marks (${eye} eye)`, d[eye].length, 'squares', 'Amsler grid on the phone: squares marked wavy, missing or blurry', 'vision');
      if (isNum(d.smallest)) add('print', 'Smallest print read', d.smallest, 'pt', 'reading card on the phone at about 16 inches', 'vision');
      break;
    case 'night': {
      const hours = isNum(d.end) && isNum(d.start) ? `over ${round((d.end - d.start) / 3_600_000)} hours` : 'overnight';
      const how = `phone microphone ${hours}; only counts kept`;
      if (isNum(d.coughs)) add('cough', 'Coughs overnight', d.coughs, 'coughs', how, 'night');
      if (isNum(d.snoreSec)) add('snore', 'Snoring overnight', Math.round(d.snoreSec / 60), 'min', how, 'night');
      if (isNum(d.pauses)) add('pause', 'Possible breathing pauses overnight', d.pauses, 'pauses', how, 'night');
      break;
    }
    case 'mood':
    case 'checkin': {
      const how = [e.kind === 'mood' ? 'mood check-in' : 'evening check-in', d.summary && !/^nothing/i.test(d.summary) ? String(d.summary) : '', Array.isArray(d.words) && d.words.length ? `in their words: ${d.words.join(', ')}` : ''].filter(Boolean).join('; ');
      const scale = (k: 'mood' | 'energy' | 'pain', name: string) => isNum(d[k]) && d[k] > 0 && add(k, name, d[k], 'of 5', how, e.kind === 'mood' ? 'mood' : 'checkin');
      scale('mood', 'Mood');
      scale('energy', 'Energy');
      scale('pain', 'Pain');
      break;
    }
    case 'symptoms':
      for (const s of Array.isArray(d.symptoms) ? (d.symptoms as string[]) : []) add(s, `Days with ${SYMPTOM[s] ?? s}`, 1, 'day', 'daily symptom check-in', 'triggers', true);
      break;
    case 'journal':
      if (d.uri) add('photo', 'Healing photo', 1, 'photo', d.note ? String(d.note) : null, 'journal', true);
      break;
    case 'dose':
      if (d.med) add('dose', `Doses taken: ${String(d.med)}`, 1, 'dose', d.how === 'photo' ? 'photo of the pill' : null, 'doses', true);
      break;
  }
  return out;
}

/** Many readings of one kind in one period → one row: the average (or the total, for counted things), with its spread. */
function rollUp(rs: Reading[], id: string, when: string): Reading {
  const last = rs[rs.length - 1];
  const a = rs.map((r) => (isNum(r.value_num) ? r.value_num : vitalNumbers(r.value_text)[0])).filter(isNum);
  const base = { ...last, id, measured_at: null, device: null, source_ref: null, external_id: null, _note: null } as Reading;
  if (!a.length) return { ...base, context: `${rs.length} in ${when}`, _rolled: rs.length } as Reading;
  if (last._sum) {
    const n = a.reduce((x, y) => x + y, 0);
    const notes = [...new Set(rs.map((r) => r.context).filter(Boolean) as string[])].slice(0, 6);
    return { ...base, value_text: String(n), value_num: n, value2_num: null, unit: n === 1 ? last.unit : `${last.unit}s`, context: [`total for ${when}`, ...notes].join('; '), _rolled: rs.length } as Reading;
  }
  const b = rs.map((r) => (isNum(r.value2_num) ? r.value2_num : vitalNumbers(r.value_text)[1])).filter(isNum);
  const both = b.length === a.length && String(last.value_text).includes('/');
  const mean = (xs: number[], d: number) => round(xs.reduce((x, y) => x + y, 0) / xs.length, d);
  const d = both ? 0 : Math.max(...a.map(Math.abs)) >= 100 ? 0 : 1;
  const v = mean(a, d);
  const spread = both ? `top number ${Math.min(...a)} to ${Math.max(...a)}, bottom ${Math.min(...b)} to ${Math.max(...b)}` : `lowest ${Math.min(...a)}, highest ${Math.max(...a)}`;
  return { ...base, value_text: both ? `${v}/${mean(b, 0)}` : String(v), value_num: v, value2_num: both ? mean(b, 0) : null, context: rs.length === 1 ? `one reading in ${when}` : `average of ${rs.length} readings in ${when}; ${spread}`, _rolled: rs.length } as Reading;
}

/**
 * The rows the graph keeps for daily readings. `today` sets which months stay reading by reading. Rows with `_sum`
 * (doses, symptom days, photos) are always one total per month. `_one` tells points.ts to make each a point.
 */
export function loggedReadings(deviceVitals: Row[], entries: Row[], today: string = localDay()): Row[] {
  const from = detailFrom(today);
  const all: Reading[] = [];
  for (const r of deviceVitals) if (r.measured_on && r.value_text != null && r.name) all.push({ ...r, measured_on: String(r.measured_on).slice(0, 10) } as Reading);
  for (const e of entries) all.push(...entryReadings(e));
  const out: Reading[] = [];
  const months = new Map<string, Reading[]>();
  for (const r of all) {
    if (!r._sum && r.measured_on >= from) out.push(r);
    else {
      const k = `${r.name}|${r.unit ?? ''}|${monthOf(r.measured_on)}`;
      const at = months.get(k);
      if (at) at.push(r);
      else months.set(k, [r]);
    }
  }
  for (const [k, rs] of months) {
    // A month read out of pasted logs says so (search ranks the log's own passage for it).
    const copied = rs.every((r) => r.source_detail === 'pasted log');
    rs.sort((x, y) => (x.measured_on < y.measured_on ? -1 : x.measured_on > y.measured_on ? 1 : Number(x.measured_at ?? 0) - Number(y.measured_at ?? 0)));
    const ym = k.slice(-7);
    const slug = `${rs[0].name} ${rs[0].unit ?? ''}`.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
    const row = rollUp(rs, `${copied ? 'doclog-' : ''}month-${ym}-${slug}`, monthName(ym));
    out.push(copied ? ({ ...row, context: `${row.context}; from pasted logs` } as Reading) : row);
  }
  return out.map((r) => ({ ...r, _one: true }));
}

/**
 * Readings in a log the person pasted or photographed ("Home blood pressure log": one dated line per reading), as
 * vitals rows, so "has my home blood pressure improved?" walks readings, not one long note. Only a document that
 * says it is a blood pressure or sugar log; each line needs its own date. A reading already saved (same kind, day and
 * value) is not made twice.
 */
const LOG_KIND = /\b(blood pressure|bp|presi[oó]n|tansyon)\b[^\n]{0,30}\b(log|diary|record|readings?|registro|lectura)/i;
const SUGAR_LOG = /\b(blood sugar|glucose|sugar|az[uú]car|glucosa|sik)\b[^\n]{0,30}\b(log|diary|record|readings?|registro)/i;
const LINE_DAY = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b|^\s*(\d{4})-(\d{2})-(\d{2})\b/;
export function docReadings(docs: Row[], saved: Row[] = []): Row[] {
  const have = new Set(saved.map((r) => `${String(r.name).toLowerCase()}|${String(r.measured_on ?? '').slice(0, 10)}|${r.value_text}`));
  const out: Row[] = [];
  for (const d of docs) {
    const text = String(d.extracted_text ?? d.text ?? '');
    const head = `${d.title ?? ''}\n${text.slice(0, 200)}`;
    const bp = LOG_KIND.test(head);
    const sugar = !bp && SUGAR_LOG.test(head);
    if (!bp && !sugar) continue;
    const home = /\bhome\b/i.test(head) ? 'home' : null;
    text.split('\n').forEach((line, i) => {
      const m = LINE_DAY.exec(line);
      if (!m) return;
      const day = m[4] ? `${m[4]}-${m[5]}-${m[6]}` : `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
      if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day)) return;
      // A time column ("07:42", "9:15 PM") is not a reading.
      const rest = line.slice(m[0].length).replace(/\b\d{1,2}:\d{2}(:\d{2})?\s*([AP]M)?\b/gi, ' ');
      const when = /\b(AM|PM|morning|evening|night|bedtime|before|after|fasting)\b[A-Za-z ]{0,20}/i.exec(line.slice(m[0].length))?.[0].trim() ?? null;
      const context = [home && 'home reading', when, `from the pasted log "${d.title ?? 'log'}"`].filter(Boolean).join('; ');
      const add = (part: string, name: string, value_text: string, value_num: number, value2_num: number | null, unit: string) => {
        if (have.has(`${name.toLowerCase()}|${day}|${value_text}`)) return;
        out.push({ id: `doclog-${d.id}-${i}-${part}`, person_id: d.person_id, name, value_text, value_num, value2_num, unit, measured_on: day, context, source_detail: 'pasted log', external_source: 'document', document_id: d.id, status: 'confirmed' });
      };
      if (bp) {
        const p = /\b(\d{2,3})\s*\/\s*(\d{2,3})\b/.exec(rest);
        if (p && +p[1] >= 60 && +p[1] <= 260 && +p[2] >= 30 && +p[2] <= 160) add('bp', 'Blood pressure', `${p[1]}/${p[2]}`, +p[1], +p[2], 'mmHg');
        const hr = /\b(pulse|hr|heart rate|pulso)\D{0,3}(\d{2,3})\b/i.exec(rest);
        if (hr && +hr[2] >= 30 && +hr[2] <= 220) add('hr', 'Heart rate', hr[2], +hr[2], null, 'bpm');
      } else {
        const g = /(?:^|[\s,;])(\d{2,3})\s*(mg\/?dl)?(?=$|[\s,;])/i.exec(rest);
        if (g && +g[1] >= 30 && +g[1] <= 600) add('glucose', 'Blood glucose', g[1], +g[1], null, 'mg/dL');
      }
    });
  }
  return out;
}
