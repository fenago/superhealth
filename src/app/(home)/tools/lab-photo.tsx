import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { parseJSON, runAI, useAI } from '@/lib/ai';
import { success } from '@/lib/haptics';
import { EMPTY_FORM, loadForm, saveForm } from '@/lib/profile';

/** The labs My list understands: form key, name, unit. */
const LABS: [string, string, string][] = [
  ['a1c', 'A1c', '%'],
  ['glu', 'Fasting glucose', 'mg/dL'],
  ['ldl', 'LDL cholesterol', 'mg/dL'],
  ['hdl', 'HDL cholesterol', 'mg/dL'],
  ['tg', 'Triglycerides', 'mg/dL'],
  ['apob', 'ApoB', 'mg/dL'],
  ['lpa', 'Lp(a)', 'nmol/L or mg/dL'],
  ['sbp', 'Blood pressure, top number', 'mmHg'],
  ['dbp', 'Blood pressure, bottom number', 'mmHg'],
  ['cac', 'Coronary calcium (CAC) score', ''],
  ['crp', 'hs-CRP', 'mg/L'],
  ['tt', 'Total testosterone', 'ng/dL'],
  ['psa', 'PSA', 'ng/mL'],
  ['vitd', 'Vitamin D (25-OH)', 'ng/mL'],
  ['egfr', 'eGFR', 'mL/min/1.73m²'],
];

const PROMPT = `Read this photo of a lab report. Find ONLY these tests and return their result numbers:
${LABS.map(([k, n, u]) => `"${k}": ${n}${u ? ` (${u})` : ''}`).join('\n')}
Reply with ONLY a JSON object, for example {"ldl": 128, "hdl": 52, "lpa_unit": "nmol"}.
Leave out any test that is not on the report. If Lp(a) is there, add "lpa_unit": "nmol" or "mg".
Convert units only if clearly needed (for example glucose in mmol/L × 18 = mg/dL). Never guess a number you cannot read.`;

/** Lab report photo → numbers filled into My list. */
export default function LabPhoto() {
  const c = useTheme();
  const ai = useAI();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [raw, setRaw] = useState('');
  const [found, setFound] = useState<Record<string, string> | null>(null);
  const [unit, setUnit] = useState<'nmol' | 'mg' | null>(null);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);

  const read = async (p: Photo) => {
    setPhoto(p);
    setFound(null);
    setRaw('');
    setErr('');
    setSaved(false);
    try {
      const out = await runAI([{ type: 'image', path: p.uri, base64: p.base64 }, { type: 'text', text: PROMPT }], setRaw);
      const j = parseJSON<Record<string, unknown>>(out) ?? {};
      const vals: Record<string, string> = {};
      for (const [k] of LABS) {
        const v = parseFloat(String(j[k] ?? ''));
        if (!isNaN(v)) vals[k] = String(v);
      }
      setUnit(j.lpa_unit === 'mg' ? 'mg' : j.lpa_unit === 'nmol' ? 'nmol' : null);
      if (Object.keys(vals).length) {
        setFound(vals);
        success();
      } else setErr('No matching tests found. Try a sharper photo of the results page, flat and in good light.');
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong.');
    }
  };

  const save = async () => {
    if (!found) return;
    const f = (await loadForm()) ?? EMPTY_FORM;
    await saveForm({ ...f, labs: { ...f.labs, ...found }, lpaU: unit ?? f.lpaU });
    success();
    setSaved(true);
  };

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>Take a photo of your lab results. Super Health finds the numbers My list uses. Check each one before you save.</Muted>
        <PhotoButtons onPhoto={read} label="Photograph my lab report" />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy && !found ? <AIAnswer text={raw ? 'Reading your report…' : ''} busy /> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
        {found ? (
          <Card testID="lab-result">
            <Text style={{ color: c.text, fontWeight: '800', fontSize: 17 }}>Found {Object.keys(found).length} results</Text>
            {LABS.filter(([k]) => found[k]).map(([k, n, u]) => (
              <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ color: c.text, fontSize: 15, flexShrink: 1 }}>{n}</Text>
                <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>
                  {found[k]} {k === 'lpa' ? (unit === 'mg' ? 'mg/dL' : unit === 'nmol' ? 'nmol/L' : '') : u}
                </Text>
              </View>
            ))}
            <Muted>Compare these with your paper. AI can misread numbers.</Muted>
            <Button title={saved ? 'Saved to My list ✓' : 'These are right. Save to My list'} onPress={save} />
            {saved ? <Button title="See my updated list" variant="ghost" onPress={() => router.push('/guide/full-list')} /> : null}
          </Card>
        ) : null}
      </AIGate>
      <NextSteps id="labphoto" />
    </Screen>
  );
}
