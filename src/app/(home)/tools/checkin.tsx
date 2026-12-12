import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { MicButton } from '@/components/mic-button';
import { Field } from '@/components/tool-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { aiReady, runAI, useAI } from '@/lib/ai';
import { success, tick } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { addFacts } from '@/lib/memory';

export const CHECKIN_KEY = 'hsl-checkins';
export type CheckIn = { day: string; mood: number; energy: number; pain: number; note: string; summary?: string };

const today = () => new Date().toISOString().slice(0, 10);
const SCALES: { id: 'mood' | 'energy' | 'pain'; q: string; ends: [string, string] }[] = [
  { id: 'mood', q: 'How was your mood?', ends: ['Low', 'Great'] },
  { id: 'energy', q: 'Your energy?', ends: ['Tired', 'Lots'] },
  { id: 'pain', q: 'Any pain?', ends: ['None', 'A lot'] },
];

/** Ten seconds at the end of the day: three taps and a sentence. Builds a picture over weeks. */
export default function CheckInScreen() {
  const c = useTheme();
  const ai = useAI();
  const { lang } = useLang();
  const [v, setV] = useState({ mood: 0, energy: 0, pain: 0 });
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState<CheckIn | null>(null);
  const [history, setHistory] = useState<CheckIn[]>([]);

  useEffect(() => {
    AsyncStorage.getItem(CHECKIN_KEY).then((s) => {
      const list: CheckIn[] = s ? JSON.parse(s) : [];
      setHistory(list);
      const t = list.find((x) => x.day === today());
      if (t) setSaved(t);
    });
  }, []);

  const save = async () => {
    if (!v.mood && !note.trim()) return;
    const entry: CheckIn = { day: today(), ...v, note: note.trim() };
    if (aiReady(ai) && note.trim()) {
      entry.summary = (
        await runAI([{ type: 'text', text: `Someone wrote this end-of-day health note: "${note.trim()}". Mood ${v.mood || '?'} of 5, energy ${v.energy || '?'} of 5, pain ${v.pain || '?'} of 5. In one short sentence, note anything health-related worth remembering (symptoms, sleep, what helped). If nothing, reply "nothing".` }]).catch(() => '')
      ).trim();
    }
    const list = [...history.filter((x) => x.day !== entry.day), entry].slice(-120);
    await AsyncStorage.setItem(CHECKIN_KEY, JSON.stringify(list));
    const fact = entry.summary && !/^nothing/i.test(entry.summary) ? entry.summary : entry.pain >= 4 ? `Pain ${entry.pain}/5 on ${entry.day}` : '';
    if (fact) await addFacts([{ kind: entry.pain >= 3 ? 'symptom' : 'life', text: `${entry.day}: ${fact}` }], 'you');
    setHistory(list);
    setSaved(entry);
    success();
  };

  const week = history.slice(-7);
  const avg = (k: 'mood' | 'energy' | 'pain') => {
    const xs = week.map((x) => x[k]).filter(Boolean);
    return xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1) : '–';
  };

  if (saved)
    return (
      <Screen noTopInset>
        <Card>
          <Text style={{ color: c.text, fontSize: 22, fontWeight: '700' }}>Checked in for today</Text>
          {saved.summary && !/^nothing/i.test(saved.summary) ? <Muted>Remembered: {saved.summary}</Muted> : <Muted>See you tomorrow evening.</Muted>}
        </Card>
        {week.length > 1 ? (
          <Card>
            <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>Your last {week.length} days</Text>
            <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
              {SCALES.map((s) => (
                <View key={s.id} style={{ alignItems: 'center' }}>
                  <Text style={{ color: c.text, fontSize: 28, fontWeight: '700' }}>{avg(s.id)}</Text>
                  <Muted>{s.id}</Muted>
                </View>
              ))}
            </View>
          </Card>
        ) : null}
        <Button title="Change today’s check-in" variant="ghost" onPress={() => setSaved(null)} />
        <NextSteps id="checkin" />
      </Screen>
    );

  return (
    <Screen noTopInset>
      <Muted>Ten seconds. Tap how today went and say a sentence if you like. Over a few weeks you and your doctor can see patterns.</Muted>
      {SCALES.map((s) => (
        <Card key={s.id}>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: '700' }}>{s.q}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Pressable
                key={n}
                accessibilityRole="button"
                accessibilityLabel={`${s.id} ${n} of 5`}
                onPress={() => {
                  tick();
                  setV((x) => ({ ...x, [s.id]: n }));
                }}
                style={{ flex: 1, height: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: v[s.id] === n ? c.primary : c.primarySoft }}>
                <Text style={{ color: v[s.id] === n ? c.onPrimary : c.text, fontSize: 20, fontWeight: '700' }}>{n}</Text>
              </Pressable>
            ))}
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Muted>{s.ends[0]}</Muted>
            <Muted>{s.ends[1]}</Muted>
          </View>
        </Card>
      ))}
      <Card>
        <Text style={{ color: c.text, fontSize: 18, fontWeight: '700' }}>Anything else? (optional)</Text>
        <MicButton lang={lang} onText={(t) => setNote((n) => (n ? n + ' ' : '') + t)} />
        <Field placeholder="Slept badly, knee hurt after the walk…" value={note} onChangeText={setNote} multiline />
      </Card>
      <Button title={ai.busy ? 'Saving…' : 'Save today'} onPress={save} />
      <NextSteps id="checkin" />
    </Screen>
  );
}
