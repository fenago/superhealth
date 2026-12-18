import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, Pressable, Share, Text, View } from 'react-native';

import { AIAnswer, AIGate } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { SavedToRecord } from '@/components/saved-to-record';
import { RunningScene, SetupSheet } from '@/components/session';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { runAI, useAI } from '@/lib/ai';
import { dbAvailable } from '@/lib/db';
import { success } from '@/lib/haptics';
import { startNight, stopNight, useNightLive } from '@/lib/night-run';
import { HEARD_LITTLE, hoursOf, loadNights, streamSupported, type Night } from '@/lib/night-sound';
import type { RecordState } from '@/lib/readings';

const fmtDay = (t: number) => new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
const mins = (s: number) => Math.round(s / 60);
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Overnight cough, snore and breathing-pause counter. Sound is analysed live and never saved. */
export default function NightScreen() {
  const t = useT();
  if (!streamSupported) {
    return (
      <Screen noTopInset>
        <Card>
          <Muted>{t('toolsb.nightNeedsApp')}</Muted>
        </Card>
      </Screen>
    );
  }
  return <NightCheck />;
}

const little = (n: Night) => n.heard != null && n.heard < HEARD_LITTLE;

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
  const [rec, setRec] = useState<RecordState>(null);
  const [now0] = useState(() => Date.now());

  useEffect(() => {
    loadNights().then(setNights);
  }, []);

  const start = async () => {
    setErr('');
    setRec(null);
    const problem = await startNight();
    if (problem) return setErr(t(problem === 'mic' ? 'tools.lungMicOff' : problem === 'app' ? 'toolsb.nightNeedsApp' : 'tools.vcMicFail'));
    setDark(true);
  };

  const stop = async () => {
    setDark(false);
    // A night of 10 minutes or more is kept in the health record (the entries table: My Care, Readings).
    let saved: Night[] | null = null;
    try {
      saved = await stopNight();
    } catch {
      setRec('failed');
      return;
    }
    if (saved) {
      setNights(saved);
      setRec(dbAvailable ? 'saved' : null);
      success();
    } else setErr(t('toolsb.nightTooShort'));
  };

  const week = nights.filter((n) => n.start > now0 - 8 * 86_400_000);

  const write = async () => {
    setReport('');
    const lines = week.map((n) => `${fmtDay(n.start)}: ${hoursOf(n).toFixed(1)} h recorded, ${n.coughs} coughs, ${mins(n.snoreSec)} min snoring, ${n.pauses} possible breathing pauses${little(n) ? ` (the microphone only heard ${n.heard} minutes, so these counts say little)` : ''}`).join('\n');
    const prompt = `Here are counts from a phone microphone left by the bed overnight. They are a screening count, not a sleep study.
${lines}
Write a short note this person can show their doctor: 4 to 6 plain sentences. Say the average per night and any trend. If there are several possible breathing pauses with snoring on most nights, say it is worth asking about a sleep apnea test. If coughing is frequent or rising, say it is worth mentioning, especially with fever, shortness of breath or a cough over 3 weeks. Do not diagnose.`;
    try {
      setReport(await runAI([{ type: 'text', text: prompt }], setReport));
    } catch (e: any) {
      setErr(e?.message ?? t('toolsb.lblWrong'));
    }
  };

  return (
    <Screen noTopInset>
      {running ? (
        <RunningScene
          label={t('toolsb.nightSince', { time: clock(live.since) })}
          big={String(live.coughs)}
          line={t('toolsb.nightLiveLine', { snore: mins(live.snoreSec), pauses: live.pauses })}
          extra={<Button title={t('toolsb.nightDim')} variant="ghost" onPress={() => setDark(true)} />}
          onStop={stop}
          stopLabel={t('toolsb.nightStop')}
          testID="night-stop"
        />
      ) : (
        <SetupSheet
          sf="moon.zzz"
          title={t('toolsb.nightTitle')}
          benefit={t('toolsb.nightBenefit')}
          value={t('toolsb.nightValue')}
          options={[
            { label: t('toolsb.nightKeeps'), value: t('toolsb.nightKeepsVal') },
            { label: t('toolsb.nightScreen'), value: t('toolsb.nightScreenVal') },
          ]}
          startLabel={t('toolsb.nightStart')}
          onStart={start}
          testID="night-start"
        >
          <Muted>{t('toolsb.nightNoSound')}</Muted>
          <Muted style={{ fontWeight: '700' }}>{t('safety.nightNotMonitor')}</Muted>
        </SetupSheet>
      )}
      {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
      {!running ? <SavedToRecord state={rec} about={['Coughs overnight', 'Snoring overnight', 'Possible breathing pauses overnight']} testID="night-saved" /> : null}
      {!running ? <Button title={t('tools.sbNightLink')} variant="ghost" onPress={() => router.push('/tools/sleep-breathing')} testID="night-sonar" /> : null}

      {nights.length ? (
        <Card>
          <H level={3}>{t('toolsb.nightYour')}</H>
          {nights
            .slice(-7)
            .reverse()
            .map((n) => (
              <View key={n.id} style={{ gap: 1 }}>
                <Text style={{ color: c.text, fontWeight: '600', fontSize: 15 }}>
                  {t('toolsb.nightRowTitle', { day: fmtDay(n.start), h: hoursOf(n).toFixed(1) })}
                </Text>
                <Text style={{ color: c.textSecondary, fontSize: 14 }}>
                  {t('toolsb.nightRow', { coughs: n.coughs, snore: mins(n.snoreSec), pauses: n.pauses })}
                </Text>
                {little(n) ? <Text style={{ color: c.danger, fontSize: 14 }}>{t('toolsb.nightLittle', { n: n.heard ?? 0 })}</Text> : null}
              </View>
            ))}
        </Card>
      ) : null}

      {week.length ? (
        <AIGate>
          <Button title={t('toolsb.nightWrite')} variant="ghost" onPress={write} testID="night-report" />
          <AIAnswer text={report} busy={ai.busy && !report} title={t('toolsb.nightForDoctor')} />
          {report && !ai.busy ? <Button title={t('toolsb.nightShare')} variant="ghost" onPress={() => Share.share({ message: report })} /> : null}
        </AIGate>
      ) : null}

      <Text style={{ color: c.textSecondary, fontSize: 12 }}>
        {t('safety.nightNotMonitor')} {t('toolsb.nightFooter')}
      </Text>
      <NextSteps id="night" />

      <Modal visible={dark} animationType="fade" statusBarTranslucent onRequestClose={() => setDark(false)}>
        <Pressable onPress={() => setDark(false)} style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }} testID="night-dark">
          <Text style={{ color: '#3A3A3A', fontSize: 14 }}>{t('toolsb.nightDark')}</Text>
        </Pressable>
      </Modal>
    </Screen>
  );
}
