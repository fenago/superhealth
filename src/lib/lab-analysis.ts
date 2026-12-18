/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * The AI's plain-words read of a whole saved lab report (Labs promise).
 *
 * - Runs once, right after a report is saved, on the chosen engine (Gemma on the phone by default;
 *   never a Super Health server). The answer is saved on the report (lab_reports.analysis) so it is
 *   never re-run for the same report.
 * - "Deeper analysis with Gemini" or "…with Claude" is optional and one-time: the person's own Google
 *   or Anthropic key, only after their yes in that provider's cloud consent switches (agreed + health,
 *   ai.ts cloudOnceAllowed). The model is the best-quality pick from that key's own model list
 *   (model-pick.ts), never a hard-coded id. Sensitive tests are never sent. Saved next to the first read.
 * - The person's profile goes with every call (runAI adds it; nothing here turns it off).
 * - Wording: "usual range" only. No diagnoses, no treatment orders, no medicine changes. Code adds the
 *   numbers, ranges and trends as visuals (lab-ui.tsx); the AI only explains them.
 */
import { qualStatus } from '@/data/lab-catalog';
import { aiLanguageName } from '@/lib/languages';
import { safetyPostCheck } from '@/lib/ai-format';
import { dbAvailable } from '@/lib/db';
import type { CloudProvider } from '@/lib/consent';
import type { Lang } from '@/lib/i18n';
import { loadLabSeries, positionWord, usualRange, type LabPoint, type LabSeries } from '@/lib/lab-store';
import { isUrgentResult, urgentTag } from '@/lib/lab-urgent';
import { isSensitiveName } from '@/lib/sensitive';
import { hideSensitiveFor } from '@/lib/sensitive-cloud';
import { labReports, labResults, type LabReportRow } from '@/lib/repo';

export type AnalysisPart = { text: string; engine: string; at: number };
export type ReportAnalysis = { basic?: AnalysisPart; deep?: AnalysisPart };

export const readAnalysis = (rep: Pick<LabReportRow, 'analysis'> | null | undefined): ReportAnalysis => {
  try {
    return rep?.analysis ? (JSON.parse(rep.analysis) as ReportAnalysis) : {};
  } catch {
    return {};
  }
};

const LANG_NAME = (lang: string) => aiLanguageName(lang);

export const ANALYSIS_SYSTEM = `You explain a person's own lab report in plain words, at a 6th-grade reading level, warm and short.
Rules:
- Say "in the usual range", "above the usual range" or "below the usual range". Never say "normal", "abnormal", "disease" or name a diagnosis.
- Never tell the person to start, stop or change a medicine, diet or treatment. Never give doses.
- Use only the numbers given. Never invent a value, a range or a date.
- If a line says URGENT, say first, in one short sentence: call your doctor today about this result, and call 911 if you feel very sick, faint, confused, or have chest pain or trouble breathing.
- Otherwise, if a value is far outside its range, say it is worth asking a doctor about soon. Never call it an emergency.`;

/** A result date within the last 30 days (or no date): old critical values don't say "call today". */
export function recentEnough(date: string | null | undefined, now = Date.now()): boolean {
  if (!date) return true;
  const ms = Date.parse(date.length === 10 ? `${date}T12:00:00` : date);
  return !Number.isFinite(ms) || now - ms <= 30 * 86_400_000;
}

/** True when this result needs a call to the doctor today (lab-urgent.ts): a critical flag or value. */
export function isUrgentPoint(s: Pick<LabSeries, 'key' | 'test'>, p: LabPoint): boolean {
  const r = usualRange(s.key, p);
  const pos = r && p.value != null ? positionWord(p.value, r) : null;
  return isUrgentResult({ catalogId: s.test?.id, value: p.value, unit: p.unit, flag: p.flag, position: pos });
}

/** One test as the AI sees it: newest value, printed range, flag, where it sits, the earlier values, and URGENT. */
export function line(s: LabSeries, p: LabPoint): string {
  const v = `${p.text}${p.unit ? ` ${p.unit}` : ''}`;
  const r = usualRange(s.key, p);
  const pos = r && p.value != null ? positionWord(p.value, r) : null;
  const q = qualStatus(s.test, p.text);
  const where =
    pos === 'in'
      ? 'in the usual range'
      : pos === 'above'
        ? 'ABOVE the usual range'
        : pos === 'below'
          ? 'BELOW the usual range'
          : q === 'expected'
            ? 'the expected result'
            : q === 'unexpected'
              ? `NOT the expected result (${s.test?.range.text})`
              : '';
  const earlier = s.points
    .filter((x) => x.date && p.date && x.date < p.date)
    .slice(-3)
    .map((x) => `${x.text}${x.unit ? ` ${x.unit}` : ''} on ${x.date}`);
  return [
    `- ${s.name || s.key}: ${v}`,
    p.refText ? `usual range on report ${p.refText}` : '',
    p.flag ? `flagged ${p.flag}` : '',
    where,
    earlier.length ? `earlier: ${earlier.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('; ')
    .concat(urgentTag({ catalogId: s.test?.id, value: p.value, unit: p.unit, flag: p.flag, position: pos }));
}

/**
 * The report's results as short lines (this report's date only), plus how many sit outside their range.
 * `cloud`: leave out sensitive tests (HIV, STD, pregnancy, drug screen). The caller passes hideSensitiveFor(toCloud)
 * (sensitive-cloud.ts): true for a cloud AI unless the person let their own cloud AI see sensitive results.
 */
export async function reportLines(personId: string, reportId: string, cloud = false): Promise<{ lines: string[]; outside: number; date: string | null }> {
  const rep = await labReports.get(reportId);
  const all = await loadLabSeries(personId);
  const rows = (await labResults.list(personId)).filter((r) => r.report_id === reportId && r.observed_on === rep?.collected_on);
  const ids = new Set(rows.map((r) => r.id));
  const lines: string[] = [];
  let outside = 0;
  for (const s of all) {
    const p = s.points.find((x) => ids.has(x.id));
    if (!p || (cloud && (s.test?.sensitive || s.sensitive || isSensitiveName(s.name || s.key)))) continue;
    lines.push(line(s, p));
    const r = usualRange(s.key, p);
    if (p.flag || (r && p.value != null && positionWord(p.value, r) !== 'in')) outside++;
  }
  return { lines, outside, date: rep?.collected_on ?? null };
}

export function analysisPrompt(lines: string[], date: string | null, lang: Lang): string {
  return `Here is my lab report from ${date ?? 'an unknown date'}. Explain it for me in ${LANG_NAME(lang)}.
Write in this order, with these short headings:
1. One or two sentences: the big picture.
2. "Outside the usual range": one short bullet per test above or below its range (what the test is in a few words, its value, the range, and whether it went up or down since last time).
3. "Changes since last time": bullets only for tests that moved a lot, either way.
4. "In the usual range": one sentence naming the rest together.
5. "Questions to ask your doctor": 3 to 5 short questions.
Keep it under 250 words.

My results:
${lines.join('\n')}`;
}

/** "Gemini" or "Claude", for the deeper-analysis labels, from the model id saved with the answer. */
export const deepProviderName = (engine: string) => (/^claude-/i.test(engine) ? 'Claude' : /gemini|gemma/i.test(engine) ? 'Gemini' : engine);

/**
 * Run (or return the saved) analysis of a report. `deep` uses the person's own key with that provider once.
 * Throws 'no-results', 'cloud-not-allowed', 'no-model' or the engine's error.
 */
export async function analyzeReport(
  personId: string,
  reportId: string,
  lang: Lang,
  opts: { deep?: CloudProvider; force?: boolean } = {},
): Promise<ReportAnalysis> {
  if (!dbAvailable) throw new Error('no-db');
  const rep = await labReports.get(reportId);
  if (!rep) throw new Error('no-report');
  const saved = readAnalysis(rep);
  const slot = opts.deep ? 'deep' : 'basic';
  if (saved[slot] && !opts.force) return saved;
  const { runAI, aiState, cloudOnceAllowed, usingCloud } = require('@/lib/ai') as typeof import('@/lib/ai');
  const { lines, date } = await reportLines(personId, reportId, hideSensitiveFor(!!opts.deep || usingCloud(aiState())));
  if (!lines.length) throw new Error('no-results');
  let model: string | undefined;
  if (opts.deep) {
    if (!cloudOnceAllowed(opts.deep)) throw new Error('cloud-not-allowed');
    const { bestModel } = require('@/lib/model-cache') as typeof import('@/lib/model-cache');
    model = (await bestModel(opts.deep)) ?? undefined;
    if (!model) throw new Error('no-model');
  }
  const out = await runAI([{ type: 'text', text: analysisPrompt(lines, date, lang) }], undefined, undefined, ANALYSIS_SYSTEM, {
    tools: false,
    // A cloud model gets the profile without private conditions and medicines (sensitive.ts), unless allowed (sensitive-cloud.ts).
    noSensitiveToCloud: true,
    ...(model && opts.deep ? { cloudOnce: { provider: opts.deep, model } } : {}),
  });
  const text = safetyPostCheck(out.trim()).text;
  if (!text) throw new Error('empty');
  const next: ReportAnalysis = { ...readAnalysis(await labReports.get(reportId)), [slot]: { text, engine: model ?? aiState().engine, at: Date.now() } };
  await labReports.update(reportId, { analysis: JSON.stringify(next) });
  return next;
}
