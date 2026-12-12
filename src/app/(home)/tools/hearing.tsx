import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { AIAnswer, AIGate } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { SetupSheet } from '@/components/session';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { runAI, useAI } from '@/lib/ai';
import { success, tick } from '@/lib/haptics';
import { activeId } from '@/lib/people';
import { clearTones, playTone, prepareTones } from '@/lib/tones';

const FREQS = [500, 1000, 2000, 4000, 6000];
const LEVELS = [-75, -65, -55, -45, -35, -25, -15];
type Ear = 'left' | 'right';
type Result = { t: number; left: (number | null)[]; right: (number | null)[] };
const key = () => `hsl-hearing-${activeId()}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Tones through headphones, one ear at a time. Finds the quietest tone heard at each pitch. A screen, not a hearing test. */
export default function HearingScreen() {
  const c = useTheme();
  const ai = useAI();
  const [phase, setPhase] = useState<'intro' | 'test' | 'done'>('intro');
  const [now, setNow] = useState<{ ear: Ear; freq: number; step: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [past, setPast] = useState<Result[]>([]);
  const [text, setText] = useState('');
  const heard = useRef(false);
  const stop = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(key()).then((s) => s && setPast(JSON.parse(s)));
    return () => {
      stop.current = true;
      clearTones();
    };
  }, []);

  const run = async () => {
    stop.current = false;
    setPhase('test');
    setText('');
    await prepareTones();
    const r: Result = { t: Date.now(), left: [], right: [] };
    for (const ear of ['right', 'left'] as Ear[]) {
      for (const freq of FREQS) {
        let got: number | null = null;
        for (let step = 0; step < LEVELS.length && got === null; step++) {
          if (stop.current) return;
          setNow({ ear, freq, step });
          heard.current = false;
          await wait(600 + Math.random() * 1200); // so you can't guess the timing
          await playTone(freq, LEVELS[step], ear);
          await wait(1200);
          if (heard.current) got = LEVELS[step];
        }
        r[ear].push(got);
      }
    }
    setNow(null);
    setResult(r);
    setPhase('done');
    success();
    const list = [...past, r].slice(-10);
    setPast(list);
    AsyncStorage.setItem(key(), JSON.stringify(list));
  };

  const explain = async (r: Result) => {
    const row = (ear: Ear) => FREQS.map((f, i) => `${f} Hz: ${r[ear][i] === null ? 'not heard even at the loudest' : `${r[ear][i]} dB`}`).join(', ');
    const prompt = `A phone hearing screen played tones through headphones and recorded the quietest tone heard (in dB below the phone's full volume; more negative = quieter = better). The phone is not calibrated, so compare the two ears and the pitches with each other, not with medical norms.
Right ear: ${row('right')}
Left ear: ${row('left')}
In 4 to 6 plain sentences: say what stands out (one ear weaker by 20 dB or more, high pitches much harder to hear than low ones, or tones not heard at all). Then say when to see someone: see a doctor soon for sudden hearing loss in one ear (within days), and book a hearing test with an audiologist if one ear is weaker, high pitches are hard, or people often ask you to repeat. Do not diagnose.`;
    setText('');
    setText(await runAI([{ type: 'text', text: prompt }], setText));
  };

  const cell = (v: number | null) => (v === null ? '—' : `${v}`);

  return (
    <Screen noTopInset>
      {phase === 'intro' ? (
        <SetupSheet
          sf="ear"
          title="Hearing screen"
          benefit="Soft beeps in each ear. Tap the big button every time you hear one, even if it’s faint."
          value="4 min"
          options={[
            { label: 'Headphones', value: 'Wired or Bluetooth' },
            { label: 'Volume', value: 'About half' },
          ]}
          startLabel="Start the hearing screen"
          onStart={run}
          testID="hearing-start">
          <Muted>Go somewhere quiet. Right ear first, then left. This is a screen, not a hearing test.</Muted>
        </SetupSheet>
      ) : null}

      {phase === 'test' && now ? (
        <View style={{ gap: 14 }}>
          <Muted>
            {now.ear === 'right' ? 'Right' : 'Left'} ear · tone {FREQS.indexOf(now.freq) + 1} of {FREQS.length}
          </Muted>
          <Pressable
            testID="hearing-heard"
            onPress={() => {
              heard.current = true;
              tick();
            }}
            style={({ pressed }) => ({
              height: 220,
              borderRadius: Radius.card,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: pressed ? 'rgba(97,216,254,0.45)' : 'rgba(97,216,254,0.22)',
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.3)',
            })}>
            <Text style={{ color: c.text, fontSize: 26, fontWeight: '700' }}>I heard it</Text>
          </Pressable>
          <Button
            title="Stop"
            variant="ghost"
            onPress={() => {
              stop.current = true;
              setPhase('intro');
            }}
          />
        </View>
      ) : null}

      {phase === 'done' && result ? (
        <Card testID="hearing-result">
          <H level={3}>Quietest tone you heard</H>
          <Muted>More negative is better. “—” means not heard even at the loudest.</Muted>
          {(['right', 'left'] as Ear[]).map((ear) => (
            <View key={ear} style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
              <Text style={{ color: c.text, width: 44, fontWeight: '600' }}>{ear === 'right' ? 'Right' : 'Left'}</Text>
              {FREQS.map((f, i) => (
                <View key={f} style={{ flex: 1, alignItems: 'center' }}>
                  <Text style={{ color: c.textSecondary, fontSize: 11 }}>{f >= 1000 ? `${f / 1000}k` : f} Hz</Text>
                  <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }}>{cell(result[ear][i])}</Text>
                </View>
              ))}
            </View>
          ))}
          <AIGate>
            <Button title="Explain my result" variant="ghost" onPress={() => explain(result)} testID="hearing-explain" />
            <AIAnswer text={text} busy={ai.busy && !text} />
          </AIGate>
          <Button title="Do it again" variant="ghost" onPress={run} />
        </Card>
      ) : null}

      {past.length > 1 && phase !== 'test' ? <Muted>You’ve done this {past.length} times. Doing it every few months shows if anything changes.</Muted> : null}
      <Text style={{ color: c.textSecondary, fontSize: 12 }}>
        A screen with an uncalibrated phone, not a hearing test. Sudden hearing loss in one ear is urgent: see a doctor within a few days. For a real test, ask for an audiologist; many hearing aid centers test for free.
      </Text>
      <NextSteps id="hearing" />
    </Screen>
  );
}
