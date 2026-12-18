import AsyncStorage from '@/lib/store';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { AIAnswer, AIGate } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { RideNote } from '@/components/moving-note';
import { SavedToRecord } from '@/components/saved-to-record';
import { SetupSheet } from '@/components/session';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { runAI, useAI } from '@/lib/ai';
import { dbAvailable, LOG_CAP } from '@/lib/db';
import { success, tick } from '@/lib/haptics';
import type { RecordState } from '@/lib/readings';
import { HEARING_HZ } from '@/lib/graph/logged-readings';
import { activeId } from '@/lib/people';
import { useT } from '@/i18n';
import { clearTones, playTone, prepareTones } from '@/lib/tones';

const FREQS = HEARING_HZ;
const LEVELS = [-75, -65, -55, -45, -35, -25, -15];
type Ear = 'left' | 'right';
type Result = { t: number; left: (number | null)[]; right: (number | null)[] };
const key = () => `hsl-hearing-${activeId()}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Tones through headphones, one ear at a time. Finds the quietest tone heard at each pitch. A screen, not a hearing test. */
export default function HearingScreen() {
  const c = useTheme();
  const ai = useAI();
  const t = useT();
  const [phase, setPhase] = useState<'intro' | 'check' | 'test' | 'done'>('intro');
  // The sound check: a clear beep in the right ear only, then where it was heard.
  const [check, setCheck] = useState<{ playing: boolean; fix: 'speaker' | 'swap' | 'quiet' | null }>({ playing: false, fix: null });
  const [now, setNow] = useState<{ ear: Ear; freq: number; step: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [past, setPast] = useState<Result[]>([]);
  const [text, setText] = useState('');
  const [rec, setRec] = useState<RecordState>(null);
  const heard = useRef(false);
  const stop = useRef(false);
  // Each start gets its own number, so a stopped run can't carry on beside a new one.
  const runId = useRef(0);
  const [err, setErr] = useState('');

  useEffect(() => {
    AsyncStorage.getItem(key()).then((s) => s && setPast(JSON.parse(s)));
    return () => {
      stop.current = true;
      clearTones();
    };
  }, []);

  /** Plays every tone and fills in `r`. False if stopped. */
  const listen = async (r: Result, id: number): Promise<boolean> => {
    const stopped = () => stop.current || id !== runId.current;
    await prepareTones();
    for (const ear of ['right', 'left'] as Ear[]) {
      for (const freq of FREQS) {
        let got: number | null = null;
        for (let step = 0; step < LEVELS.length && got === null; step++) {
          if (stopped()) return false;
          setNow({ ear, freq, step });
          await wait(600 + Math.random() * 1200); // so you can't guess the timing
          if (stopped()) return false;
          heard.current = false; // a tap before the tone plays isn't hearing it
          await playTone(freq, LEVELS[step], ear);
          await wait(1200);
          if (heard.current) got = LEVELS[step];
        }
        r[ear].push(got);
      }
    }
    return !stopped();
  };

  const run = async () => {
    stop.current = false;
    const id = ++runId.current;
    setErr('');
    setNow(null);
    setPhase('test');
    setText('');
    setRec(null);
    const r: Result = { t: Date.now(), left: [], right: [] };
    try {
      if (!(await listen(r, id))) return;
    } catch {
      // The sound couldn't play: no result, back to the start.
      if (id !== runId.current) return;
      setPhase('intro');
      return setErr(t('toolsb.lblWrong'));
    }
    setNow(null);
    setResult(r);
    setPhase('done');
    success();
    const list = [...past, r].slice(-LOG_CAP);
    setPast(list);
    // The list is kept in the health record (the entries table: My Care, Readings, "Hearing screens").
    await AsyncStorage.setItem(key(), JSON.stringify(list))
      .then(() => setRec(dbAvailable ? 'saved' : null))
      .catch(() => setRec('failed'));
  };

  /** One clear beep in the right ear only (1 kHz, about a quarter of full loudness). */
  const playCheck = async () => {
    setCheck((x) => ({ ...x, playing: true }));
    try {
      await prepareTones();
      await playTone(1000, -20, 'right');
    } catch {
      setErr(t('toolsb.lblWrong'));
    }
    setCheck((x) => ({ ...x, playing: false }));
  };
  const startCheck = () => {
    setErr('');
    setCheck({ playing: false, fix: null });
    setPhase('check');
    playCheck();
  };
  const answerCheck = (where: 'right' | 'left' | 'both' | 'none') => {
    tick();
    if (where === 'right') {
      run();
      return;
    }
    setCheck({ playing: false, fix: where === 'left' ? 'swap' : where === 'both' ? 'speaker' : 'quiet' });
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
      <RideNote />
      {phase === 'intro' ? (
        <SetupSheet
          sf="ear"
          title={t('toolsb.hearTitle')}
          benefit={t('toolsb.hearBenefit')}
          value={t('toolsb.hearValue')}
          options={[
            { label: t('toolsb.hearHeadphones'), value: t('toolsb.hearHeadphonesVal') },
            { label: t('toolsb.hearVolume'), value: t('toolsb.hearVolumeVal') },
          ]}
          startLabel={t('toolsb.hearStart')}
          onStart={startCheck}
          testID="hearing-start">
          <Muted>{t('toolsb.hearIntro')}</Muted>
        </SetupSheet>
      ) : null}

      {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
      {phase === 'check' ? (
        <Card testID="hearing-check">
          <H level={3}>{t('toolsb.hearCheckTitle')}</H>
          <Muted>{check.playing ? t('toolsb.hearCheckPlaying') : t('toolsb.hearCheckAsk')}</Muted>
          {check.fix ? (
            <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }} testID="hearing-check-fix">
              {t(check.fix === 'speaker' ? 'toolsb.hearFixSpeaker' : check.fix === 'swap' ? 'toolsb.hearFixSwap' : 'toolsb.hearFixQuiet')}
            </Text>
          ) : null}
          {check.playing ? null : (
            <>
              <Button title={t('toolsb.hearCheckRight')} onPress={() => answerCheck('right')} testID="hearing-check-right" />
              <Button title={t('toolsb.hearCheckLeft')} variant="ghost" onPress={() => answerCheck('left')} testID="hearing-check-left" />
              <Button title={t('toolsb.hearCheckBoth')} variant="ghost" onPress={() => answerCheck('both')} testID="hearing-check-both" />
              <Button title={t('toolsb.hearCheckNone')} variant="ghost" onPress={() => answerCheck('none')} testID="hearing-check-none" />
            </>
          )}
          {check.playing ? null : <Button title={t('toolsb.hearCheckAgain')} variant="ghost" onPress={playCheck} testID="hearing-check-again" />}
          <Button title={t('toolsb.hearStop')} variant="ghost" onPress={() => setPhase('intro')} />
        </Card>
      ) : null}
      {phase === 'test' ? (
        <View style={{ gap: 14 }}>
          <Muted>
            {now ? t(now.ear === 'right' ? 'toolsb.hearRightTone' : 'toolsb.hearLeftTone', { n: FREQS.indexOf(now.freq) + 1, total: FREQS.length }) : ''}
          </Muted>
          <Muted>{t('toolsb.hearListening')}</Muted>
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
            <Text style={{ color: c.text, fontSize: 26, fontWeight: '700' }}>{t('toolsb.hearHeardIt')}</Text>
          </Pressable>
          <Button
            title={t('toolsb.hearStop')}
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
          <H level={3}>{t('toolsb.hearResultTitle')}</H>
          <Muted>{t('toolsb.hearResultNote')}</Muted>
          {(['right', 'left'] as Ear[]).map((ear) => (
            <View key={ear} style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
              <Text style={{ color: c.text, width: 44, fontWeight: '600' }}>{ear === 'right' ? t('toolsb.hearRight') : t('toolsb.hearLeft')}</Text>
              {FREQS.map((f, i) => (
                <View key={f} style={{ flex: 1, alignItems: 'center' }}>
                  <Text style={{ color: c.textSecondary, fontSize: 11 }}>{t('toolsb.hearHz', { f: f >= 1000 ? `${f / 1000}k` : f })}</Text>
                  <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }}>{cell(result[ear][i])}</Text>
                </View>
              ))}
            </View>
          ))}
          <AIGate>
            <Button title={t('toolsb.hearExplain')} variant="ghost" onPress={() => explain(result)} testID="hearing-explain" />
            <AIAnswer text={text} busy={ai.busy && !text} />
          </AIGate>
          <SavedToRecord state={rec} about={['Hearing check (right ear)', 'Hearing check (left ear)']} testID="hearing-saved" />
          <Button title={t('toolsb.hearAgain')} variant="ghost" onPress={run} />
        </Card>
      ) : null}

      {past.length > 1 && phase !== 'test' ? <Muted>{t('toolsb.hearTimes', { count: past.length })}</Muted> : null}
      <Text style={{ color: c.textSecondary, fontSize: 12 }}>
        {t('toolsb.hearDisclaimer')}
      </Text>
      <NextSteps id="hearing" />
    </Screen>
  );
}
