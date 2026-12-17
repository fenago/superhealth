import { File } from 'expo-file-system';
import { intlLocale } from '@/lib/languages';
import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useState } from 'react';
import { Image, Platform, Pressable, Text, View } from 'react-native';

import type { Photo } from '@/components/ai-ui';
import { TelehealthOptions } from '@/components/doctor-ui';
import { NextSteps } from '@/components/feature-ui';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { RedFlagCard } from '@/components/red-flag-card';
import { SavedToRecord } from '@/components/saved-to-record';
import { ShareButton } from '@/components/share-button';
import { SnapCamera } from '@/components/snap-camera';
import { Field, Label } from '@/components/tool-ui';
import { Chip, Muted, Screen } from '@/components/ui';
import { BreathMeasure, PulseMeasure } from '@/components/vitals-measure';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey, type TFn } from '@/i18n';
import { costText, isNight } from '@/lib/care-costs';
import { announce, success } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { escapeHTML, PDF_CSS } from '@/lib/pdf';
import { usePeople } from '@/lib/people';
import { loadForm } from '@/lib/profile';
import { track } from '@/lib/progress';
import { saveReading, type RecordState } from '@/lib/readings';
import { detectRedFlags, NO_FLAG, type RedFlag } from '@/lib/red-flags';
import { keepPhoto, nowMs, photoFor, putSnap, useSnaps, type SnapItem } from '@/lib/snap-store';
import { adultAge, emergencyVital, hasEmergency, judgeVitals, lowSugar, parseBP, plainNumber, presentVitals, tempToF, type KitValues, type VitalJudgement } from '@/lib/vitals-kit';

/**
 * Video visit vitals kit: a guided two-minute check before a video visit (Doctor promise).
 * Pulse with the camera, breathing with the phone on the chest, a throat photo with the light, an
 * optional rash or wound photo, then typed temperature, blood pressure and blood sugar. Ends on one
 * "For my doctor" card with the time, the numbers and the photos, shared as a PDF.
 *
 * Never a diagnosis: values outside the usual range say "Tell the doctor"; emergency values show the
 * 911 card. Photos stay on this phone (documents, marked sensitive) and are never sent to an AI.
 * Adult ranges only: for someone under 18, or whose age isn't saved, the card shows the numbers with no
 * ranges and no verdicts, plus a note about children's numbers (lib/vitals-kit.ts adultAge).
 * NEEDS CLINICIAN REVIEW: the ranges in lib/vitals-kit.ts.
 */
type KitPhoto = { role: 'throat' | 'skin'; docId: string | null; uri: string; base64?: string };
type Kit = KitValues & { at: number; note?: string; photos: KitPhoto[] };

type Step = 'intro' | 'pulse' | 'breath' | 'throat' | 'skin' | 'numbers' | 'card';
const STEPS: Step[] = ['pulse', 'breath', 'throat', 'skin', 'numbers'];

const NAME: Record<VitalJudgement['id'], MessageKey> = {
  pulse: 'vitals.vPulse',
  breath: 'vitals.vBreath',
  temp: 'vitals.vTemp',
  bp: 'vitals.vBp',
  glucose: 'vitals.vGlucose',
};
const RANGE: Record<VitalJudgement['id'], MessageKey> = {
  pulse: 'vitals.rPulse',
  breath: 'vitals.rBreath',
  temp: 'vitals.rTemp',
  bp: 'vitals.rBp',
  glucose: 'vitals.rGlucose',
};

/** The value as written on the card: "72 beats a minute". */
function valueText(id: VitalJudgement['id'], k: Kit, t: TFn): string {
  switch (id) {
    case 'pulse':
      return t('vitals.uPulse', { n: k.pulse ?? '' });
    case 'breath':
      return t('vitals.uBreath', { n: k.breath ?? '' });
    case 'temp':
      return t('vitals.uTemp', { f: k.tempF ?? '', c: k.tempF != null ? Math.round((((k.tempF - 32) * 5) / 9) * 10) / 10 : '' });
    case 'bp':
      return `${k.sys ?? '?'}/${k.dia ?? '?'} mmHg`;
    case 'glucose':
      return `${k.glucose} mg/dL`;
  }
}

function lineFor(j: VitalJudgement, k: Kit, t: TFn): string {
  const v = { name: t(NAME[j.id]), value: valueText(j.id, k, t), range: t(RANGE[j.id]) };
  if (j.level === 'ok') return t('vitals.okLine', v);
  return t(j.why === 'low' ? 'vitals.tellLow' : 'vitals.tellHigh', v);
}

const when = (at: number, lang: string) =>
  new Date(at).toLocaleString(intlLocale(lang), { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Photos as data URLs for the PDF (read from this phone; nothing is uploaded). */
async function photoData(p: KitPhoto): Promise<string | null> {
  if (p.base64) return `data:image/jpeg;base64,${p.base64}`;
  if (Platform.OS === 'web') return p.uri;
  const b = await new File(p.uri).base64().catch(() => null);
  return b ? `data:image/jpeg;base64,${b}` : null;
}

async function kitHTML(k: Kit, t: TFn, lang: string, adult: boolean): Promise<string> {
  const js = judgeVitals(k);
  const rows = adult
    ? js
        .map((j) => `<tr><td>${escapeHTML(t(NAME[j.id]))}</td><td><b>${escapeHTML(valueText(j.id, k, t))}</b></td><td>${escapeHTML(j.level === 'ok' ? t('vitals.pdfUsual') : j.level === 'emergency' ? t('vitals.pdfUrgent') : t('vitals.pdfTell'))}</td><td>${escapeHTML(t(RANGE[j.id]))}</td></tr>`)
        .join('')
    : presentVitals(k)
        .map((id) => `<tr><td>${escapeHTML(t(NAME[id]))}</td><td><b>${escapeHTML(valueText(id, k, t))}</b></td><td></td><td></td></tr>`)
        .join('');
  const pics = (await Promise.all(k.photos.map(async (p) => ({ p, src: await photoData(p) }))))
    .filter((x) => x.src)
    .map((x) => `<div style="display:inline-block;margin:6px;text-align:center"><img src="${x.src}" style="width:220px;height:220px;object-fit:cover;border-radius:8px"/><br/><small>${escapeHTML(x.p.role === 'throat' ? t('vitals.photoThroat') : t('vitals.photoSkin'))}</small></div>`)
    .join('');
  return `<html><head><meta charset="utf-8"><style>${PDF_CSS}</style></head><body>
<h1>${escapeHTML(t('vitals.cardTitle'))}</h1>
<p>${escapeHTML(t('vitals.cardTaken', { time: when(k.at, lang) }))}</p>
${rows ? `<h2>${escapeHTML(t('vitals.cardNumbers'))}</h2><table><tr><th>${escapeHTML(t('vitals.pdfWhat'))}</th><th>${escapeHTML(t('vitals.pdfValue'))}</th><th></th><th>${escapeHTML(t('vitals.pdfRange'))}</th></tr>${rows}</table>` : ''}
${k.note ? `<h2>${escapeHTML(t('vitals.noteLabel'))}</h2><p class="pre">${escapeHTML(k.note)}</p>` : ''}
${pics ? `<h2>${escapeHTML(t('vitals.cardPhotos'))}</h2>${pics}` : ''}
<p><small>${escapeHTML(t('vitals.pdfFooter'))}</small></p></body></html>`;
}

function kitText(k: Kit, t: TFn, lang: string): string {
  return [t('vitals.cardTitle'), t('vitals.cardTaken', { time: when(k.at, lang) }), ...presentVitals(k).map((id) => `• ${t(NAME[id])}: ${valueText(id, k, t)}`), k.note ? `${t('vitals.noteLabel')}: ${k.note}` : '', k.photos.length ? t('vitals.textPhotos', { n: k.photos.length }) : '', t('vitals.pdfFooter')]
    .filter(Boolean)
    .join('\n');
}

export default function VitalsKit() {
  useKeepAwake();
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const past = useSnaps<Kit>(active, 'vitals');
  const [step, setStep] = useState<Step>('intro');
  const [kit, setKit] = useState<Kit>(() => ({ at: nowMs(), photos: [] }));
  const [viewing, setViewing] = useState<SnapItem<Kit> | null>(null);
  const [rec, setRec] = useState<RecordState>(null);
  // Numbers step
  const [temp, setTemp] = useState('');
  const [unit, setUnit] = useState<'F' | 'C'>('F');
  const [bp, setBp] = useState('');
  const [sugar, setSugar] = useState('');
  const [note, setNote] = useState('');
  // The active person's saved age: adult ranges only from 18 (null while loading counts as unknown).
  const [age, setAge] = useState<{ pid: string; age: string } | null>(null);
  useEffect(() => {
    let live = true;
    loadForm(active)
      .then((f) => live && setAge({ pid: active, age: f?.age ?? '' }))
      .catch(() => live && setAge({ pid: active, age: '' }));
    return () => {
      live = false;
    };
  }, [active]);
  const adult = age?.pid === active && adultAge(age.age);

  const idx = STEPS.indexOf(step);
  const next = () => {
    const n = STEPS[idx + 1];
    setStep(n ?? 'card');
  };
  const set = (p: Partial<Kit>) => setKit((k) => ({ ...k, ...p }));

  const addPhoto = async (role: KitPhoto['role'], p: Photo) => {
    const kept = await keepPhoto(active, p.uri, 'other', role === 'throat' ? t('vitals.photoThroat') : t('vitals.photoSkin'), true, 'vitals');
    setKit((k) => ({ ...k, photos: [...k.photos.filter((x) => x.role !== role), { role, docId: kept.docId, uri: kept.uri, base64: p.base64 }] }));
    success();
    next();
  };

  const finish = async () => {
    const b = parseBP(bp);
    const done: Kit = {
      ...kit,
      at: nowMs(),
      tempF: temp ? tempToF(temp, unit) : null,
      sys: b?.sys ?? null,
      dia: b?.dia ?? null,
      glucose: sugar ? plainNumber(sugar, 15, 900) : null,
      note: note.trim() || undefined,
    };
    setKit(done);
    setStep('card');
    success();
    track('reading');
    // Keep the card (base64 stays in memory only; the photos are already in documents).
    await putSnap(active, 'vitals', { ...done, photos: done.photos.map(({ base64: _b, ...p }) => p) }).catch(() => {});
    // Each number is also a reading in the health record (My Care, Readings).
    const READ: Record<VitalJudgement['id'], { name: string; value: () => string; unit: string }> = {
      pulse: { name: 'Heart rate', value: () => String(done.pulse), unit: 'bpm' },
      breath: { name: 'Breathing rate', value: () => String(done.breath), unit: 'breaths/min' },
      temp: { name: 'Temperature', value: () => String(done.tempF), unit: '°F' },
      bp: { name: 'Blood pressure', value: () => `${done.sys ?? '?'}/${done.dia ?? '?'}`, unit: 'mmHg' },
      glucose: { name: 'Blood sugar', value: () => String(done.glucose), unit: 'mg/dL' },
    };
    let state: RecordState = null;
    for (const id of presentVitals(done)) {
      const r = READ[id];
      const row = await saveReading(active, { name: r.name, value: r.value(), unit: r.unit, context: 'checked before a video visit', tool: 'vitals-kit' }).catch(() => undefined);
      if (row === undefined) state = 'failed';
      else if (row && state !== 'failed') state = 'saved';
    }
    setRec(state);
    announce(t('vitals.cardReady'));
  };

  const restart = () => {
    setRec(null);
    setKit({ at: nowMs(), photos: [] });
    setTemp('');
    setBp('');
    setSugar('');
    setNote('');
    setViewing(null);
    setStep('pulse');
  };

  // A past check: find each photo where it is kept on this phone now (paths can move between app updates).
  const openPast = async (p: SnapItem<Kit>) => {
    const photos = await Promise.all(p.data.photos.map(async (x) => ({ ...x, uri: await photoFor(x.docId, x.uri) })));
    setViewing({ ...p, data: { ...p.data, photos } });
  };
  const shown: Kit | null = viewing ? viewing.data : step === 'card' ? kit : null;

  return (
    <Screen noTopInset>
      {step === 'intro' && !viewing ? (
        <>
          <FadeIn index={0} style={{ gap: 6 }}>
            <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
              {t('vitals.title')}
            </Text>
            <Muted style={{ fontSize: 16 }}>{t('vitals.intro')}</Muted>
          </FadeIn>
          <GlassCard gap={8}>
            {(['vitals.list1', 'vitals.list2', 'vitals.list3', 'vitals.list4', 'vitals.list5'] as const).map((k, i) => (
              <Text key={k} style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>
                {i + 1}. {t(k)}
              </Text>
            ))}
            <Muted>{t('vitals.privacy')}</Muted>
          </GlassCard>
          <GlassButton testID="kit-start" title={t('vitals.begin')} icon="stethoscope" size="lg" onPress={() => setStep('pulse')} />
          {past?.length ? (
            <GlassCard gap={4}>
              <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                {t('vitals.pastTitle')}
              </Text>
              {past.slice(0, 5).map((p) => (
                <Pressable
                  key={p.id}
                  accessibilityRole="button"
                  accessibilityLabel={t('vitals.pastOpen', { time: when(p.createdAt, lang) })}
                  onPress={() => openPast(p)}
                  style={({ pressed }) => ({ minHeight: 48, justifyContent: 'center', opacity: pressed ? 0.7 : 1, borderTopWidth: 0.5, borderTopColor: c.line })}>
                  <Text style={{ color: c.link, fontSize: 16, fontWeight: '600' }}>{when(p.createdAt, lang)} ›</Text>
                </Pressable>
              ))}
            </GlassCard>
          ) : null}
          <Muted style={{ fontSize: 13 }}>{t('vitals.notDevice')}</Muted>
        </>
      ) : null}

      {idx >= 0 ? (
        <GlassCard gap={12} testID={`kit-step-${step}`}>
          <Text style={{ color: c.textSecondary, fontSize: 14, fontWeight: '700' }}>{t('vitals.stepOf', { n: idx + 1, total: STEPS.length })}</Text>
          <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
            {t(`vitals.h_${step}` as MessageKey)}
          </Text>
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t(`vitals.how_${step}` as MessageKey)}</Text>

          {step === 'pulse' ? (
            <PulseMeasure
              onDone={(n) => {
                set({ pulse: n });
                next();
              }}
            />
          ) : null}
          {step === 'breath' ? (
            <BreathMeasure
              onDone={(n) => {
                set({ breath: n });
                next();
              }}
            />
          ) : null}
          {step === 'throat' ? <SnapCamera testID="kit-throat" torch hint={t('vitals.throatTip')} onPhoto={(p) => addPhoto('throat', p)} onCancel={next} /> : null}
          {step === 'skin' ? <SnapCamera testID="kit-skin" hint={t('vitals.skinTip')} onPhoto={(p) => addPhoto('skin', p)} onCancel={next} /> : null}
          {step === 'numbers' ? (
            <View style={{ gap: 12 }}>
              <View style={{ gap: 6 }}>
                <Label>{t('vitals.tempLabel')}</Label>
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Field testID="kit-temp" value={temp} onChangeText={setTemp} keyboardType="decimal-pad" accessibilityLabel={t('vitals.tempLabel')} style={{ minWidth: 110 }} />
                  <Chip label="°F" selected={unit === 'F'} onPress={() => setUnit('F')} />
                  <Chip label="°C" selected={unit === 'C'} onPress={() => setUnit('C')} />
                </View>
                {temp && tempToF(temp, unit) == null ? <Muted style={{ color: c.danger }}>{t('vitals.tempCheck')}</Muted> : null}
              </View>
              <View style={{ gap: 6 }}>
                <Label>{t('vitals.bpLabel')}</Label>
                <Field testID="kit-bp" value={bp} onChangeText={setBp} placeholder="120/80" accessibilityLabel={t('vitals.bpLabel')} accessibilityHint={t('vitals.bpHint')} style={{ maxWidth: 180 }} />
                {bp && !parseBP(bp) ? <Muted style={{ color: c.danger }}>{t('vitals.bpCheck')}</Muted> : null}
              </View>
              <View style={{ gap: 6 }}>
                <Label>{t('vitals.sugarLabel')}</Label>
                <Field testID="kit-sugar" value={sugar} onChangeText={setSugar} keyboardType="number-pad" accessibilityLabel={t('vitals.sugarLabel')} style={{ maxWidth: 160 }} />
                {sugar && plainNumber(sugar, 15, 900) == null ? <Muted style={{ color: c.danger }}>{t('vitals.sugarCheck')}</Muted> : null}
              </View>
              <View style={{ gap: 6 }}>
                <Label>{t('vitals.noteLabel')}</Label>
                <Field testID="kit-note" value={note} onChangeText={setNote} multiline accessibilityLabel={t('vitals.noteLabel')} placeholder={t('vitals.notePlaceholder')} style={{ minHeight: 70 }} />
              </View>
              <GlassButton testID="kit-finish" title={t('vitals.makeCard')} icon="doc.text.fill" size="lg" onPress={finish} />
            </View>
          ) : null}

          {step !== 'numbers' && step !== 'throat' && step !== 'skin' ? (
            // A quiet text link, so it doesn't look like the main button.
            <Pressable testID="kit-skip" accessibilityRole="button" onPress={next} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'center' }}>
              <Text style={{ color: c.link, fontSize: 16, fontWeight: '600' }}>{t('vitals.skipStep')} ›</Text>
            </Pressable>
          ) : null}
        </GlassCard>
      ) : null}

      {shown ? <KitCard kit={shown} adult={adult} rec={viewing ? null : rec} onAgain={restart} onClose={viewing ? () => setViewing(null) : undefined} /> : null}
      <NextSteps id="vitalskit" />
    </Screen>
  );
}

/** The "For my doctor" card: time, numbers with calm words, photos, share as PDF, start a video visit. */
function KitCard({ kit, adult, rec, onAgain, onClose }: { kit: Kit; adult: boolean; rec: RecordState; onAgain: () => void; onClose?: () => void }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const [tele, setTele] = useState(false);
  // Adult ranges only: for a child or an unknown age, no verdicts at all (only the numbers).
  const js = adult ? judgeVitals(kit) : [];
  const shownIds = presentVitals(kit);
  const levelOf = (id: VitalJudgement['id']) => js.find((j) => j.id === id)?.level ?? 'ok';
  const noteFlag: RedFlag = kit.note ? detectRedFlags(kit.note) : NO_FLAG;
  const emergency = hasEmergency(js);
  const vital = emergencyVital(js);
  const flag: RedFlag = noteFlag.level ? noteFlag : emergency ? { level: '911', reason: vital === 'breath' ? 'breathing' : null, poison: false, crisis: false } : NO_FLAG;
  const tell = js.filter((j) => j.level !== 'ok');
  // Low blood sugar gets its own words: eat or drink sugar now (instead of "check again in 5 minutes").
  const sugarLow = lowSugar(js);
  const sugarEmergency = js.some((j) => j.id === 'glucose' && j.level === 'emergency');
  const flagNote = emergency ? (sugarEmergency && vital === 'glucose' && sugarLow ? t('vitals.lowSugarNote') : t('vitals.emergencyNote')) : undefined;
  const a11y = [
    t('vitals.cardTitle'),
    t('vitals.cardTaken', { time: when(kit.at, lang) }),
    ...(adult ? js.map((j) => lineFor(j, kit, t)) : shownIds.map((id) => `${t(NAME[id])}: ${valueText(id, kit, t)}`)),
  ].join('. ');

  return (
    <View style={{ gap: 12 }} testID="kit-card">
      {flag.level ? <RedFlagCard flag={flag} note={flagNote} /> : null}
      {sugarLow && !(emergency && vital === 'glucose') ? (
        <GlassCard tint="danger" gap={6} testID="kit-low-sugar">
          <Text accessibilityRole="alert" style={{ color: c.text, fontSize: 17, lineHeight: 24, fontWeight: '700' }}>
            {t('vitals.lowSugarNote')}
          </Text>
        </GlassCard>
      ) : null}
      {!adult && shownIds.length ? (
        <GlassCard gap={6} testID="kit-child-note">
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('vitals.childNote')}</Text>
        </GlassCard>
      ) : null}
      <GlassCard tint="primary" gap={10}>
        <View accessible accessibilityLabel={a11y} style={{ gap: 4 }}>
          <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
            {t('vitals.cardTitle')}
          </Text>
          <Muted>{t('vitals.cardTaken', { time: when(kit.at, lang) })}</Muted>
        </View>
        {shownIds.length ? (
          shownIds.map((id) => (
            <View key={id} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', paddingVertical: 6, borderTopWidth: 0.5, borderTopColor: c.line }}>
              <Text style={{ color: c.textSecondary, fontSize: 16 }}>{t(NAME[id])}</Text>
              <Text style={{ color: levelOf(id) === 'ok' ? c.text : c.danger, fontSize: 17, fontWeight: '700', flexShrink: 1, textAlign: 'right' }}>{valueText(id, kit, t)}</Text>
            </View>
          ))
        ) : (
          <Muted>{t('vitals.noNumbers')}</Muted>
        )}
        {kit.note ? <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>“{kit.note}”</Text> : null}
        {kit.photos.length ? (
          <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            {kit.photos.map((p) => (
              <Image
                key={p.role}
                source={{ uri: p.uri }}
                accessible
                accessibilityLabel={p.role === 'throat' ? t('vitals.photoThroat') : t('vitals.photoSkin')}
                accessibilityIgnoresInvertColors
                style={{ width: 120, height: 120, borderRadius: Radius.md }}
              />
            ))}
          </View>
        ) : null}
      </GlassCard>
      <SavedToRecord state={rec} about={['Heart rate', 'Breathing rate', 'Temperature', 'Blood pressure', 'Blood sugar']} testID="kit-saved" />

      {tell.length ? (
        <GlassCard gap={6}>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('vitals.tellTitle')}
          </Text>
          {tell.map((j) => (
            <Text key={j.id} style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>
              • {lineFor(j, kit, t)}
            </Text>
          ))}
        </GlassCard>
      ) : js.length ? (
        <Muted>{t('vitals.allUsual')}</Muted>
      ) : null}

      <ShareButton
        kind="html"
        health
        label={t('vitals.share')}
        title={t('vitals.cardTitle')}
        html={() => kitHTML(kit, t, lang, adult)}
        message={async () => kitText(kit, t, lang)}
        testID="kit-share"
      />
      <GlassButton testID="kit-video" title={tele ? t('vitals.hideVideo') : t('vitals.startVideo', { cost: costText('tele', t).toLowerCase() })} icon="video.fill" variant={tele ? 'glass' : 'primary'} onPress={() => setTele((v) => !v)} />
      {tele ? <TelehealthOptions night={isNight()} kitLink={false} /> : null}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <GlassButton title={t('vitals.again')} variant="glass" onPress={onAgain} />
        {onClose ? <GlassButton title={t('vitals.close')} variant="glass" onPress={onClose} /> : null}
      </View>
      <Muted style={{ fontSize: 13 }}>{t('vitals.notDevice')}</Muted>
    </View>
  );
}
