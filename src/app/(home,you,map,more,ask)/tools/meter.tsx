import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { BpForecast } from '@/components/model-notes';
import { SavedToRecord } from '@/components/saved-to-record';
import { Field, Label, useAIJson } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { success } from '@/lib/haptics';
import { healthAvailable, saveBloodPressure, saveGlucose } from '@/lib/health';
import { healthName } from '@/lib/platform-words';
import { EMPTY_FORM, loadForm, saveForm } from '@/lib/profile';
import { track } from '@/lib/progress';
import { activeId } from '@/lib/people';
import { dbAvailable } from '@/lib/db';
import { addReading, bpBand, loadReadings, saveReading, sugarBand, type Reading, type RecordState } from '@/lib/readings';
import { ANY_INPUT_LANGUAGE } from '@/lib/ai-language';

type Read = { kind?: 'bp' | 'glucose' | 'unknown'; sys?: number; dia?: number; pulse?: number; mgdl?: number; unit?: string };

/** Numbers a meter can really show. Anything else is a misread screen (top and bottom swapped, a clock, a dropped digit). */
const bpPossible = (sys?: number, dia?: number) => !!sys && !!dia && sys >= 50 && sys <= 300 && dia >= 20 && dia <= 200 && dia < sys;
const sugarPossible = (mg?: number) => !!mg && mg >= 15 && mg <= 900;

/** Photo of a blood pressure cuff or glucose meter screen → numbers saved to the phone and Apple Health. */
export default function Meter() {
  const c = useTheme();
  const t = useT();
  const ai = useAIJson<Read>();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [sys, setSys] = useState('');
  const [dia, setDia] = useState('');
  const [pulse, setPulse] = useState('');
  const [mg, setMg] = useState('');
  const [kind, setKind] = useState<'bp' | 'glucose'>('bp');
  const [fasting, setFasting] = useState(false);
  const [saved, setSaved] = useState('');
  const [rec, setRec] = useState<RecordState>(null);
  const [need, setNeed] = useState(false);
  const [log, setLog] = useState<Reading[]>([]);

  useEffect(() => {
    loadReadings(activeId()).then(setLog);
  }, []);

  const read = async (p: Photo) => {
    setPhoto(p);
    setSaved('');
    setRec(null);
    // The last photo's numbers must not sit next to a new photo.
    setSys('');
    setDia('');
    setPulse('');
    setMg('');
    const d = await ai.run(
      [
        { type: 'image', path: p.uri, base64: p.base64 },
        {
          type: 'text',
          text: `This is a photo of the screen of a home blood pressure monitor or a blood glucose meter. Read the big numbers.
${ANY_INPUT_LANGUAGE}
Reply with ONLY JSON: {"kind":"bp"|"glucose"|"unknown","sys": systolic (top/SYS) or null,"dia": diastolic (bottom/DIA) or null,"pulse": pulse or null,"mgdl": glucose in mg/dL or null,"unit": unit shown}
If glucose is shown in mmol/L, multiply by 18 for mgdl. Never guess a number you can't read.`,
        },
      ],
      (x) => x.kind === 'bp' ? bpPossible(x.sys, x.dia) : x.kind === 'glucose' ? sugarPossible(x.mgdl) : false,
      t('toolsb.mtrCantRead'),
      { photos: 'scene' },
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
  const band = kind === 'bp' ? (bpPossible(s, di) ? bpBand(s, di) : null) : sugarPossible(g) ? sugarBand(g, fasting) : null;
  const bandColor = band ? [c.primary, c.accent, c.danger, c.danger][band.level] : c.line;

  /** `sure`: the person looked again and wants an unusual number kept. */
  const save = async (sure = false) => {
    const now = new Date();
    setRec(null);
    setSaved('');
    setNeed(false);
    if (!sure && (kind === 'bp' ? !bpPossible(s, di) : !sugarPossible(g))) return setNeed(true);
    const odd = sure ? ', unusual number, kept by the person' : '';
    const f = (await loadForm()) ?? EMPTY_FORM;
    const pid = activeId();
    let health = false;
    // In the health record too (My Care, Readings): one confirmed reading per number.
    let row: { id: string } | null | undefined = null;
    if (kind === 'bp' && s && di) {
      row = await saveReading(pid, { name: 'Blood pressure', value: `${s}/${di}`, unit: 'mmHg', context: `${photo ? 'read from a photo of the cuff screen' : 'typed in'}${odd}`, tool: 'meter' }).catch(() => undefined);
      const p = parseFloat(pulse);
      if (p && row !== undefined) row = await saveReading(pid, { name: 'Heart rate', value: String(p), unit: 'bpm', context: 'from the blood pressure cuff', tool: 'meter' }).catch(() => undefined);
      // Saved above (record rows); the web build has no record, so it keeps its list.
      setLog(dbAvailable ? await loadReadings(pid) : await addReading({ t: now.getTime(), kind: 'bp', sys: s, dia: di, pulse: parseFloat(pulse) || undefined }, pid));
      await saveForm({ ...f, labs: { ...f.labs, sbp: String(s), dbp: String(di) } });
      if (healthAvailable()) health = await saveBloodPressure(s, di, now).catch(() => false);
    } else if (kind === 'glucose' && g) {
      row = await saveReading(pid, { name: 'Blood sugar', value: String(g), unit: 'mg/dL', context: `${fasting ? 'fasting' : 'after eating'}${odd}`, tool: 'meter' }).catch(() => undefined);
      setLog(dbAvailable ? await loadReadings(pid) : await addReading({ t: now.getTime(), kind: 'glucose', mgdl: g, fasting }, pid));
      if (fasting) await saveForm({ ...f, labs: { ...f.labs, glu: String(g) } });
      if (healthAvailable()) health = await saveGlucose(g, now).catch(() => false);
    } else return setNeed(true);
    setRec(row === undefined ? 'failed' : row ? 'saved' : null);
    success();
    track('reading');
    setSaved(health ? t('toolsb.mtrSavedHealth') : t('toolsb.mtrSavedPhone'));
  };

  const bps = log.filter((r) => r.kind === 'bp').slice(0, 14);
  const avg = bps.length ? [Math.round(bps.reduce((a, r) => a + r.sys!, 0) / bps.length), Math.round(bps.reduce((a, r) => a + r.dia!, 0) / bps.length)] : null;

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>{t('toolsb.mtrIntro')}</Muted>
        <PhotoButtons onPhoto={read} label={t('toolsb.mtrPhoto')} />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy ? <AIAnswer text={t('toolsb.mtrReading')} busy /> : null}
        {ai.err ? <Muted style={{ color: c.danger }}>{ai.err}</Muted> : null}
      </AIGate>
      <Card style={{ borderColor: bandColor }}>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Chip label={t('toolsb.mtrBp')} selected={kind === 'bp'} onPress={() => setKind('bp')} />
          <Chip label={t('toolsb.mtrSugar')} selected={kind === 'glucose'} onPress={() => setKind('glucose')} />
        </View>
        {kind === 'bp' ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
            <View style={{ flex: 1, gap: 4 }}>
              <Label>{t('toolsb.mtrTop')}</Label>
              <Field value={sys} onChangeText={(v) => setSys(v.replace(/\D/g, ''))} keyboardType="number-pad" />
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Label>{t('toolsb.mtrBottom')}</Label>
              <Field value={dia} onChangeText={(v) => setDia(v.replace(/\D/g, ''))} keyboardType="number-pad" />
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Label>{t('toolsb.mtrPulse')}</Label>
              <Field value={pulse} onChangeText={(v) => setPulse(v.replace(/\D/g, ''))} keyboardType="number-pad" />
            </View>
          </View>
        ) : (
          <>
            <Label>{t('toolsb.mtrSugarMg')}</Label>
            <Field value={mg} onChangeText={(v) => setMg(v.replace(/\D/g, ''))} keyboardType="number-pad" style={{ width: 120 }} />
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Chip label={t('toolsb.mtrFasting')} selected={fasting} onPress={() => setFasting(true)} />
              <Chip label={t('toolsb.mtrAfterEating')} selected={!fasting} onPress={() => setFasting(false)} />
            </View>
          </>
        )}
        {band ? <Text style={{ color: band.level >= 2 ? c.danger : c.text, fontWeight: '800', fontSize: 16 }}>{band.label}</Text> : null}
        <Button title={t('toolsb.mtrSave')} onPress={() => save()} testID="meter-save" />
        {need ? <Text accessibilityRole="alert" style={{ color: c.danger, fontSize: 15 }}>{t(kind === 'bp' ? (sys && dia ? 'toolsb.mtrCheckBp' : 'toolsb.mtrNeedNumbers') : mg ? 'vitals.sugarCheck' : 'toolsb.mtrNeedNumbers')}</Text> : null}
        {need && (kind === 'bp' ? s > 0 && di > 0 : g > 0) ? <Button title={t('imports.saveAnyway')} variant="ghost" onPress={() => save(true)} testID="meter-save-anyway" /> : null}
        {saved ? <Muted>{saved}</Muted> : null}
        <SavedToRecord state={rec} about={kind === 'bp' ? ['Blood pressure', 'Heart rate'] : ['Blood sugar']} testID="meter-saved" />
      </Card>
      {avg ? (
        <Card>
          <Text style={{ color: c.text, fontWeight: '800' }}>
            {t('toolsb.mtrAvg', { n: bps.length, sys: avg[0], dia: avg[1] })}
          </Text>
          <Muted>{t('toolsb.mtrAvgNote', { band: bpBand(avg[0], avg[1]).label })}</Muted>
          {bps.slice(0, 7).map((r) => (
            <Text key={r.t} style={{ color: c.textSecondary, fontSize: 13.5 }}>
              {new Date(r.t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}: {r.sys}/{r.dia}
              {r.pulse ? t('toolsb.mtrPulseSuffix', { n: r.pulse }) : ''}
            </Text>
          ))}
        </Card>
      ) : null}
      {kind === 'bp' ? <BpForecast /> : null}
      <Card>
        <Text style={{ color: c.text, fontWeight: '800' }}>{t('toolsb.mtrTipTitle')}</Text>
        <Muted>{t('toolsb.mtrTip')}</Muted>
      </Card>
      <NextSteps id="meter" />
    </Screen>
  );
}
