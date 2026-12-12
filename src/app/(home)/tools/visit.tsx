import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate } from '@/components/ai-ui';
import { Bullets, Field, LetterCard, langLine, useAIJson } from '@/components/tool-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { listContext, runAI } from '@/lib/ai';
import { ingest } from '@/lib/graph';
import { track } from '@/lib/progress';
import { addFacts, applyProfile } from '@/lib/memory';
import { celebrate } from '@/lib/wins';
import { useLang } from '@/lib/i18n';
import { fullAppNote } from '@/lib/native';
import { addReminder, askPermission, supported } from '@/lib/reminders';
import { useTranscriber } from '@/lib/voice';

type Summary = {
  reason?: string;
  diagnosis?: string[];
  medicines?: { name: string; change: string; how?: string }[];
  tests?: string[];
  follow_up?: { what: string; when_days?: number }[];
  warning_signs?: string[];
  questions_left?: string[];
  plain?: string;
};

const KEY = 'hsl-visits';
type Saved = { date: number; summary: Summary };

/** Record a doctor visit as text on the phone, then turn it into a clear summary with to-dos. */
export default function Visit() {
  const c = useTheme();
  const { lang } = useLang();
  const tr = useTranscriber(lang);
  const params = useLocalSearchParams<{ text?: string }>();
  const [other, setOther] = useState('');
  const [otherBusy, setOtherBusy] = useState(false);
  const [savedMem, setSavedMem] = useState(false);
  const ai = useAIJson<Summary>();
  const [ok, setOk] = useState(false);
  const [past, setPast] = useState<Saved[]>([]);
  const [remDone, setRemDone] = useState(false);
  const okShown = ok || !!params.text;

  useEffect(() => {
    AsyncStorage.getItem(KEY).then((s) => setPast(s ? JSON.parse(s) : []));
  }, []);
  useEffect(() => {
    if (params.text) {
      tr.setText(params.text);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.text]);

  /** Put what the doctor said into health memory and the knowledge graph. */
  const remember = async (x: Summary, transcript: string) => {
    const newMeds = (x.medicines ?? []).filter((m) => m.change !== 'stop').map((m) => m.name);
    if (newMeds.length) await applyProfile({ meds: newMeds });
    await addFacts(
      [
        ...(x.diagnosis ?? []).map((d) => ({ kind: 'condition', text: `${d} (doctor visit ${new Date().toLocaleDateString()})` })),
        ...(x.medicines ?? []).map((m) => ({ kind: 'med', text: `${m.name}: ${m.change}${m.how ? ', ' + m.how : ''}` })),
        ...(x.follow_up ?? []).map((f) => ({ kind: 'care', text: `Follow-up: ${f.what}${f.when_days ? ` in ${f.when_days} days` : ''}` })),
      ],
      'ai',
    );
    ingest(`${x.plain ?? ''}\n\nTranscript:\n${transcript}`, 'doctor visit', `Visit on ${new Date().toLocaleDateString()}`);
    setSavedMem(true);
    track('visit');
    celebrate('Visit saved to your health memory', '🗓️');
  };

  const translateSummary = async (to: string) => {
    if (!ai.data) return;
    setOtherBusy(true);
    setOther('');
    try {
      const out = await runAI(
        [{ type: 'text', text: `Translate this doctor visit summary into ${to}. Keep medicine names, doses and numbers exactly. Plain words. Reply with only the translation.\n\n${asText(ai.data)}` }],
        (so) => setOther(so),
        undefined,
        undefined,
        { tools: false },
      );
      setOther(out);
    } finally {
      setOtherBusy(false);
    }
  };

  const summarize = async () => {
    const ctx = await listContext();
    const s = await ai.run(
      [
        {
          type: 'text',
          text: `Below is a transcript of a patient's doctor visit (speakers are not labeled; there may be mistakes).
Patient background: ${ctx || 'not given'}
Reply with ONLY JSON:
{"reason": why the visit happened, "diagnosis":[what the doctor said is going on], "medicines":[{"name":..., "change":"new"|"stop"|"dose change"|"keep", "how": how to take it, as the doctor said}],
 "tests":[tests or referrals ordered], "follow_up":[{"what":..., "when_days": number of days from today or null}], "warning_signs":[signs the doctor said to watch for or go to the ER],
 "questions_left":[things that sounded unclear that the patient should call and ask], "plain": 3 sentence summary in plain words}
Only include what was actually said. ${langLine(lang)}
Transcript:
${tr.text}`,
        },
      ],
      (d) => !!(d.plain || d.diagnosis?.length),
      'Couldn’t make a summary. Is there enough of the visit in the text?',
    );
    if (s) {
      const next = [{ date: Date.now(), summary: s }, ...past].slice(0, 20);
      setPast(next);
      AsyncStorage.setItem(KEY, JSON.stringify(next));
      remember(s, tr.text).catch(() => {});
    }
  };

  const remind = async () => {
    const f = ai.data?.follow_up?.filter((x) => x.when_days) ?? [];
    if (!supported || !(await askPermission())) return;
    for (const x of f) {
      const d = new Date(Date.now() + (x.when_days! - 1) * 86_400_000);
      d.setHours(10, 0, 0, 0);
      await addReminder({ title: `From your visit: ${x.what}`, repeat: 'once', hour: 10, minute: 0, date: d.getTime() });
    }
    setRemDone(true);
  };

  const s = ai.data;
  const asText = (x: Summary) =>
    [
      `Visit summary — ${new Date().toLocaleDateString()}`,
      x.plain,
      x.diagnosis?.length ? 'What’s going on:\n- ' + x.diagnosis.join('\n- ') : '',
      x.medicines?.length ? 'Medicines:\n- ' + x.medicines.map((m) => `${m.name} (${m.change})${m.how ? ': ' + m.how : ''}`).join('\n- ') : '',
      x.tests?.length ? 'Tests and referrals:\n- ' + x.tests.join('\n- ') : '',
      x.follow_up?.length ? 'Follow-up:\n- ' + x.follow_up.map((f) => f.what + (f.when_days ? ` (in ${f.when_days} days)` : '')).join('\n- ') : '',
      x.warning_signs?.length ? 'Watch for:\n- ' + x.warning_signs.join('\n- ') : '',
      x.questions_left?.length ? 'Questions to ask:\n- ' + x.questions_left.join('\n- ') : '',
    ]
      .filter(Boolean)
      .join('\n\n');

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>It’s hard to remember everything the doctor says. Turn this on during your visit. Your phone writes down what’s said (nothing is recorded as audio or sent anywhere), and then Super Health makes a clear summary with your to-dos.</Muted>
        <Card style={{ borderColor: c.danger }}>
          <Text style={{ color: c.text, fontWeight: '800' }}>Ask first</Text>
          <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 20 }}>
            Always ask the doctor “Is it okay if my phone takes notes?” before you start. In some states, including Florida and California, recording a conversation without everyone’s OK is against the law.
          </Text>
          <Button title={okShown ? 'The doctor said yes ✓' : 'The doctor said yes'} variant="ghost" onPress={() => setOk(true)} />
        </Card>
        {!tr.available ? <Muted>{fullAppNote}</Muted> : null}
        {okShown && tr.available ? (
          <Card>
            <Button title={tr.listening ? '⏹ Stop taking notes' : '🎙️ Start taking notes'} variant={tr.listening ? 'danger' : 'primary'} onPress={tr.listening ? tr.stop : () => tr.start()} testID="visit-rec" />
            {tr.listening ? <Muted>Listening… keep the phone face up between you and the doctor.</Muted> : null}
            {tr.error ? <Muted style={{ color: c.danger }}>{tr.error}</Muted> : null}
          </Card>
        ) : null}
        <Card>
          <Text style={{ color: c.text, fontWeight: '800' }}>Notes</Text>
          <Field value={tr.text + (tr.partial ? ' ' + tr.partial : '')} onChangeText={tr.setText} multiline placeholder="The words from your visit show up here. You can also type or paste notes." style={{ minHeight: 160 }} />
          <Button title={ai.busy ? 'Summarizing…' : 'Make my summary'} onPress={summarize} />
        </Card>
        {ai.busy ? <AIAnswer text="Summarizing your visit…" busy /> : null}
        {ai.err ? <Muted style={{ color: c.danger }}>{ai.err}</Muted> : null}
        {s ? (
          <Card testID="visit-result">
            {s.plain ? <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>{s.plain}</Text> : null}
            <Bullets title="What’s going on" items={s.diagnosis} />
            <Bullets title="Medicines" items={s.medicines?.map((m) => `${m.name}: ${m.change}${m.how ? '. ' + m.how : ''}`)} />
            <Bullets title="Tests and referrals" items={s.tests} />
            <Bullets title="Follow-up" items={s.follow_up?.map((f) => f.what + (f.when_days ? ` (in ${f.when_days} days)` : ''))} />
            <Bullets title="Watch for" items={s.warning_signs} color={c.danger} />
            <Bullets title="Call and ask" items={s.questions_left} />
            {s.follow_up?.some((f) => f.when_days) ? <Button title={remDone ? 'Reminders set ✓' : 'Set reminders for my follow-ups'} variant="ghost" onPress={remind} /> : null}
          </Card>
        ) : null}
        {s ? (
          <Card>
            <Text style={{ color: c.text, fontWeight: '800' }}>{savedMem ? '🧠 Saved to your health memory ✓' : 'Saving to your health memory…'}</Text>
            <Muted>New medicines, what the doctor found and your follow-ups are now in your health memory, so the AI helper and Heads up can remind you.</Muted>
            <Text style={{ color: c.text, fontWeight: '800', marginTop: 6 }}>Summary in another language</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {['Spanish', 'English', 'Haitian Creole', 'Portuguese', 'Vietnamese', 'Chinese'].map((l) => (
                <Button key={l} title={l} variant="ghost" onPress={() => translateSummary(l)} />
              ))}
            </View>
            {otherBusy && !other ? <Muted>Translating…</Muted> : null}
          </Card>
        ) : null}
        {other ? <LetterCard title="Translated summary" text={other} note="✨ AI translation. Check doses and dates with the office." /> : null}
        {s ? <LetterCard title="Visit summary" text={asText(s)} note="✨ AI summary. If anything doesn’t match what you remember, call the office." /> : null}
        {past.length > 1 ? (
          <Card>
            <Text style={{ color: c.text, fontWeight: '800' }}>Earlier visits</Text>
            {past.slice(1).map((p) => (
              <View key={p.date} style={{ gap: 2 }}>
                <Text style={{ color: c.text, fontWeight: '700' }}>{new Date(p.date).toLocaleDateString()}</Text>
                <Muted>{p.summary.plain}</Muted>
              </View>
            ))}
          </Card>
        ) : null}
      </AIGate>
      <NextSteps id="visit" />
    </Screen>
  );
}
