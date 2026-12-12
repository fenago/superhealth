import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Modal, Pressable, Text, View, useWindowDimensions } from 'react-native';

import { AIAnswer, AIGate } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { runAI, useAI } from '@/lib/ai';
import { success, tick } from '@/lib/haptics';
import { activeId } from '@/lib/people';

/**
 * Vision check: an Amsler grid for each eye (the standard home check for macular degeneration)
 * and a near reading card. A screen, not an eye exam.
 */
type Eye = 'right' | 'left';
type Result = { t: number; right: number[]; left: number[]; smallest: number | null };
const N = 16; // grid squares per side
const SIZES = [28, 22, 18, 14, 11, 9, 7];
const LINES = ['A healthy day', 'starts with a walk', 'and a glass of water', 'Take your pills with food', 'Call the clinic on Monday', 'Bring your list of medicines', 'Ask about the generic price'];
const key = () => `hsl-vision-${activeId()}`;

export default function VisionScreen() {
  const c = useTheme();
  const ai = useAI();
  const [step, setStep] = useState<'intro' | Eye | 'read' | 'done'>('intro');
  const [marks, setMarks] = useState<{ right: number[]; left: number[] }>({ right: [], left: [] });
  const [smallest, setSmallest] = useState<number | null>(null);
  const [past, setPast] = useState<Result[]>([]);
  const [text, setText] = useState('');

  useEffect(() => {
    AsyncStorage.getItem(key()).then((s) => s && setPast(JSON.parse(s)));
  }, []);

  const finish = (size: number | null) => {
    setSmallest(size);
    const r: Result = { t: Date.now(), ...marks, smallest: size };
    const list = [...past, r].slice(-20);
    setPast(list);
    AsyncStorage.setItem(key(), JSON.stringify(list));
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
          <H level={3}>Before you start</H>
          <Muted>Wear your usual reading glasses. Use good light. Hold the phone about 14 to 16 inches from your eyes, a little closer than arm’s length.</Muted>
          <Muted>First you’ll look at a grid with one eye covered, then the other. Then you’ll read a few lines of text.</Muted>
          <Button title={step === 'done' ? 'Check again' : 'Start the vision check'} onPress={() => { setMarks({ right: [], left: [] }); setText(''); setStep('right'); }} testID="vision-start" />
        </Card>
      ) : null}

      {step === 'done' ? (
        <Card testID="vision-result">
          <H level={3}>{flagged ? 'You marked part of the grid' : 'The grid looked even'}</H>
          <Muted>
            Right eye: {marks.right.length ? `${marks.right.length} squares marked` : 'nothing marked'}. Left eye: {marks.left.length ? `${marks.left.length} squares marked` : 'nothing marked'}.
          </Muted>
          <Muted>Smallest line you read: {smallest ? `${smallest} pt` : 'none'}.</Muted>
          {flagged ? <Text style={{ color: c.danger, fontSize: 15, fontWeight: '600' }}>If these wavy or missing spots are new, see an eye doctor within a few days. If they came on suddenly, go today.</Text> : null}
          <AIGate>
            <Button title="Explain my result" variant="ghost" onPress={explain} testID="vision-explain" />
            <AIAnswer text={text} busy={ai.busy && !text} />
          </AIGate>
        </Card>
      ) : null}

      {past.length > 1 && step === 'done' ? <Muted>Doing the grid once a week helps you notice changes early.</Muted> : null}
      <Text style={{ color: c.textSecondary, fontSize: 12 }}>A home screen, not an eye exam. The Amsler grid is what eye doctors give people to check at home for changes from macular degeneration.</Text>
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
        <ReadCard onPick={finish} />
      </Modal>
    </Screen>
  );
}

function Grid({ eye, marked, onToggle, onDone, onCancel }: { eye: Eye; marked: number[]; onToggle: (i: number) => void; onDone: () => void; onCancel: () => void }) {
  const { width } = useWindowDimensions();
  const size = Math.min(width - 32, 420);
  const cell = size / N;
  return (
    <View style={{ flex: 1, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', gap: 18, padding: 16 }}>
      <Text style={{ color: '#111', fontSize: 20, fontWeight: '700', textAlign: 'center' }}>Cover your {eye === 'right' ? 'LEFT' : 'RIGHT'} eye</Text>
      <Text style={{ color: '#333', fontSize: 15, textAlign: 'center' }}>Look only at the black dot. Tap any squares where lines look wavy, bent, blurry or missing.</Text>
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
        <Text style={{ color: '#FFF', fontSize: 17, fontWeight: '600' }}>{marked.length ? 'Done marking' : 'All lines look straight'}</Text>
      </Pressable>
      <Pressable onPress={onCancel}>
        <Text style={{ color: '#555', fontSize: 15 }}>Cancel</Text>
      </Pressable>
    </View>
  );
}

function ReadCard({ onPick }: { onPick: (size: number | null) => void }) {
  return (
    <View style={{ flex: 1, backgroundColor: '#FFFFFF', padding: 24, paddingTop: 70, gap: 14 }}>
      <Text style={{ color: '#111', fontSize: 18, fontWeight: '700' }}>Both eyes open, phone 14 to 16 inches away.</Text>
      <Text style={{ color: '#333', fontSize: 15 }}>Tap the smallest line you can read without squinting.</Text>
      {SIZES.map((s, i) => (
        <Pressable key={s} onPress={() => onPick(s)} style={{ paddingVertical: 4 }} testID={`vision-line-${s}`}>
          <Text style={{ color: '#000', fontSize: s }} allowFontScaling={false}>
            {LINES[i]}
          </Text>
        </Pressable>
      ))}
      <Pressable onPress={() => onPick(null)} style={{ marginTop: 10 }}>
        <Text style={{ color: '#555', fontSize: 15 }}>I can’t read any of these</Text>
      </Pressable>
    </View>
  );
}
