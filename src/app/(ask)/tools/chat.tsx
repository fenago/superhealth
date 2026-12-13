import type React from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';

import { AIAnswer, AIGate } from '@/components/ai-ui';
import { GlassButton } from '@/components/glass';
import { MicButton } from '@/components/mic-button';
import { RedFlagCard } from '@/components/red-flag-card';
import { SafetyBar } from '@/components/safety-bar';
import { Chip, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { aiReady, cloudProvider, DEVICE_MODELS, runAI, useAI, usingCloud } from '@/lib/ai';
import { useChatLearning } from '@/lib/ai-learn';
import { cloudAllows } from '@/lib/consent';
import { NoticedInbox } from '@/components/noticed-inbox';
import { graphContext } from '@/lib/graph';
import { track } from '@/lib/progress';
import { describeSuggestion, parseReply, type Suggestion } from '@/lib/agent';
import type { Feature } from '@/lib/features';
import { addFacts, applyProfile, memoryContext } from '@/lib/memory';
import { chatSystem, currentPersona, usePersona } from '@/lib/persona';
import { usePeople } from '@/lib/people';
import { useLang } from '@/lib/i18n';
import { useT } from '@/i18n';
import { detectRedFlags, safetyNoteForAI, type RedFlag } from '@/lib/red-flags';

const STARTERS = ['Help me write a text to my landlord', 'Give me a cheap dinner idea', 'Explain how a deductible works', 'Tell me something interesting'];

type Msg = { role: 'me' | 'ai'; text: string; flag?: RedFlag; actions?: Feature[]; memory?: Suggestion | null; saved?: 'yes' | 'no'; checked?: string[] };

/** Open-ended chat with the AI helper, about anything. The health profile is added only if the person turns it on. */
export default function Chat({ asTab }: { asTab?: boolean } = {}) {
  const c = useTheme();
  const ai = useAI();
  const { lang } = useLang();
  const tr = useT();
  /** Emergency or crisis words heard by the mic but not sent yet. */
  const [heardFlag, setHeardFlag] = useState<RedFlag | null>(null);
  const params = useLocalSearchParams<{ q?: string; profile?: string; talk?: string }>();
  const { people, active } = usePeople();
  const person = people.find((p) => p.id === active)!;
  const persona = currentPersona(usePersona());
  const [useProfile, setUseProfile] = useState(params.profile !== '0');
  const [q, setQ] = useState('');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [live, setLive] = useState('');
  const [err, setErr] = useState('');
  const [checking, setChecking] = useState<string[]>([]);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const provider = cloudProvider(ai);
  const engineName = provider === 'superhealth' ? 'Super Health AI' : provider ? ai.engine : `Private mode (${DEVICE_MODELS.find((m) => m.id === ai.deviceModel)?.name ?? 'Gemma'})`;
  // When this chat ends, unanswered "remember this?" items and a short summary go to the "I noticed" inbox.
  const { endChat } = useChatLearning(person.id, msgs, lang);

  const remember = async (i: number, yes: boolean) => {
    const m = msgs[i];
    if (yes && m.memory) {
      if (m.memory.profile) await applyProfile(m.memory.profile);
      if (m.memory.facts.length) await addFacts(m.memory.facts, 'ai');
    }
    setMsgs((all) => all.map((x, j) => (j === i ? { ...x, saved: yes ? 'yes' : 'no' } : x)));
  };

  const send = async (text: string) => {
    const t = text.trim();
    if (!t) return;
    setQ('');
    setErr('');
    setHeardFlag(null);
    // Checked by code first, so the 911/988 card shows before (and whatever) the AI answers.
    const flag = detectRedFlags(t);
    const history = msgs
      .slice(-10)
      .slice(-6)
      .map((m) => `${m.role === 'me' ? 'Person' : 'Assistant'}: ${m.role === 'ai' ? m.text.slice(0, 500) : m.text}`)
      .join('\n');
    setMsgs((m) => [...m, { role: 'me', text: t, flag: flag.level ? flag : undefined }]);
    track('chat');
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    try {
      const ctx = useProfile
        ? `What Super Health knows (private; use it so answers fit this person, don't repeat it back unless asked):\n${await memoryContext()}\n${await graphContext(t)}\n\n`
        : '';
      const note = safetyNoteForAI(flag);
      const prompt = ctx + (history ? `Conversation so far:\n${history}\n\nPerson: ${t}` : t) + (note ? `\n\n${note}` : '');
      const checked: string[] = [];
      const out = await runAI([{ type: 'text', text: prompt }], (so) => setLive(parseReply(so).text), undefined, chatSystem(lang), {
        tools: true,
        task: 'chat',
        lang,
        onTool: (tool) => {
          if (!checked.includes(tool.label)) checked.push(tool.label);
          setChecking([...checked]);
        },
      });
      const r = parseReply(out);
      setMsgs((m) => [...m, { role: 'ai', text: r.text, actions: r.actions, memory: r.memory, checked }]);
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong.');
    } finally {
      setLive('');
      setChecking([]);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    }
  };

  const sentQ = useRef(false);
  useEffect(() => {
    if (params.q && !sentQ.current && aiReady(ai)) {
      sentQ.current = true;
      send(params.q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.q, ai.status, ai.engine]);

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
              Use what Super Health knows about {person.id === 'me' ? 'me' : person.name}
            </Text>
            <Text style={[Type.footnote, { color: c.textSecondary }]}>
              {useProfile
                ? usingCloud(ai)
                  ? cloudAllows('list')
                    ? 'On. A short summary is sent to the cloud AI with each message.'
                    : 'On, but your saved details stay on this phone. You can allow sending them in AI settings.'
                  : 'On. Answers fit your health memory. It stays on this phone.'
                : 'Off. A private chat that ignores your health memory.'}
            </Text>
          </View>
          <Switch testID="chat-profile" value={useProfile} onValueChange={setUseProfile} trackColor={{ true: c.primary }} />
        </View>
        {msgs.map((m, i) =>
          m.role === 'me' ? (
            <View key={i} style={{ gap: 10 }}>
              <View style={{ alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: c.primary, borderRadius: Radius.card, borderBottomRightRadius: 6, paddingVertical: 10, paddingHorizontal: 14 }}>
                <Text style={[Type.body, { color: c.onPrimary }]}>{m.text}</Text>
              </View>
              {m.flag ? <RedFlagCard flag={m.flag} note={tr('safety.rfAnswerBelow')} /> : null}
            </View>
          ) : (
            <View key={i} style={{ gap: 8 }}>
              {m.checked?.length ? (
                <Text testID="checked-sensors" style={{ color: c.textSecondary, fontSize: 12.5 }}>
                  Checked {m.checked.join(' · ')}
                </Text>
              ) : null}
              <AIAnswer text={m.text} emergency={!!msgs[i - 1]?.flag} />
              {m.actions?.length ? (
                <View style={{ gap: 6 }}>
                  {m.actions.map((f) => (
                    <GlassButton key={f.id} testID={`action-${f.id}`} title={`${f.icon} ${f.title}`} variant="glass" onPress={() => router.push(f.route as never)} />
                  ))}
                </View>
              ) : null}
              {m.memory && !m.saved ? (
                <View testID="remember-card" style={{ gap: 8, padding: 14, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 1, borderColor: c.primary }}>
                  <Text style={[Type.headline, { color: c.text }]}>🧠 Remember this for {person.id === 'me' ? 'you' : person.name}?</Text>
                  {describeSuggestion(m.memory).map((d) => (
                    <Text key={d} style={[Type.body, { color: c.text }]}>
                      • {d}
                    </Text>
                  ))}
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <GlassButton testID="remember-yes" title="Save" onPress={() => remember(i, true)} style={{ flex: 1 }} />
                    <GlassButton title="Not now" variant="glass" onPress={() => remember(i, false)} style={{ flex: 1 }} />
                  </View>
                </View>
              ) : m.saved === 'yes' ? (
                <Pressable accessibilityRole="button" onPress={() => router.push('/tools/memory' as never)}>
                  <Text style={{ color: c.textSecondary, fontSize: 13 }}>✓ Saved to health memory · See it ›</Text>
                </Pressable>
              ) : null}
            </View>
          ),
        )}
        {ai.busy && checking.length ? (
          <Text style={{ color: c.primary, fontSize: 13, fontWeight: '700' }}>Checking {checking.join(' · ')}…</Text>
        ) : null}
        {ai.busy ? <AIAnswer text={live} busy /> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
        {!ai.busy && msgs.length ? <NoticedInbox personId={person.id} /> : null}
        {heardFlag ? <RedFlagCard flag={heardFlag} /> : null}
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
          <MicButton
            lang={lang}
            autoStart={params.talk === '1'}
            onRedFlag={(f) => setHeardFlag(f)}
            onText={(t) => (q.trim() ? setQ((p) => `${p} ${t}`) : send(t))}
          />
        </View>
        <GlassButton testID="chat-send" title={ai.busy ? 'Thinking…' : 'Send'} icon="arrow.up" loading={ai.busy} onPress={() => send(q)} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          {msgs.length ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                endChat();
                setMsgs([]);
              }}
              hitSlop={8}>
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
        <Muted style={{ fontSize: 13.5, textAlign: 'center' }}>{tr('safety.aiMistakes')}</Muted>
      </AIGate>
      <SafetyBar />
    </Screen>
  );
}
