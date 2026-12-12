import { requestRecordingPermissionsAsync, setAudioModeAsync, useAudioStream } from 'expo-audio';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, Share, Text, View } from 'react-native';

import { AIAnswer, AIGate } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { runAI, useAI } from '@/lib/ai';
import { success } from '@/lib/haptics';
import { hoursOf, loadNights, NightDetector, saveNight, streamSupported, type Night } from '@/lib/night-sound';

const fmtDay = (t: number) => new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
const mins = (s: number) => Math.round(s / 60);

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
  const ai = useAI();
  const det = useRef<NightDetector | null>(null);
  const started = useRef(0);
  const [running, setRunning] = useState(false);
  const [dark, setDark] = useState(false);
  const [live, setLive] = useState({ coughs: 0, snoreSec: 0, pauses: 0 });
  const [nights, setNights] = useState<Night[]>([]);
  const [err, setErr] = useState('');
  const [report, setReport] = useState('');
  const [since, setSince] = useState(0);
  const [now0] = useState(() => Date.now());

  const { stream } = useAudioStream({
    sampleRate: 16000,
    channels: 1,
    encoding: 'float32',
    onBuffer: (b) => det.current?.push(new Float32Array(b.data), b.sampleRate),
  });

  useEffect(() => {
    loadNights().then(setNights);
  }, []);

  // Show the counts every few seconds and save the night as it goes, in case the phone restarts the app.
  useEffect(() => {
    if (!running) return;
    let ticks = 0;
    const id = setInterval(() => {
      const d = det.current;
      if (!d) return;
      setLive({ coughs: d.coughs, snoreSec: d.snoreSec, pauses: d.pauses });
      if (++ticks % 60 === 0) saveNight(d.summary(started.current)).catch(() => {});
    }, 5000);
    return () => clearInterval(id);
  }, [running]);

  const start = async () => {
    setErr('');
    const p = await requestRecordingPermissionsAsync();
    if (!p.granted) return setErr('Microphone access is off. You can allow it in Settings.');
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, allowsBackgroundRecording: true, shouldPlayInBackground: true });
    det.current = new NightDetector();
    started.current = Date.now();
    setSince(started.current);
    setLive({ coughs: 0, snoreSec: 0, pauses: 0 });
    try {
      await stream.start();
    } catch (e: any) {
      return setErr(e?.message ?? 'Could not start the microphone.');
    }
    await activateKeepAwakeAsync('night').catch(() => {});
    setRunning(true);
    setDark(true);
  };

  const stop = async () => {
    stream.stop();
    deactivateKeepAwake('night').catch(() => {});
    await setAudioModeAsync({ allowsRecording: false, allowsBackgroundRecording: false }).catch(() => {});
    setRunning(false);
    setDark(false);
    const d = det.current;
    if (d && Date.now() - started.current > 10 * 60_000) {
      setNights(await saveNight(d.summary(started.current)));
      success();
    } else if (d) setErr('That was under 10 minutes, so it wasn’t saved.');
    det.current = null;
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
      <Muted>
        At bedtime, plug in your phone and put it face up on the nightstand, within arm’s reach. Super Health listens for coughs, snoring and possible pauses in breathing, and keeps only the counts. No sound is recorded or saved.
      </Muted>
      {running ? (
        <Card testID="night-live">
          <H level={3}>Listening since {new Date(since).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</H>
          <Text style={{ color: c.text, fontSize: 16 }}>
            {live.coughs} coughs · {mins(live.snoreSec)} min snoring · {live.pauses} possible pauses
          </Text>
          <Button title="Dim the screen" variant="ghost" onPress={() => setDark(true)} />
          <Button title="I’m up. Stop and save" onPress={stop} testID="night-stop" />
        </Card>
      ) : (
        <Button title="Start tonight’s check" onPress={start} testID="night-start" />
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
        A screening count from your phone’s microphone, not a sleep study. A partner, pet, fan or TV can be counted too. If someone has seen you stop breathing in your sleep, or you are very sleepy in the day, ask your doctor about a sleep test.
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
