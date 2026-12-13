import AsyncStorage from '@/lib/store';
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
import { ANY_INPUT_LANGUAGE } from '@/lib/ai-language';
import { fmtDate } from '@/lib/format';
import { useT } from '@/i18n';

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
  const t = useT();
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
    celebrate(t('toolsc.visitCelebrate'), '🗓️');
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
${ANY_INPUT_LANGUAGE}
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
      t('toolsc.visitErr'),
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
      t('toolsc.visitSummaryHead', { date: fmtDate(new Date()) }),
      x.plain,
      x.diagnosis?.length ? t('toolsc.visitGoingOn') + ':\n- ' + x.diagnosis.join('\n- ') : '',
      x.medicines?.length ? t('toolsc.visitMeds') + ':\n- ' + x.medicines.map((m) => `${m.name} (${m.change})${m.how ? ': ' + m.how : ''}`).join('\n- ') : '',
      x.tests?.length ? t('toolsc.visitTests') + ':\n- ' + x.tests.join('\n- ') : '',
      x.follow_up?.length ? t('toolsc.visitFollow') + ':\n- ' + x.follow_up.map((f) => f.what + (f.when_days ? ' ' + t('toolsc.visitInDays', { count: f.when_days }) : '')).join('\n- ') : '',
      x.warning_signs?.length ? t('toolsc.visitWatch') + ':\n- ' + x.warning_signs.join('\n- ') : '',
      x.questions_left?.length ? t('toolsc.visitQsToAsk') + ':\n- ' + x.questions_left.join('\n- ') : '',
    ]
      .filter(Boolean)
      .join('\n\n');

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>{t('toolsc.visitIntro')}</Muted>
        <Card style={{ borderColor: c.danger }}>
          <Text style={{ color: c.text, fontWeight: '800' }}>{t('toolsc.visitAskFirst')}</Text>
          <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 20 }}>
            {t('toolsc.visitAskBody')}
          </Text>
          <Button title={okShown ? t('toolsc.visitYesDone') : t('toolsc.visitYes')} variant="ghost" onPress={() => setOk(true)} />
        </Card>
        {!tr.available ? <Muted>{fullAppNote}</Muted> : null}
        {okShown && tr.available ? (
          <Card>
            <Button title={tr.listening ? t('toolsc.visitStop') : t('toolsc.visitStart')} variant={tr.listening ? 'danger' : 'primary'} onPress={tr.listening ? tr.stop : () => tr.start()} testID="visit-rec" />
            {tr.listening ? <Muted>{t('toolsc.visitListening')}</Muted> : null}
            {tr.error ? <Muted style={{ color: c.danger }}>{tr.error}</Muted> : null}
          </Card>
        ) : null}
        <Card>
          <Text style={{ color: c.text, fontWeight: '800' }}>{t('toolsc.visitNotes')}</Text>
          <Field value={tr.text + (tr.partial ? ' ' + tr.partial : '')} onChangeText={tr.setText} multiline placeholder={t('toolsc.visitNotesPh')} style={{ minHeight: 160 }} />
          <Button title={ai.busy ? t('toolsc.visitSummarizing') : t('toolsc.visitMake')} onPress={summarize} />
        </Card>
        {ai.busy ? <AIAnswer text={t('toolsc.visitSummarizingVisit')} busy /> : null}
        {ai.err ? <Muted style={{ color: c.danger }}>{ai.err}</Muted> : null}
        {s ? (
          <Card testID="visit-result">
            {s.plain ? <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>{s.plain}</Text> : null}
            <Bullets title={t('toolsc.visitGoingOn')} items={s.diagnosis} />
            <Bullets title={t('toolsc.visitMeds')} items={s.medicines?.map((m) => `${m.name}: ${m.change}${m.how ? '. ' + m.how : ''}`)} />
            <Bullets title={t('toolsc.visitTests')} items={s.tests} />
            <Bullets title={t('toolsc.visitFollow')} items={s.follow_up?.map((f) => f.what + (f.when_days ? ' ' + t('toolsc.visitInDays', { count: f.when_days }) : ''))} />
            <Bullets title={t('toolsc.visitWatch')} items={s.warning_signs} color={c.danger} />
            <Bullets title={t('toolsc.visitCallAsk')} items={s.questions_left} />
            {s.follow_up?.some((f) => f.when_days) ? <Button title={remDone ? t('toolsc.visitRemDone') : t('toolsc.visitRem')} variant="ghost" onPress={remind} /> : null}
          </Card>
        ) : null}
        {s ? (
          <Card>
            <Text style={{ color: c.text, fontWeight: '800' }}>{savedMem ? t('toolsc.visitSavedMem') : t('toolsc.visitSavingMem')}</Text>
            <Muted>{t('toolsc.visitMemBody')}</Muted>
            <Text style={{ color: c.text, fontWeight: '800', marginTop: 6 }}>{t('toolsc.visitOtherLang')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {['Spanish', 'English', 'Haitian Creole', 'Portuguese', 'Vietnamese', 'Chinese'].map((l) => (
                <Button key={l} title={l} variant="ghost" onPress={() => translateSummary(l)} />
              ))}
            </View>
            {otherBusy && !other ? <Muted>{t('toolsc.visitTranslating')}</Muted> : null}
          </Card>
        ) : null}
        {other ? <LetterCard title={t('toolsc.visitTranslated')} text={other} note={t('toolsc.visitTranslatedNote')} /> : null}
        {s ? <LetterCard title={t('toolsc.visitSummary')} text={asText(s)} note={t('toolsc.visitSummaryNote')} /> : null}
        {past.length > 1 ? (
          <Card>
            <Text style={{ color: c.text, fontWeight: '800' }}>{t('toolsc.visitEarlier')}</Text>
            {past.slice(1).map((p) => (
              <View key={p.date} style={{ gap: 2 }}>
                <Text style={{ color: c.text, fontWeight: '700' }}>{fmtDate(p.date)}</Text>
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
