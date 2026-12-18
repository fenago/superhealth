import AsyncStorage from '@/lib/store';
import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { MicButton } from '@/components/mic-button';
import { Crisis988Buttons, RedFlagCard } from '@/components/red-flag-card';
import { SafetyBar } from '@/components/safety-bar';
import { SavedToRecord } from '@/components/saved-to-record';
import { Field } from '@/components/tool-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { aiReady, runAI, useAI } from '@/lib/ai';
import { dbAvailable, LOG_CAP } from '@/lib/db';
import { success, tick } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { addFacts } from '@/lib/memory';
import type { RecordState } from '@/lib/readings';
import { activeId } from '@/lib/people';
import { detectRedFlags, type RedFlag } from '@/lib/red-flags';

export const CHECKIN_KEY = 'hsl-checkins';
/** Each person's check-ins ("me" keeps the original key, so nothing saved before moves). */
export const checkinKey = (personId: string) => (personId === 'me' ? CHECKIN_KEY : `${CHECKIN_KEY}-${personId}`);
export type CheckIn = { day: string; mood: number; energy: number; pain: number; note: string; summary?: string };

const today = () => new Date().toISOString().slice(0, 10);
const SCALES: { id: 'mood' | 'energy' | 'pain'; name: MessageKey; q: MessageKey; ends: [MessageKey, MessageKey] }[] = [
  { id: 'mood', name: 'toolsa.checkinMood', q: 'toolsa.checkinMoodQ', ends: ['toolsa.checkinMoodLow', 'toolsa.checkinMoodHigh'] },
  { id: 'energy', name: 'toolsa.checkinEnergy', q: 'toolsa.checkinEnergyQ', ends: ['toolsa.checkinEnergyLow', 'toolsa.checkinEnergyHigh'] },
  { id: 'pain', name: 'toolsa.checkinPain', q: 'toolsa.checkinPainQ', ends: ['toolsa.checkinPainLow', 'toolsa.checkinPainHigh'] },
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
  const [done, setDone] = useState(false);
  const t = useT();
  /** Set when today's note had crisis or emergency words: the card stays and the note isn't sent to the AI. */
  const [flagged, setFlagged] = useState<RedFlag | null>(null);
  // Checked by code as they type or talk, so the card shows right away.
  const liveFlag = useMemo(() => detectRedFlags(note), [note]);
  const [rec, setRec] = useState<RecordState>(null);
  // Kept in the health record (the entries table: My Care, "Evening check-ins").
  const keep = (list: CheckIn[]) =>
    AsyncStorage.setItem(checkinKey(activeId()), JSON.stringify(list)).then(
      () => (setRec(dbAvailable ? 'saved' : null), true),
      () => (setRec('failed'), false),
    );

  useEffect(() => {
    AsyncStorage.getItem(checkinKey(activeId())).then((s) => {
      const list: CheckIn[] = s ? JSON.parse(s) : [];
      setHistory(list);
      const t = list.find((x) => x.day === today());
      if (t) setSaved(t);
    });
  }, []);

  const save = async () => {
    if (!v.mood && !note.trim()) return;
    const entry: CheckIn = { day: today(), ...v, note: note.trim() };
    const flag = detectRedFlags(note);
    if (flag.level) {
      // Keep the taps and the note on this phone. No AI summary, no saved "fact", no celebration.
      const list = [...history.filter((x) => x.day !== entry.day), entry].slice(-LOG_CAP);
      await keep(list);
      setHistory(list);
      setFlagged(flag);
      setSaved(entry);
      return;
    }
    if (aiReady(ai) && note.trim()) {
      entry.summary = (
        await runAI([{ type: 'text', text: `Someone wrote this end-of-day health note: "${note.trim()}". Mood ${v.mood || '?'} of 5, energy ${v.energy || '?'} of 5, pain ${v.pain || '?'} of 5. In one short sentence, note anything health-related worth remembering (symptoms, sleep, what helped). If nothing, reply "nothing".` }]).catch(() => '')
      ).trim();
    }
    const list = [...history.filter((x) => x.day !== entry.day), entry].slice(-LOG_CAP);
    if (!(await keep(list))) return;
    const fact = entry.summary && !/^nothing/i.test(entry.summary) ? entry.summary : entry.pain >= 4 ? `Pain ${entry.pain}/5 on ${entry.day}` : '';
    if (fact) await addFacts([{ kind: entry.pain >= 3 ? 'symptom' : 'life', text: `${entry.day}: ${fact}` }], 'you');
    setHistory(list);
    setSaved(entry);
    setDone(true);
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
        {flagged ? (
          <View style={{ gap: 8 }}>
            <RedFlagCard flag={flagged} />
            <Muted testID="checkin-not-sent">{t('safety.checkinNotSent')}</Muted>
          </View>
        ) : null}
        <Card>
          <Text style={{ color: c.text, fontSize: 22, fontWeight: '700' }}>{t('toolsa.checkinDoneTitle')}</Text>
          {saved.summary && !/^nothing/i.test(saved.summary) ? <Muted>{t('toolsa.checkinRemembered', { summary: saved.summary })}</Muted> : <Muted>{t('toolsa.checkinSeeYou')}</Muted>}
          <SavedToRecord state={rec} testID="checkin-saved" />
        </Card>
        {week.length > 1 ? (
          <Card>
            <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>{t('toolsa.checkinLastDays', { n: week.length })}</Text>
            <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
              {SCALES.map((s) => (
                <View key={s.id} style={{ alignItems: 'center' }}>
                  <Text style={{ color: c.text, fontSize: 28, fontWeight: '700' }}>{avg(s.id)}</Text>
                  <Muted>{t(s.name)}</Muted>
                </View>
              ))}
            </View>
          </Card>
        ) : null}
        <Button
          title={t('toolsa.checkinChange')}
          variant="ghost"
          onPress={() => {
            setFlagged(null);
            setSaved(null);
          }}
        />
        <SafetyBar />
        <NextSteps id="checkin" />
        <DoneForToday visible={done} days={history.map((x) => x.day)} onClose={() => setDone(false)} />
      </Screen>
    );

  return (
    <Screen noTopInset>
      <Muted>{t('toolsa.checkinIntro')}</Muted>
      {SCALES.map((s) => (
        <Card key={s.id}>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: '700' }}>{t(s.q)}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Pressable
                key={n}
                accessibilityRole="button"
                accessibilityLabel={t('toolsa.checkinScaleA11y', { name: t(s.name), n })}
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
            <Muted>{t(s.ends[0])}</Muted>
            <Muted>{t(s.ends[1])}</Muted>
          </View>
        </Card>
      ))}
      <Card>
        <Text style={{ color: c.text, fontSize: 18, fontWeight: '700' }}>{t('toolsa.checkinAnythingElse')}</Text>
        {/* The live card below handles emergency or crisis words, so the mic doesn't need its own alert. */}
        <MicButton lang={lang} onRedFlag={() => {}} onText={(said) => setNote((n) => (n ? n + ' ' : '') + said)} />
        <Field placeholder={t('toolsa.checkinNotePlaceholder')} value={note} onChangeText={setNote} multiline />
      </Card>
      {liveFlag.level ? (
        <RedFlagCard flag={liveFlag} />
      ) : v.mood === 1 ? (
        <Card testID="checkin-low-day">
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('safety.lowDay')}</Text>
          <Crisis988Buttons />
        </Card>
      ) : null}
      <Button title={ai.busy ? t('toolsa.saving') : t('toolsa.checkinSave')} onPress={save} />
      {rec === 'failed' ? <SavedToRecord state={rec} testID="checkin-save-failed" /> : null}
      <NextSteps id="checkin" />
    </Screen>
  );
}

/** Local ISO date (yyyy-mm-dd) n days before today, matching how today() stores days. */
const dayAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/** A calm full-screen "Done for today" moment: the last 7 days as dots and an Ok pill. */
function DoneForToday({ visible, days, onClose }: { visible: boolean; days: string[]; onClose: () => void }) {
  const t = useT();
  const have = new Set(days);
  const week = [6, 5, 4, 3, 2, 1, 0].map((n) => {
    const d = dayAgo(n);
    return { d, on: have.has(d), label: new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { weekday: 'narrow' }), today: n === 0 };
  });
  const count = week.filter((w) => w.on).length;
  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View testID="checkin-done" style={{ flex: 1, backgroundColor: '#544AE9', alignItems: 'center', justifyContent: 'center', padding: 32, gap: 18 }}>
        <Text style={{ fontSize: 56 }}>🌙</Text>
        <Text accessibilityRole="header" style={{ color: '#FFFFFF', fontSize: 30, fontWeight: '800', textAlign: 'center' }}>
          {t('toolsa.checkinDoneForToday')}
        </Text>
        <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 17, textAlign: 'center' }}>
          {count >= 7 ? t('toolsa.checkinFullWeek') : t('toolsa.checkinCountDays', { n: count })}
        </Text>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }} accessible accessibilityLabel={t('toolsa.checkinCountA11y', { n: count })}>
          {week.map((w) => (
            <View key={w.d} style={{ alignItems: 'center', gap: 6 }}>
              <View
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  backgroundColor: w.on ? '#61D8FE' : 'transparent',
                  borderWidth: 2,
                  borderColor: w.on ? '#61D8FE' : w.today ? '#FF5CAD' : 'rgba(255,255,255,0.4)',
                }}
              />
              <Text style={{ color: 'rgba(255,255,255,0.8)', fontSize: 12, fontWeight: w.today ? '800' : '500' }}>{w.label}</Text>
            </View>
          ))}
        </View>
        <Pressable
          testID="checkin-done-ok"
          accessibilityRole="button"
          onPress={onClose}
          style={({ pressed }) => ({ marginTop: 18, borderWidth: 1.5, borderColor: '#FFFFFF', borderRadius: 999, paddingHorizontal: 44, paddingVertical: 12, opacity: pressed ? 0.7 : 1 })}>
          <Text style={{ color: '#FFFFFF', fontSize: 17, fontWeight: '700' }}>{t('toolsa.ok')}</Text>
        </Pressable>
      </View>
    </Modal>
  );
}
