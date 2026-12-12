import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Share, Switch, Text, View } from 'react-native';

import { AIAnswer, AIGate } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { Field } from '@/components/tool-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { parseJSON, runAI, useAI } from '@/lib/ai';
import { success } from '@/lib/haptics';
import { memoryContext } from '@/lib/memory';
import { askPermission } from '@/lib/reminders';
import { calendarAllowed, calendarSupported, loadQuestions, saveQuestions, setVisitPrep, upcomingVisits, visitPrepOn, type Appt } from '@/lib/visit-prep';

const fmt = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Spot doctor visits on the calendar and walk in prepared. */
export default function VisitPrep() {
  const c = useTheme();
  const ai = useAI();
  const params = useLocalSearchParams<{ id?: string }>();
  const [on, setOn] = useState(false);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [visits, setVisits] = useState<Appt[] | null>(null);
  const [pick, setPick] = useState<Appt | null>(null);
  const [manual, setManual] = useState('');
  const [qs, setQs] = useState<Record<string, string[]>>({});
  const [raw, setRaw] = useState('');
  const [err, setErr] = useState('');
  const [extra, setExtra] = useState('');

  const load = async () => {
    const ok = await calendarAllowed();
    setAllowed(ok);
    const v = ok ? await upcomingVisits(30) : [];
    setVisits(v);
    setQs(await loadQuestions());
    if (params.id) setPick(v.find((x) => x.id === params.id) ?? null);
  };
  useEffect(() => {
    visitPrepOn().then(setOn);
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connect = async () => {
    if (!(await calendarAllowed(true))) return setAllowed(false);
    await askPermission();
    setOn(true);
    await setVisitPrep(true);
    load();
    success();
  };

  const key = pick?.id ?? 'manual';
  const title = pick?.title ?? manual;

  const prepare = async () => {
    setErr('');
    setRaw('');
    const ctx = await memoryContext();
    const prompt = `Help me prepare for this doctor visit: "${title}"${pick ? ` on ${fmt(pick.start)}` : ''}.
What I want to bring up: ${extra || 'nothing specific'}.
What Super Health knows about me:
${ctx}
Write the 5 most useful questions for me to ask, in plain words, most important first. Include one about my medicines if I take any, and one about cost or coverage if it might matter.
Reply with ONLY JSON: {"questions": ["...", "..."], "bring": ["things to bring"]}`;
    try {
      const out = await runAI([{ type: 'text', text: prompt }], setRaw);
      const j = parseJSON<{ questions?: string[]; bring?: string[] }>(out);
      if (!j?.questions?.length) return setErr('Couldn’t make the list. Try again.');
      const list = [...j.questions, ...(j.bring?.length ? ['Bring: ' + j.bring.join(', ')] : [])];
      await saveQuestions(key, list);
      setQs((q) => ({ ...q, [key]: list }));
      success();
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong.');
    }
  };

  const list = qs[key];

  return (
    <Screen noTopInset>
      <Muted>Super Health finds doctor visits on your calendar. The night before, it helps you get your questions ready. When the visit starts, it offers to take notes.</Muted>

      {calendarSupported ? (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <Text style={{ color: c.text, fontSize: 18, fontWeight: '700', flexShrink: 1 }}>Visit reminders from my calendar</Text>
            <Switch value={on && !!allowed} onValueChange={(v) => void (v ? connect() : (setOn(false), setVisitPrep(false)))} />
          </View>
          <Muted>{allowed === false ? 'Calendar access is off. Turn it on to find visits automatically, or type one below.' : 'Your calendar is read on this phone only.'}</Muted>
        </Card>
      ) : null}

      {visits?.length ? (
        <Card>
          <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>Coming up</Text>
          {visits.map((v) => (
            <View key={v.id} style={{ gap: 4, paddingVertical: 6 }}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{v.title}</Text>
              <Muted>
                {fmt(v.start)}
                {v.location ? ` · ${v.location}` : ''}
              </Muted>
              <Button title={qs[v.id] ? 'See my questions' : 'Prepare'} variant={pick?.id === v.id ? 'primary' : 'ghost'} onPress={() => setPick(v)} />
            </View>
          ))}
        </Card>
      ) : visits && allowed ? (
        <Muted>No doctor visits found on your calendar in the next 30 days.</Muted>
      ) : null}

      {!pick ? <Field placeholder="Or type the visit, like “Heart doctor Tuesday”" value={manual} onChangeText={setManual} /> : null}

      {pick || manual.trim() ? (
        <AIGate>
          <Card>
            <Text style={{ color: c.text, fontSize: 18, fontWeight: '700' }}>{title}</Text>
            {pick ? <Muted>{fmt(pick.start)}</Muted> : null}
            <Field placeholder="Anything you want to bring up? (optional)" value={extra} onChangeText={setExtra} multiline />
            <Button title={list ? 'Make a new list' : 'Make my question list'} onPress={prepare} />
            {ai.busy && !list ? <AIAnswer text={raw ? 'Thinking about your visit…' : ''} busy /> : null}
            {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
            {list?.map((q, i) => (
              <Text key={i} style={{ color: c.text, fontSize: 16.5, lineHeight: 23 }}>
                {i + 1}. {q}
              </Text>
            ))}
            {list ? (
              <>
                <Button title="Share or print the list" variant="ghost" onPress={() => Share.share({ message: `Questions for ${title}:\n` + list.map((q, i) => `${i + 1}. ${q}`).join('\n') })} />
                <Button title="Start the visit notetaker" variant="ghost" onPress={() => router.push('/tools/visit')} />
              </>
            ) : null}
          </Card>
        </AIGate>
      ) : null}
      <NextSteps id="visitprep" />
    </Screen>
  );
}
