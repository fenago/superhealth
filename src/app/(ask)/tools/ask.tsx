import type React from 'react';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate } from '@/components/ai-ui';
import { MicButton } from '@/components/mic-button';
import { RedFlagCard } from '@/components/red-flag-card';
import { SafetyBar } from '@/components/safety-bar';
import { Button, Chip, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { listContext, runAI, useAI } from '@/lib/ai';
import { useLang } from '@/lib/i18n';
import { useT } from '@/i18n';
import { detectRedFlags, safetyNoteForAI, type RedFlag } from '@/lib/red-flags';

const STARTERS = [
  'Explain my top 5 in plain words',
  'What should I ask my doctor first?',
  'What do my lab numbers mean?',
  'I have no insurance. Where do I start?',
  'Help me plan cheap, healthy meals for a week',
];

type Msg = { role: 'me' | 'ai'; text: string; flag?: RedFlag };

/** Chat with the AI about your own list. The list summary is added as private context. */
export default function Ask() {
  const c = useTheme();
  const ai = useAI();
  const { lang } = useLang();
  const tr = useT();
  /** Emergency or crisis words heard by the mic but not sent yet. */
  const [heardFlag, setHeardFlag] = useState<RedFlag | null>(null);
  const [q, setQ] = useState('');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [live, setLive] = useState('');
  const [err, setErr] = useState('');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const send = async (text: string) => {
    const t = text.trim();
    if (!t) return;
    setQ('');
    setErr('');
    setHeardFlag(null);
    // Checked by code first, so the 911/988 card shows before (and whatever) the AI answers.
    const flag = detectRedFlags(t);
    const history = msgs
      .slice(-6)
      .map((m) => `${m.role === 'me' ? 'Person' : 'Assistant'}: ${m.text}`)
      .join('\n');
    setMsgs((m) => [...m, { role: 'me', text: t, flag: flag.level ? flag : undefined }]);
    try {
      const ctx = await listContext();
      const note = safetyNoteForAI(flag);
      const prompt = `About the person (private, from their Super Health list): ${ctx}\n${history ? `Earlier in this chat:\n${history}\n` : ''}Their question: ${t}${note ? `\n\n${note}` : ''}`;
      const out = await runAI([{ type: 'text', text: prompt }], setLive, undefined, undefined, { task: 'chat', lang });
      setMsgs((m) => [...m, { role: 'ai', text: out }]);
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong.');
    } finally {
      setLive('');
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    }
  };

  return (
    <Screen noTopInset scrollRef={scroll}>
      <AIGate>
        <Muted>
          Ask anything about your list, your numbers or how to get care. The AI knows what you entered in My list. Answers are education,
          not medical advice.
        </Muted>
        {msgs.length === 0 ? (
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {STARTERS.map((s) => (
              <Chip key={s} label={s} onPress={() => send(s)} />
            ))}
          </View>
        ) : null}
        {msgs.map((m, i) =>
          m.role === 'me' ? (
            <View key={i} style={{ gap: 10 }}>
              <View style={{ alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: c.primarySoft, borderRadius: Radius.lg, padding: 12 }}>
                <Text style={{ color: c.text, fontSize: 15.5 }}>{m.text}</Text>
              </View>
              {m.flag ? <RedFlagCard flag={m.flag} note={tr('safety.rfAnswerBelow')} /> : null}
            </View>
          ) : (
            <AIAnswer key={i} text={m.text} emergency={!!msgs[i - 1]?.flag} />
          ),
        )}
        {ai.busy ? <AIAnswer text={live} busy /> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
        {heardFlag ? <RedFlagCard flag={heardFlag} /> : null}
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <TextInput
            testID="ask-input"
            value={q}
            onChangeText={setQ}
            onSubmitEditing={() => send(q)}
            placeholder="Type your question"
            placeholderTextColor={c.textSecondary}
            multiline
            style={{ flex: 1, minWidth: 0, borderWidth: 1, borderColor: c.line, borderRadius: Radius.lg, paddingHorizontal: 14, paddingVertical: 10, color: c.text, backgroundColor: c.surface, fontSize: 15.5, maxHeight: 120 }}
          />
          <MicButton lang={lang} onRedFlag={(f) => setHeardFlag(f)} onText={(t) => setQ((p) => (p ? `${p} ${t}` : t))} />
        </View>
        <Button testID="ask-send" title={ai.busy ? 'Thinking…' : 'Ask'} onPress={() => send(q)} />
        {msgs.length ? (
          <Pressable accessibilityRole="button" onPress={() => setMsgs([])} hitSlop={8}>
            <Text style={{ color: c.link, fontWeight: '700', textAlign: 'center' }}>Start over</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" onPress={() => router.push('/tools/ai-settings')} hitSlop={8}>
          <Text style={{ color: c.textSecondary, fontSize: 13, textAlign: 'center' }}>AI settings ›</Text>
        </Pressable>
        <Muted style={{ fontSize: 13.5, textAlign: 'center' }}>{tr('safety.aiMistakes')}</Muted>
      </AIGate>
      <SafetyBar />
      <NextSteps id="ask" />
    </Screen>
  );
}
