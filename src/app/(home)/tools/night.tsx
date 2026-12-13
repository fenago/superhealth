import { useEffect, useState } from 'react';
import { Modal, Pressable, Share, Text, View } from 'react-native';

import { AIAnswer, AIGate } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { RunningScene, SetupSheet } from '@/components/session';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { runAI, useAI } from '@/lib/ai';
import { success } from '@/lib/haptics';
import { startNight, stopNight, useNightLive } from '@/lib/night-run';
import { hoursOf, loadNights, streamSupported, type Night } from '@/lib/night-sound';

const fmtDay = (t: number) => new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
const mins = (s: number) => Math.round(s / 60);
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Overnight cough, snore and breathing-pause counter. Sound is analysed live and never saved. */
export default function NightScreen() {
  if (!streamSupported) {
    return (
      <Screen noTopInset>
        <Card>
          <Muted>The overnight check needs the full Super Health app (not the preview app). It works on iPhone and Android.</Muted>
        </Card>
      </Screen>
    );
  }
  return <NightCheck />;
}

function NightCheck() {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  // The listener lives in night-run.ts, so it keeps going if you leave this screen.
  const live = useNightLive();
  const running = live.running;
  const [dark, setDark] = useState(false);
  const [nights, setNights] = useState<Night[]>([]);
  const [err, setErr] = useState('');
  const [report, setReport] = useState('');
  const [now0] = useState(() => Date.now());

  useEffect(() => {
    loadNights().then(setNights);
  }, []);

  const start = async () => {
    setErr('');
    const problem = await startNight();
    if (problem) return setErr(problem);
    setDark(true);
  };

  const stop = async () => {
    setDark(false);
    const saved = await stopNight();
    if (saved) {
      setNights(saved);
      success();
    } else setErr('That was under 10 minutes, so it wasn’t saved.');
  };

  const week = nights.filter((n) => n.start > now0 - 8 * 86_400_000);

  const write = async () => {
    setReport('');
    const lines = week.map((n) => `${fmtDay(n.start)}: ${hoursOf(n).toFixed(1)} h recorded, ${n.coughs} coughs, ${mins(n.snoreSec)} min snoring, ${n.pauses} possible breathing pauses`).join('\n');
    const prompt = `Here are counts from a phone microphone left by the bed overnight. They are a screening count, not a sleep study.
${lines}
Write a short note this person can show their doctor: 4 to 6 plain sentences. Say the average per night and any trend. If there are several possible breathing pauses with snoring on most nights, say it is worth asking about a sleep apnea test. If coughing is frequent or rising, say it is worth mentioning, especially with fever, shortness of breath or a cough over 3 weeks. Do not diagnose.`;
    try {
      setReport(await runAI([{ type: 'text', text: prompt }], setReport));
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong.');
    }
  };

  return (
    <Screen noTopInset>
      {running ? (
        <RunningScene
          label={`Listening since ${clock(live.since)}`}
          big={String(live.coughs)}
          line={`coughs · ${mins(live.snoreSec)} min snoring · ${live.pauses} possible pauses`}
          extra={<Button title="Dim the screen" variant="ghost" onPress={() => setDark(true)} />}
          onStop={stop}
          stopLabel="I’m up. Stop and save"
          testID="night-stop"
        />
      ) : (
        <SetupSheet
          sf="moon.zzz"
          title="Tonight’s check"
          benefit="Plug in your phone and put it face up on the nightstand, within arm’s reach. It listens for coughs, snoring and possible pauses in breathing."
          value="All night"
          options={[
            { label: 'Keeps', value: 'Counts only' },
            { label: 'Screen', value: 'Stays on, dims' },
          ]}
          startLabel="Start tonight’s check"
          onStart={start}
          testID="night-start"
        >
          <Muted>No sound is recorded or saved. Tap “I’m up” in the morning to save the night.</Muted>
          <Muted style={{ fontWeight: '700' }}>{t('safety.nightNotMonitor')}</Muted>
        </SetupSheet>
      )}
      {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}

      {nights.length ? (
        <Card>
          <H level={3}>Your nights</H>
          {nights
            .slice(-7)
            .reverse()
            .map((n) => (
              <View key={n.id} style={{ gap: 1 }}>
                <Text style={{ color: c.text, fontWeight: '600', fontSize: 15 }}>
                  {fmtDay(n.start)} · {hoursOf(n).toFixed(1)} h
                </Text>
                <Text style={{ color: c.textSecondary, fontSize: 14 }}>
                  {n.coughs} coughs · {mins(n.snoreSec)} min snoring · {n.pauses} possible pauses
                </Text>
              </View>
            ))}
        </Card>
      ) : null}

      {week.length ? (
        <AIGate>
          <Button title="Write a note for my doctor" variant="ghost" onPress={write} testID="night-report" />
          <AIAnswer text={report} busy={ai.busy && !report} title="For your doctor" />
          {report && !ai.busy ? <Button title="Share the note" variant="ghost" onPress={() => Share.share({ message: report })} /> : null}
        </AIGate>
      ) : null}

      <Text style={{ color: c.textSecondary, fontSize: 12 }}>
        {t('safety.nightNotMonitor')} A screening count from your phone’s microphone, not a sleep study. A partner, pet, fan or TV can be counted too. If someone has seen you stop breathing in your sleep, or you are very sleepy in the day, ask your doctor about a sleep test.
      </Text>
      <NextSteps id="night" />

      <Modal visible={dark} animationType="fade" statusBarTranslucent onRequestClose={() => setDark(false)}>
        <Pressable onPress={() => setDark(false)} style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }} testID="night-dark">
          <Text style={{ color: '#3A3A3A', fontSize: 14 }}>Listening. Tap to see the counts.</Text>
        </Pressable>
      </Modal>
    </Screen>
  );
}
