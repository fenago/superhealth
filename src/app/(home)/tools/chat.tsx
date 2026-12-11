import type React from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';

import { AIAnswer, AIGate } from '@/components/ai-ui';
import { GlassButton } from '@/components/glass';
import { MicButton } from '@/components/mic-button';
import { Chip, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { DEVICE_MODELS, listContext, runAI, useAI, usingCloud } from '@/lib/ai';
import { chatSystem, currentPersona, usePersona } from '@/lib/persona';
import { usePeople } from '@/lib/people';
import { useLang } from '@/lib/i18n';

const STARTERS = ['Help me write a text to my landlord', 'Give me a cheap dinner idea', 'Explain how a deductible works', 'Tell me something interesting'];

type Msg = { role: 'me' | 'ai'; text: string };

/** Open-ended chat with the AI helper, about anything. The health profile is added only if the person turns it on. */
export default function Chat({ asTab }: { asTab?: boolean } = {}) {
  const c = useTheme();
  const ai = useAI();
  const { lang } = useLang();
  const params = useLocalSearchParams<{ q?: string; profile?: string }>();
  const { people, active } = usePeople();
  const person = people.find((p) => p.id === active)!;
  const persona = currentPersona(usePersona());
  const [useProfile, setUseProfile] = useState(params.profile === '1');
  const [q, setQ] = useState(params.q ?? '');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [live, setLive] = useState('');
  const [err, setErr] = useState('');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const engineName = usingCloud(ai) ? ai.engine : (DEVICE_MODELS.find((m) => m.id === ai.deviceModel)?.name ?? 'Gemma');

  const send = async (text: string) => {
    const t = text.trim();
    if (!t || ai.busy) return;
    setQ('');
    setErr('');
    const history = msgs
      .slice(-10)
      .map((m) => `${m.role === 'me' ? 'Person' : 'Assistant'}: ${m.text}`)
      .join('\n');
    setMsgs((m) => [...m, { role: 'me', text: t }]);
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    try {
      const ctx = useProfile
        ? `Private health profile${person.id === 'me' ? ' of the person chatting' : ` of ${person.name} (the person chatting is asking about them)`}, from their Super Health list. Use it when it helps; it is education, not a diagnosis: ${await listContext()}\n\n`
        : '';
      const prompt = ctx + (history ? `Conversation so far:\n${history}\n\nPerson: ${t}` : t);
      const out = await runAI([{ type: 'text', text: prompt }], setLive, undefined, chatSystem());
      setMsgs((m) => [...m, { role: 'ai', text: out }]);
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong.');
    } finally {
      setLive('');
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    }
  };

  return (
    <Screen noTopInset={!asTab} scrollRef={scroll}>
      <AIGate>
        {msgs.length === 0 ? (
          <View style={{ gap: 10 }}>
            <Text style={[Type.title2, { color: c.text }]}>What’s on your mind?</Text>
            <Muted>Talk about anything. Ask a question, get help writing something, or just chat.</Muted>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {STARTERS.map((s) => (
                <Chip key={s} label={s} onPress={() => send(s)} />
              ))}
            </View>
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>
              Use {person.id === 'me' ? 'my' : `${person.name}’s`} health profile
            </Text>
            <Text style={[Type.footnote, { color: c.textSecondary }]}>
              {useProfile
                ? usingCloud(ai)
                  ? 'On. A short summary of the profile is sent to Google with each message.'
                  : 'On. The AI sees a short summary of the profile. It stays on this phone.'
                : 'Off. Turn on to ask things like “What should I focus on first?”'}
            </Text>
          </View>
          <Switch testID="chat-profile" value={useProfile} onValueChange={setUseProfile} trackColor={{ true: c.primary }} />
        </View>
        {msgs.map((m, i) =>
          m.role === 'me' ? (
            <View key={i} style={{ alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: c.primary, borderRadius: Radius.card, borderBottomRightRadius: 6, paddingVertical: 10, paddingHorizontal: 14 }}>
              <Text style={[Type.body, { color: c.onPrimary }]}>{m.text}</Text>
            </View>
          ) : (
            <AIAnswer key={i} text={m.text} />
          ),
        )}
        {ai.busy ? <AIAnswer text={live} busy /> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <TextInput
            testID="chat-input"
            value={q}
            onChangeText={setQ}
            placeholder="Message"
            placeholderTextColor={c.textSecondary}
            multiline
            style={{
              flex: 1,
              minWidth: 0,
              borderWidth: 0.5,
              borderColor: c.glassStroke,
              borderRadius: Radius.card,
              paddingHorizontal: 16,
              paddingVertical: 12,
              color: c.text,
              backgroundColor: c.glassFill,
              fontSize: 16,
              maxHeight: 140,
            }}
          />
          <MicButton lang={lang} onText={(t) => setQ((p) => (p ? `${p} ${t}` : t))} />
        </View>
        <GlassButton testID="chat-send" title={ai.busy ? 'Thinking…' : 'Send'} icon="arrow.up" loading={ai.busy} onPress={() => send(q)} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          {msgs.length ? (
            <Pressable accessibilityRole="button" onPress={() => setMsgs([])} hitSlop={8}>
              <Text style={{ color: c.link, fontWeight: '700' }}>New chat</Text>
            </Pressable>
          ) : (
            <View />
          )}
          <Pressable accessibilityRole="button" onPress={() => router.push('/tools/ai-settings')} hitSlop={8}>
            <Text style={{ color: c.textSecondary, fontSize: 13 }}>Using {engineName} · Change ›</Text>
          </Pressable>
        </View>
        <View style={{ alignItems: 'center' }}>
          <Pressable accessibilityRole="button" onPress={() => router.push('/tools/persona' as never)} hitSlop={8}>
            <Text style={{ color: c.link, fontSize: 13, fontWeight: '600' }}>Personality: {persona.name} · Change ›</Text>
          </Pressable>
        </View>
        <Muted style={{ fontSize: 12.5, textAlign: 'center' }}>AI can make mistakes. In an emergency, call 911. Crisis line: 988.</Muted>
      </AIGate>
    </Screen>
  );
}
