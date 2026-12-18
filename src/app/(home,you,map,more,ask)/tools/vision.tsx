import AsyncStorage from '@/lib/store';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';

import { AIAnswer, AIGate } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { SavedToRecord } from '@/components/saved-to-record';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { runAI, useAI } from '@/lib/ai';
import { dbAvailable, LOG_CAP } from '@/lib/db';
import { success, tick } from '@/lib/haptics';
import type { RecordState } from '@/lib/readings';
import { activeId } from '@/lib/people';
import { useT, type MessageKey } from '@/i18n';
import { useFaceDistance } from '@/lib/face-distance';

/**
 * Vision check: an Amsler grid for each eye (the standard home check for macular degeneration)
 * and a near reading card. A screen, not an eye exam.
 */
type Eye = 'right' | 'left';
type Result = { t: number; right: number[]; left: number[]; smallest: number | null };
const N = 16; // grid squares per side
const SIZES = [28, 22, 18, 14, 11, 9, 7];
const LINES: MessageKey[] = ['toolsc.visLine1', 'toolsc.visLine2', 'toolsc.visLine3', 'toolsc.visLine4', 'toolsc.visLine5', 'toolsc.visLine6', 'toolsc.visLine7'];
const key = () => `hsl-vision-${activeId()}`;

export default function VisionScreen() {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const [step, setStep] = useState<'intro' | Eye | 'read' | 'done'>('intro');
  const [marks, setMarks] = useState<{ right: number[]; left: number[] }>({ right: [], left: [] });
  const [smallest, setSmallest] = useState<number | null>(null);
  const [past, setPast] = useState<Result[]>([]);
  const [text, setText] = useState('');
  const [rec, setRec] = useState<RecordState>(null);

  useEffect(() => {
    AsyncStorage.getItem(key()).then((s) => s && setPast(JSON.parse(s)));
  }, []);

  const finish = (size: number | null) => {
    setSmallest(size);
    const r: Result = { t: Date.now(), ...marks, smallest: size };
    const list = [...past, r].slice(-LOG_CAP);
    setPast(list);
    // The list is kept in the health record (the entries table: My Care, Readings, "Vision checks").
    setRec(null);
    AsyncStorage.setItem(key(), JSON.stringify(list))
      .then(() => setRec(dbAvailable ? 'saved' : null))
      .catch(() => setRec('failed'));
    setStep('done');
    success();
  };

  const before = past.length >= 2 ? past[past.length - 2] : null;

  const explain = async () => {
    const prompt = `A home vision check on a phone.
Amsler grid: right eye had ${marks.right.length} squares marked wavy, missing or blurry; left eye had ${marks.left.length}.${before ? ` Last time: right ${before.right.length}, left ${before.left.length}.` : ''}
Reading card at about 40 cm (16 inches), with their usual reading glasses: the smallest line they could read was ${smallest ? `${smallest} pt` : 'none of them'} (screen point sizes; at this distance the 9 line is about small-print size N5, which most people with good near vision can read, and the 18 line is about newspaper print).
In 4 to 6 plain sentences, explain what this means and when to see someone. Rules: new wavy, bent or missing lines on the grid need an eye doctor within a few days, and the same day if sudden. If only reading is hard, suggest an eye exam and checking reading glasses. Everyone over 40 should get a dilated eye exam, and people with diabetes every year. Do not diagnose.`;
    setText('');
    setText(await runAI([{ type: 'text', text: prompt }], setText));
  };

  const flagged = marks.right.length > 0 || marks.left.length > 0;

  return (
    <Screen noTopInset>
      {step === 'intro' || step === 'done' ? (
        <Card>
          <H level={3}>{t('toolsc.visBeforeTitle')}</H>
          <Muted>{t('toolsc.visBefore1')}</Muted>
          <Muted>{t('toolsc.visBefore2')}</Muted>
          <Button title={step === 'done' ? t('toolsc.visAgain') : t('toolsc.visStart')} onPress={() => { setMarks({ right: [], left: [] }); setText(''); setStep('right'); }} testID="vision-start" />
        </Card>
      ) : null}

      {step === 'done' ? (
        <Card testID="vision-result">
          <H level={3}>{flagged ? t('toolsc.visFlagged') : t('toolsc.visEven')}</H>
          <Muted>
            {t('toolsc.visEyes', { right: marks.right.length ? t('toolsc.visMarked', { count: marks.right.length }) : t('toolsc.visNothing'), left: marks.left.length ? t('toolsc.visMarked', { count: marks.left.length }) : t('toolsc.visNothing') })}
          </Muted>
          <Muted>{t('toolsc.visSmallest', { size: smallest ? t('toolsc.visPt', { n: smallest }) : t('toolsc.visNone') })}</Muted>
          {flagged ? <Text style={{ color: c.danger, fontSize: 15, fontWeight: '600' }}>{t('toolsc.visWarn')}</Text> : null}
          <SavedToRecord state={rec} about={['Vision grid marks (right eye)', 'Vision grid marks (left eye)', 'Smallest print read']} testID="vision-saved" />
          <AIGate>
            <Button title={t('toolsc.visExplain')} variant="ghost" onPress={explain} testID="vision-explain" />
            <AIAnswer text={text} busy={ai.busy && !text} />
          </AIGate>
        </Card>
      ) : null}

      {past.length > 1 && step === 'done' ? <Muted>{t('toolsc.visWeekly')}</Muted> : null}
      <Text style={{ color: c.textSecondary, fontSize: 12 }}>{t('toolsc.visNote')}</Text>
      <NextSteps id="vision" />

      <Modal visible={step === 'right' || step === 'left'} animationType="slide" onRequestClose={() => setStep('intro')}>
        {step === 'right' || step === 'left' ? (
          <Grid
            eye={step}
            marked={marks[step]}
            onToggle={(i) => setMarks((m) => ({ ...m, [step]: m[step].includes(i) ? m[step].filter((x) => x !== i) : [...m[step], i] }))}
            onDone={() => setStep(step === 'right' ? 'left' : 'read')}
            onCancel={() => setStep('intro')}
          />
        ) : null}
      </Modal>
      <Modal visible={step === 'read'} animationType="slide" onRequestClose={() => setStep('intro')}>
        <ReadCard onPick={finish} onClose={() => setStep('intro')} />
      </Modal>
    </Screen>
  );
}

function Grid({ eye, marked, onToggle, onDone, onCancel }: { eye: Eye; marked: number[]; onToggle: (i: number) => void; onDone: () => void; onCancel: () => void }) {
  const t = useT();
  const { width } = useWindowDimensions();
  const size = Math.min(width - 32, 420);
  const cell = size / N;
  return (
    <View style={{ flex: 1, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', gap: 18, padding: 16 }}>
      <Text style={{ color: '#111', fontSize: 20, fontWeight: '700', textAlign: 'center' }}>{eye === 'right' ? t('toolsc.visCoverLeft') : t('toolsc.visCoverRight')}</Text>
      <Text style={{ color: '#333', fontSize: 15, textAlign: 'center' }}>{t('toolsc.visGridHelp')}</Text>
      <DistanceGuide />
      <View style={{ width: size, height: size, borderWidth: 1, borderColor: '#000', flexDirection: 'row', flexWrap: 'wrap' }} testID="vision-grid">
        {Array.from({ length: N * N }, (_, i) => (
          <Pressable
            key={i}
            onPress={() => {
              tick();
              onToggle(i);
            }}
            style={{ width: cell, height: cell, borderWidth: 0.5, borderColor: '#000', backgroundColor: marked.includes(i) ? 'rgba(255,92,173,0.55)' : '#FFF' }}
          />
        ))}
        <View style={{ position: 'absolute', left: size / 2 - 6, top: size / 2 - 6, width: 12, height: 12, borderRadius: 6, backgroundColor: '#000', pointerEvents: 'none' }} />
      </View>
      <Pressable onPress={onDone} style={{ backgroundColor: '#111', paddingHorizontal: 28, paddingVertical: 14, borderRadius: 999 }} testID="vision-next">
        <Text style={{ color: '#FFF', fontSize: 17, fontWeight: '600' }}>{marked.length ? t('toolsc.visDoneMarking') : t('toolsc.visAllStraight')}</Text>
      </Pressable>
      <Pressable onPress={onCancel}>
        <Text style={{ color: '#555', fontSize: 15 }}>{t('toolsc.visCancel')}</Text>
      </Pressable>
    </View>
  );
}

/**
 * How far the phone is, from the front camera: closer, back a little, or good (14 to 16 inches). Where the camera
 * can't tell (older build, no camera access), it says the distance in words.
 */
function DistanceGuide() {
  const t = useT();
  const d = useFaceDistance(true);
  const good = d.state === 'good';
  const msg =
    d.state === 'unavailable'
      ? t('toolsc.visDistWords')
      : d.state === 'starting'
        ? t('toolsc.visDistStarting')
        : d.state === 'noface'
          ? t('toolsc.visDistNoFace')
          : t(good ? 'toolsc.visDistGood' : d.state === 'closer' ? 'toolsc.visDistCloser' : 'toolsc.visDistFarther', { n: d.inches ?? '' });
  return (
    <View
      accessibilityLiveRegion="polite"
      testID="vision-distance"
      style={{ alignSelf: 'stretch', borderRadius: 14, paddingVertical: 10, paddingHorizontal: 14, backgroundColor: good ? '#DFF5E3' : d.state === 'unavailable' ? '#F1F1F1' : '#FFF1D6' }}>
      <Text style={{ color: '#111', fontSize: 16, fontWeight: good ? '700' : '500', textAlign: 'center' }}>{msg}</Text>
    </View>
  );
}

function ReadCard({ onPick, onClose }: { onPick: (size: number | null) => void; onClose: () => void }) {
  const t = useT();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: '#FFFFFF' }} contentContainerStyle={{ padding: 24, paddingTop: 60, gap: 14 }}>
      <Pressable onPress={onClose} accessibilityRole="button" hitSlop={12} style={{ alignSelf: 'flex-end', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, backgroundColor: '#EEE' }} testID="vision-read-close">
        <Text style={{ color: '#111', fontSize: 16, fontWeight: '600' }}>{t('toolsc.visClose')}</Text>
      </Pressable>
      <Text style={{ color: '#111', fontSize: 18, fontWeight: '700' }}>{t('toolsc.visReadTitle')}</Text>
      <DistanceGuide />
      <Text style={{ color: '#333', fontSize: 15 }}>{t('toolsc.visReadHelp')}</Text>
      {SIZES.map((s, i) => (
        <Pressable key={s} onPress={() => onPick(s)} style={{ paddingVertical: 4 }} testID={`vision-line-${s}`}>
          <Text style={{ color: '#000', fontSize: s }} allowFontScaling={false}>
            {t(LINES[i])}
          </Text>
        </Pressable>
      ))}
      <Pressable onPress={() => onPick(null)} style={{ marginTop: 10 }}>
        <Text style={{ color: '#555', fontSize: 15 }}>{t('toolsc.visCantRead')}</Text>
      </Pressable>
    </ScrollView>
  );
}
