import { qualStatus, type LabTest } from '@/data/lab-catalog';
import { isSensitiveName } from '@/lib/sensitive';

/**
 * The build-29 lab result fields (docs/schema-edge-cases.md §10), worked out from what was printed.
 * Pure. Words only describe the printed flag or the catalog's expected word: never a diagnosis.
 */
export type ResultMeta = {
  result_type: 'numeric' | 'qualitative' | 'text' | 'titer' | 'ratio';
  interpretation: 'normal' | 'high' | 'low' | 'abnormal' | 'critical' | 'positive' | 'negative' | null;
  comparator: '<' | '<=' | '>' | '>=' | null;
  /** The number after a comparator ("<0.5" → 0.5), when the value had none. */
  comparedValue: number | null;
  ref_source: 'report' | 'catalog' | null;
  result_status: 'final' | 'preliminary' | 'corrected' | 'amended' | 'pending' | 'cancelled';
  sensitive: 0 | 1;
};

const PENDING = /^(pending|tnp|test not performed|see (below|note|comment)|to follow|in progress|result to follow|pendiente)\b/i;
const CANCELLED = /^(cancel+ed|not done|qns|quantity not sufficient)\b/i;

export function resultMeta(
  r: { value: number | null; value_text: string | null; flag: string | null; ref_text: string | null; unit?: string | null; name?: string | null },
  test: LabTest | null,
  reportStatus?: string | null,
): ResultMeta {
  const text = (r.value_text ?? '').trim();
  const cmp = /^(<=|>=|≤|≥|<|>)\s*(\d+(?:\.\d+)?)/.exec(text);
  const comparator = cmp ? ((({ '≤': '<=', '≥': '>=' }) as Record<string, string>)[cmp[1]] ?? cmp[1]) as ResultMeta['comparator'] : null;
  const pending = !r.value && PENDING.test(text);
  const cancelled = !r.value && CANCELLED.test(text);
  const titer = /^1\s*:\s*\d+/.test(text);
  const ratio = (r.unit ?? '').toLowerCase() === 'ratio' || test?.unit === 'ratio';
  const numeric = r.value != null || !!cmp;
  const result_type: ResultMeta['result_type'] = titer ? 'titer' : numeric ? (ratio ? 'ratio' : 'numeric') : test?.resultType === 'text' ? 'text' : text ? 'qualitative' : 'text';
  const f = (r.flag ?? '').toUpperCase();
  let interpretation: ResultMeta['interpretation'] = null;
  if (/^(HH|LL|C|CRIT|\*)/.test(f) || /panic|critical/i.test(r.flag ?? '')) interpretation = 'critical';
  else if (f.startsWith('H')) interpretation = 'high';
  else if (f.startsWith('L')) interpretation = 'low';
  else if (f.startsWith('A')) interpretation = 'abnormal';
  else if (!numeric && text && !pending) {
    const q = qualStatus(test, text);
    if (q === 'expected') interpretation = /negative|non.?reactive|not detected|absent|none/i.test(text) ? 'negative' : 'normal';
    else if (q === 'unexpected') interpretation = /positive|reactive|detected/i.test(text) ? 'positive' : 'abnormal';
    else if (/^(negative|non.?reactive|not detected)/i.test(text)) interpretation = 'negative';
    else if (/^(positive|reactive|detected)/i.test(text)) interpretation = 'positive';
  } else if (numeric && !f && r.ref_text) interpretation = 'normal';
  const rs = (reportStatus ?? '').toLowerCase();
  const result_status: ResultMeta['result_status'] = pending
    ? 'pending'
    : cancelled
      ? 'cancelled'
      : rs === 'preliminary' || rs === 'corrected' || rs === 'amended'
        ? rs
        : 'final';
  return {
    result_type,
    interpretation,
    comparator,
    comparedValue: cmp && r.value == null ? parseFloat(cmp[2]) : null,
    ref_source: r.ref_text ? 'report' : test && (test.range.low != null || test.range.high != null || test.range.expected?.length) ? 'catalog' : null,
    result_status,
    sensitive: test?.sensitive || isSensitiveName(r.name) || isSensitiveName(test?.name) ? 1 : 0,
  };
}
