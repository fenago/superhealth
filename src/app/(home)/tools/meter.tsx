import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { Field, Label, useAIJson } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { success } from '@/lib/haptics';
import { healthAvailable, saveBloodPressure, saveGlucose } from '@/lib/health';
import { healthName } from '@/lib/platform-words';
import { EMPTY_FORM, loadForm, saveForm } from '@/lib/profile';
import { track } from '@/lib/progress';
import { addReading, bpBand, loadReadings, sugarBand, type Reading } from '@/lib/readings';

type Read = { kind?: 'bp' | 'glucose' | 'unknown'; sys?: number; dia?: number; pulse?: number; mgdl?: number; unit?: string };

/** Photo of a blood pressure cuff or glucose meter screen → numbers saved to the phone and Apple Health. */
export default function Meter() {
  const c = useTheme();
  const ai = useAIJson<Read>();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [sys, setSys] = useState('');
  const [dia, setDia] = useState('');
  const [pulse, setPulse] = useState('');
  const [mg, setMg] = useState('');
  const [kind, setKind] = useState<'bp' | 'glucose'>('bp');
  const [fasting, setFasting] = useState(false);
  const [saved, setSaved] = useState('');
  const [log, setLog] = useState<Reading[]>([]);

  useEffect(() => {
    loadReadings().then(setLog);
  }, []);

  const read = async (p: Photo) => {
    setPhoto(p);
    setSaved('');
    const d = await ai.run(
      [
        { type: 'image', path: p.uri, base64: p.base64 },
        {
          type: 'text',
          text: `This is a photo of the screen of a home blood pressure monitor or a blood glucose meter. Read the big numbers.
Reply with ONLY JSON: {"kind":"bp"|"glucose"|"unknown","sys": systolic (top/SYS) or null,"dia": diastolic (bottom/DIA) or null,"pulse": pulse or null,"mgdl": glucose in mg/dL or null,"unit": unit shown}
If glucose is shown in mmol/L, multiply by 18 for mgdl. Never guess a number you can't read.`,
        },
      ],
      (x) => x.kind === 'bp' ? !!(x.sys && x.dia) : x.kind === 'glucose' ? !!x.mgdl : false,
      'Couldn’t read the screen. Hold the phone straight on, close up, without glare.',
    );
    if (d?.kind === 'bp') {
      setKind('bp');
      setSys(String(d.sys));
      setDia(String(d.dia));
      setPulse(d.pulse ? String(d.pulse) : '');
    } else if (d?.kind === 'glucose') {
      setKind('glucose');
      setMg(String(Math.round(d.mgdl!)));
    }
  };

  const s = parseFloat(sys), di = parseFloat(dia), g = parseFloat(mg);
  const band = kind === 'bp' ? (s && di ? bpBand(s, di) : null) : g ? sugarBand(g, fasting) : null;
  const bandColor = band ? [c.primary, c.accent, c.danger, c.danger][band.level] : c.line;

  const save = async () => {
    const now = new Date();
    const f = (await loadForm()) ?? EMPTY_FORM;
    let health = false;
    if (kind === 'bp' && s && di) {
      setLog(await addReading({ t: now.getTime(), kind: 'bp', sys: s, dia: di, pulse: parseFloat(pulse) || undefined }));
      await saveForm({ ...f, labs: { ...f.labs, sbp: String(s), dbp: String(di) } });
      if (healthAvailable()) health = await saveBloodPressure(s, di, now).catch(() => false);
    } else if (kind === 'glucose' && g) {
      setLog(await addReading({ t: now.getTime(), kind: 'glucose', mgdl: g, fasting }));
      if (fasting) await saveForm({ ...f, labs: { ...f.labs, glu: String(g) } });
      if (healthAvailable()) health = await saveGlucose(g, now).catch(() => false);
    } else return;
    success();
    track('reading');
    setSaved(health ? `Saved to Super Health and ${healthName()} ✓` : 'Saved on this phone ✓');
  };

  const bps = log.filter((r) => r.kind === 'bp').slice(0, 14);
  const avg = bps.length ? [Math.round(bps.reduce((a, r) => a + r.sys!, 0) / bps.length), Math.round(bps.reduce((a, r) => a + r.dia!, 0) / bps.length)] : null;

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>Take a photo of your blood pressure cuff or glucose meter screen. Super Health reads the numbers, tells you what they mean and saves them (to {healthName()} too, if you allow it).</Muted>
        <PhotoButtons onPhoto={read} label="Photograph my meter" />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy ? <AIAnswer text="Reading the numbers…" busy /> : null}
        {ai.err ? <Muted style={{ color: c.danger }}>{ai.err}</Muted> : null}
      </AIGate>
      <Card style={{ borderColor: bandColor }}>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Chip label="Blood pressure" selected={kind === 'bp'} onPress={() => setKind('bp')} />
          <Chip label="Blood sugar" selected={kind === 'glucose'} onPress={() => setKind('glucose')} />
        </View>
        {kind === 'bp' ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
            <View style={{ flex: 1, gap: 4 }}>
              <Label>Top</Label>
              <Field value={sys} onChangeText={(v) => setSys(v.replace(/\D/g, ''))} keyboardType="number-pad" />
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Label>Bottom</Label>
              <Field value={dia} onChangeText={(v) => setDia(v.replace(/\D/g, ''))} keyboardType="number-pad" />
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Label>Pulse</Label>
              <Field value={pulse} onChangeText={(v) => setPulse(v.replace(/\D/g, ''))} keyboardType="number-pad" />
            </View>
          </View>
        ) : (
          <>
            <Label>Blood sugar (mg/dL)</Label>
            <Field value={mg} onChangeText={(v) => setMg(v.replace(/\D/g, ''))} keyboardType="number-pad" style={{ width: 120 }} />
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Chip label="Fasting (8+ hours, no food)" selected={fasting} onPress={() => setFasting(true)} />
              <Chip label="After eating" selected={!fasting} onPress={() => setFasting(false)} />
            </View>
          </>
        )}
        {band ? <Text style={{ color: band.level >= 2 ? c.danger : c.text, fontWeight: '800', fontSize: 16 }}>{band.label}</Text> : null}
        <Button title="Save reading" onPress={save} testID="meter-save" />
        {saved ? <Muted>{saved}</Muted> : null}
      </Card>
      {avg ? (
        <Card>
          <Text style={{ color: c.text, fontWeight: '800' }}>
            Your last {bps.length} blood pressure readings average {avg[0]}/{avg[1]}
          </Text>
          <Muted>{bpBand(avg[0], avg[1]).label}. Doctors trust the average of many home readings more than one reading at the office.</Muted>
          {bps.slice(0, 7).map((r) => (
            <Text key={r.t} style={{ color: c.textSecondary, fontSize: 13.5 }}>
              {new Date(r.t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}: {r.sys}/{r.dia}
              {r.pulse ? ` · pulse ${r.pulse}` : ''}
            </Text>
          ))}
        </Card>
      ) : null}
      <Card>
        <Text style={{ color: c.text, fontWeight: '800' }}>For an accurate blood pressure</Text>
        <Muted>Sit for 5 minutes, back supported, feet flat, arm resting at heart level. No coffee, exercise or smoking for 30 minutes. Take 2 readings a minute apart.</Muted>
      </Card>
      <NextSteps id="meter" />
    </Screen>
  );
}
