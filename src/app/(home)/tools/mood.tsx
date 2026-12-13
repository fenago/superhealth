import AsyncStorage from '@/lib/store';
import { Link } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { AIGate } from '@/components/ai-ui';
import { EmptyState } from '@/components/empty-state';
import { NextSteps } from '@/components/feature-ui';
import { Crisis988Buttons, RedFlagCard } from '@/components/red-flag-card';
import { SafetyBar } from '@/components/safety-bar';
import { Field } from '@/components/tool-ui';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { parseJSON, runAI, useAI } from '@/lib/ai';
import { success } from '@/lib/haptics';
import { activeId } from '@/lib/people';
import { detectRedFlags, type RedFlag } from '@/lib/red-flags';
import { useTranscriber } from '@/lib/voice';

/** Say how you are for 20 seconds a day. The AI scores mood and energy and watches for a slide over the weeks. */
type Entry = { day: string; t: number; mood: number; energy: number; words: string[]; note: string };
const key = () => `hsl-mood-${activeId()}`;
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const SECONDS = 20;

/** A slide: this week's average is a full point below the two weeks before, or 3 of the last 5 days were low. */
function moodSlide(list: Entry[]): boolean {
  const last = list.slice(-7);
  const before = list.slice(-21, -7);
  const drop = before.length >= 4 && last.length >= 4 && avg(last.map((e) => e.mood)) <= avg(before.map((e) => e.mood)) - 1;
  const lows = list.slice(-5).filter((e) => e.mood <= 2).length >= 3;
  return drop || lows;
}

export default function MoodScreen() {
  const c = useTheme();
  const ai = useAI();
  const rec = useTranscriber();
  const [list, setList] = useState<Entry[]>([]);
  const [left, setLeft] = useState(0);
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const t = useT();
  /** Set when a save found crisis words (by code or by the AI): nothing is scored, the 988 card stays. */
  const [crisis, setCrisis] = useState<RedFlag | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(key()).then((s) => s && setList(JSON.parse(s)));
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, []);

  const startTalk = async () => {
    setErr('');
    rec.setText('');
    await rec.start();
    setLeft(SECONDS);
    timer.current = setInterval(() => {
      setLeft((s) => {
        if (s <= 1) {
          if (timer.current) clearInterval(timer.current);
          rec.stop();
          return 0;
        }
        return s - 1;
      });
    }, 1000);
  };

  const said = (rec.text + (rec.partial ? ' ' + rec.partial : '')).trim();
  const words = rec.available ? said : typed.trim();
  // Checked by code as they type or talk, so the 988 card shows right away, not after 3 low days.
  const liveFlag = useMemo(() => detectRedFlags(words), [words]);
  const shownFlag = liveFlag.level ? liveFlag : crisis;

  const save = async () => {
    // Crisis words: don't score them or ask the AI. Show the 988 card and save nothing.
    const f = detectRedFlags(words);
    if (f.level) {
      setCrisis(f);
      setErr('');
      return;
    }
    if (words.length < 8) return setErr('Say or type a little more about how you are today.');
    setBusy(true);
    setErr('');
    try {
      const prompt = `Someone said this about their day, in their own words:\n"${words}"
Rate their mood and their energy from 1 (very low) to 5 (very good), from what they said and how they said it. Pick up to 4 words or short phrases they used that show mood or energy.
Set "crisis" to true if they say anything about wanting to die, not wanting to be here, hurting themselves, or that others would be better off without them.
Reply with ONLY a JSON object: {"mood": 1-5, "energy": 1-5, "words": [...], "note": one warm, short sentence back to them, "crisis": true or false}`;
      const j = parseJSON<Omit<Entry, 'day' | 't'> & { crisis?: boolean }>(await runAI([{ type: 'text', text: prompt }]));
      if (j?.crisis === true) {
        setCrisis({ level: '988', reason: 'suicide', poison: false, crisis: true });
        return;
      }
      if (!j?.mood) throw new Error('Couldn’t read that. Try again.');
      const e: Entry = { day: today(), t: Date.now(), mood: clamp(j.mood), energy: clamp(j.energy), words: (j.words ?? []).slice(0, 4), note: j.note ?? '' };
      const next = [...list.filter((x) => x.day !== e.day), e].slice(-120);
      setList(next);
      await AsyncStorage.setItem(key(), JSON.stringify(next));
      setTyped('');
      rec.setText('');
      success();
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const latest = list[list.length - 1];
  const doneToday = latest?.day === today();
  const slide = moodSlide(list);
  const recent = list.slice(-28);

  return (
    <Screen noTopInset>
      {slide ? (
        <Card testID="mood-slide">
          <H level={3}>You’ve sounded lower lately</H>
          <Muted>Your mood words have dipped over the last week or so. That happens, and it’s worth noticing. Talking to someone you trust, getting outside and keeping to your sleep can help. If it lasts two weeks or more, tell your doctor.</Muted>
          <Crisis988Buttons />
        </Card>
      ) : null}

      <AIGate>
        {doneToday && latest ? (
          <Card testID="mood-today">
            <H level={3}>Today</H>
            <Text style={{ color: c.text, fontSize: 16 }}>
              Mood {latest.mood}/5 · Energy {latest.energy}/5
            </Text>
            {latest.words.length ? <Muted>Your words: {latest.words.join(', ')}</Muted> : null}
            {latest.note ? <Muted>{latest.note}</Muted> : null}
          </Card>
        ) : null}
        <Muted>{doneToday ? 'You can record again to replace today’s entry.' : 'Take 20 seconds and say how you are today: how you slept, how you feel, what’s on your mind.'}</Muted>
        {rec.available ? (
          <View style={{ gap: 10 }}>
            {rec.listening ? (
              <Button title={`Listening… ${left}s · tap to finish`} onPress={() => { if (timer.current) clearInterval(timer.current); rec.stop(); setLeft(0); }} testID="mood-stop" />
            ) : (
              <Button title="Talk for 20 seconds" onPress={startTalk} testID="mood-talk" />
            )}
            {said ? <Muted>“{said}”</Muted> : null}
          </View>
        ) : (
          <Field value={typed} onChangeText={setTyped} placeholder="How are you today?" multiline testID="mood-text" />
        )}
        {shownFlag ? (
          <View style={{ gap: 8 }}>
            <RedFlagCard flag={shownFlag} />
            {crisis ? <Muted testID="mood-not-scored">{t('safety.moodNotScored')}</Muted> : null}
          </View>
        ) : null}
        {words && !rec.listening ? <Button title={busy ? 'Saving…' : 'Save today'} onPress={save} testID="mood-save" /> : null}
        {err || rec.error ? <Muted style={{ color: c.danger }}>{err || rec.error}</Muted> : null}
      </AIGate>

      {recent.length ? (
        <Card>
          <H level={3}>Last {recent.length} days</H>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 80 }}>
            {recent.map((e) => (
              <View key={e.day} style={{ flex: 1, gap: 2, alignItems: 'center', justifyContent: 'flex-end' }}>
                <View style={{ width: '100%', height: e.mood * 14, borderRadius: 3, backgroundColor: '#61D8FE' }} />
              </View>
            ))}
          </View>
          <Muted>
            Mood average {avg(recent.map((e) => e.mood)).toFixed(1)} · Energy average {avg(recent.map((e) => e.energy)).toFixed(1)}
          </Muted>
        </Card>
      ) : (
        <EmptyState sf="face.smiling" emoji="🙂" title="No days yet" body="Your first 20 seconds starts the picture. A few weeks in, you’ll see your trend here." />
      )}

      <Text style={{ color: c.textSecondary, fontSize: 12 }}>
        Your words are turned into text on your phone and only the scores and a few words are kept. Not a mental health test. If you ever think about hurting yourself, call or text 988 now.
      </Text>
      <SafetyBar full />
      {ai.busy && busy ? null : <Link href="/tools/checkin" style={{ color: c.textSecondary, fontSize: 13 }}>Prefer tapping? Use the daily check-in.</Link>}
      <NextSteps id="mood" />
    </Screen>
  );
}

const clamp = (n: number) => Math.max(1, Math.min(5, Math.round(Number(n) || 3)));
