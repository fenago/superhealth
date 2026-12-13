import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { RangeGauge } from '@/components/charts';
import { openLink } from '@/components/rich-text';
import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { Field } from '@/components/tool-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { RANGES, addLabEntries, readPrinted, roundTo, urgentFor, type RangeKey } from '@/data/ranges';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { parseJSON, runAI, useAI } from '@/lib/ai';
import { noticeFromLabs, settledFromPhoto, type Proposed } from '@/lib/ai-learn';
import { success } from '@/lib/haptics';
import { activeId } from '@/lib/people';
import { EMPTY_FORM, loadForm, saveForm } from '@/lib/profile';
import { savePhoto } from '@/lib/repo/photos';

/**
 * The labs My list understands: form key, name, the unit My list stores, and the units we accept as-is.
 * Tests with a row in src/data/ranges.ts are converted in code (mmol/L → mg/dL and so on). The others
 * are kept only when the printed unit is one we know means the same thing; otherwise they're not saved.
 * The AI never converts: it returns the number and the unit exactly as printed.
 */
const LABS: { k: string; name: string; unit: string; same?: string[]; range?: RangeKey }[] = [
  { k: 'a1c', name: 'A1c', unit: '%', range: 'a1c' },
  { k: 'glu', name: 'Fasting glucose', unit: 'mg/dL', range: 'glu' },
  { k: 'ldl', name: 'LDL cholesterol', unit: 'mg/dL', range: 'ldl' },
  { k: 'hdl', name: 'HDL cholesterol', unit: 'mg/dL', range: 'hdl' },
  { k: 'tg', name: 'Triglycerides', unit: 'mg/dL', range: 'tg' },
  { k: 'apob', name: 'ApoB', unit: 'mg/dL' },
  { k: 'lpa', name: 'Lp(a)', unit: 'nmol/L or mg/dL', same: ['nmol/l', 'mg/dl'] },
  { k: 'sbp', name: 'Blood pressure, top number', unit: 'mmHg' },
  { k: 'dbp', name: 'Blood pressure, bottom number', unit: 'mmHg' },
  { k: 'cac', name: 'Coronary calcium (CAC) score', unit: '' },
  { k: 'crp', name: 'hs-CRP', unit: 'mg/L' },
  { k: 'tt', name: 'Total testosterone', unit: 'ng/dL' },
  { k: 'psa', name: 'PSA', unit: 'ng/mL' },
  { k: 'vitd', name: 'Vitamin D (25-OH)', unit: 'ng/mL', range: 'vitd' },
  { k: 'egfr', name: 'eGFR', unit: 'mL/min/1.73m²', same: ['ml/min/1.73m2', 'ml/min/1.73m²', 'ml/min'], range: 'egfr' },
];

const PROMPT = `Read this photo of a lab report. Find ONLY these tests:
${LABS.map((l) => `"${l.k}": ${l.name}`).join('\n')}
Reply with ONLY a JSON object. For each test give the number and the unit EXACTLY as printed next to it, for example
{"ldl": {"value": 3.4, "unit": "mmol/L"}, "a1c": {"value": 6.8, "unit": "%"}}.
Do NOT convert units. If no unit is printed, use "". Leave out any test that is not on the report. Never guess a number you cannot read.`;

type Row = { k: string; value: string; printed: string; unit: string };
type Problem = { k: string; printed: string; kind: 'unit' | 'implausible'; unit: string };

const norm = (u: string) => u.trim().toLowerCase().replace(/\s+/g, '');

/** Check one AI-read value: convert in code when we can, keep the original unit when it's the same unit, refuse otherwise. */
function check(l: (typeof LABS)[number], value: number, unit: string): { row: Row } | { problem: Problem } {
  const printed = `${value}${unit ? ` ${unit}` : ''}`;
  if (l.range) {
    const out = readPrinted(l.range, value, unit);
    if ('problem' in out) return { problem: { k: l.k, printed, kind: out.problem, unit } };
    return { row: { k: l.k, value: String(out.value), printed, unit: RANGES[l.range].unit } };
  }
  if (l.k === 'lpa') {
    const u = norm(unit);
    if (u.startsWith('nmol')) return { row: { k: l.k, value: String(value), printed, unit: 'nmol/L' } };
    if (u.startsWith('mg')) return { row: { k: l.k, value: String(value), printed, unit: 'mg/dL' } };
    return { problem: { k: l.k, printed, kind: 'unit', unit } };
  }
  const ok = !unit || norm(unit) === norm(l.unit) || (l.same ?? []).includes(norm(unit));
  if (!ok) return { problem: { k: l.k, printed, kind: 'unit', unit } };
  return { row: { k: l.k, value: String(value), printed, unit: l.unit } };
}

/** Lab report photo → numbers (with units checked in code) → editable → saved into My list. */
export default function LabPhoto() {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [raw, setRaw] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);
  /** What this read proposed to the "I noticed" inbox; removed if the person saves it here. */
  const noticed = useRef<Proposed>([]);

  const read = async (p: Photo) => {
    setPhoto(p);
    setRows(null);
    setProblems([]);
    setRaw('');
    setErr('');
    setSaved(false);
    try {
      const out = await runAI([{ type: 'image', path: p.uri, base64: p.base64 }, { type: 'text', text: PROMPT }], setRaw);
      const j = parseJSON<Record<string, unknown>>(out) ?? {};
      const good: Row[] = [];
      const badOnes: Problem[] = [];
      for (const l of LABS) {
        const e = j[l.k];
        // Accept {"value", "unit"} (asked for) or a bare number (older answers: unit unknown).
        const obj = e && typeof e === 'object' ? (e as Record<string, unknown>) : { value: e, unit: '' };
        const v = parseFloat(String(obj.value ?? '').replace(',', '.'));
        if (isNaN(v)) continue;
        const unit = typeof obj.unit === 'string' ? obj.unit.trim() : '';
        const res = check(l, v, unit);
        if ('row' in res) good.push(res.row);
        else badOnes.push(res.problem);
      }
      setProblems(badOnes);
      if (good.length || badOnes.length) {
        setRows(good);
        if (good.length) success();
        noticeFromLabs(activeId(), good)
          .then((r) => (noticed.current = r))
          .catch(() => {});
      } else setErr(t('labs.noneFound'));
    } catch (e: any) {
      setErr(e?.message ?? t('labs.somethingWrong'));
    }
  };

  const edit = (k: string, value: string) => {
    setSaved(false);
    setRows((rs) => rs?.map((r) => (r.k === k ? { ...r, value } : r)) ?? null);
  };

  const valid = (rows ?? []).filter((r) => Number.isFinite(parseFloat(r.value.replace(',', '.'))));

  const save = async () => {
    if (!valid.length) return;
    const id = activeId();
    await settledFromPhoto(noticed.current).catch(() => {});
    noticed.current = [];
    const f = (await loadForm(id)) ?? EMPTY_FORM;
    const labs = { ...f.labs };
    for (const r of valid) labs[r.k] = String(parseFloat(r.value.replace(',', '.')));
    const lpa = valid.find((r) => r.k === 'lpa');
    await saveForm({ ...f, labs, lpaU: lpa ? (lpa.unit === 'mg/dL' ? 'mg' : 'nmol') : f.lpaU }, id);
    await addLabEntries(
      id,
      valid.flatMap((r) => {
        const l = LABS.find((x) => x.k === r.k);
        return l?.range ? [{ key: l.range, value: roundTo(parseFloat(r.value.replace(',', '.')), RANGES[l.range].dp) }] : [];
      }),
    );
    // Keep the photo in You → Documents and photos (on this phone only).
    if (photo && !saved) await savePhoto(id, photo.uri, 'lab_report', { label: valid.map((r) => r.k.toUpperCase()).join(', ') });
    success();
    setSaved(true);
  };

  const nameOf = (k: string) => {
    const l = LABS.find((x) => x.k === k);
    return l?.range ? t(`labs.r_${l.range}` as MessageKey) : (l?.name ?? k);
  };
  const gauges = valid.flatMap((r) => {
    const l = LABS.find((x) => x.k === r.k);
    return l?.range ? [{ key: l.range, name: nameOf(l.k), value: parseFloat(r.value.replace(',', '.')) }] : [];
  });
  const urgent = gauges.map((g) => urgentFor(g.key, g.value)).find(Boolean);

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>{t('labs.photoIntro')}</Muted>
        <PhotoButtons onPhoto={read} label={t('labs.photoButton')} />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy && !rows ? <AIAnswer text={raw ? t('labs.reading') : ''} busy /> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
        {rows ? (
          <Card testID="lab-result">
            <Text style={{ color: c.text, fontWeight: '800', fontSize: 17 }}>{t('labs.foundCount', { count: rows.length })}</Text>
            {rows.length ? <Muted>{t('labs.fixNumber')}</Muted> : null}
            {rows.map((r) => (
              <View key={r.k} style={{ gap: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ color: c.text, fontSize: 15, flex: 1 }}>{nameOf(r.k)}</Text>
                  <Field
                    value={r.value}
                    onChangeText={(s) => edit(r.k, s)}
                    keyboardType="decimal-pad"
                    accessibilityLabel={`${nameOf(r.k)}, ${r.unit}`}
                    style={{ minWidth: 90, paddingVertical: 8, textAlign: 'right' }}
                  />
                  <Text style={{ color: c.text, fontSize: 15, fontWeight: '700', minWidth: 56 }}>{r.unit}</Text>
                </View>
                {r.printed && r.printed !== `${r.value} ${r.unit}`.trim() ? <Muted>{t('labs.printedAs', { value: r.printed })}</Muted> : null}
              </View>
            ))}
            {problems.map((p) => (
              <Text key={p.k} style={{ color: c.danger, fontSize: 14.5, lineHeight: 20 }}>
                {t('labs.notSaved')}:{' '}
                {p.kind === 'unit' ? t('labs.unitProblem', { test: nameOf(p.k), unit: p.unit || '?' }) : t('labs.implausible', { test: nameOf(p.k), value: p.printed })}
              </Text>
            ))}
            <Muted>{t('labs.aiMisread')}</Muted>
            {valid.length ? <Button title={saved ? t('labs.savedAll') : t('labs.saveAll')} onPress={save} /> : null}
            {saved ? <Button title={t('labs.seeList')} variant="ghost" onPress={() => router.push('/guide/full-list')} /> : null}
          </Card>
        ) : null}

        {urgent ? (
          <Card testID="lab-urgent">
            <Text accessibilityRole="header" style={{ color: c.danger, fontWeight: '800', fontSize: 18 }}>
              {t(urgent.level === 'now' ? 'labs.urgentNow' : 'labs.urgentToday')}
            </Text>
            <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>{t(`labs.u_${urgent.msg}` as MessageKey)}</Text>
            {urgent.level === 'now' ? <Button title={t('safety.call911')} variant="danger" onPress={() => openLink('tel:911')} /> : null}
          </Card>
        ) : null}
        {rows ? <Muted>{t('labs.labCalled')}</Muted> : null}

        {saved && gauges.length ? (
          <View style={{ gap: 10 }}>
            <Text accessibilityRole="header" style={{ color: c.text, fontWeight: '800', fontSize: 17 }}>
              {t('labs.whereSits')}
            </Text>
            {gauges.map((g) => {
              const r = RANGES[g.key];
              return <RangeGauge key={g.key} title={g.name} value={g.value} unit={r.unit} usual={r.usual} min={r.min} max={r.max} source={r.source} />;
            })}
            <Muted>{t('labs.oneResult')}</Muted>
          </View>
        ) : null}
      </AIGate>
      <NextSteps id="labphoto" />
    </Screen>
  );
}
