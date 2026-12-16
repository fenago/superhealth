import type React from 'react';
import { TopActions } from '@/components/snap-button';
import { CopyTap } from '@/components/copy-tap';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';

import { AIAnswer, AIGate, FeatureChips, useStarters } from '@/components/ai-ui';
import { GlassButton } from '@/components/glass';
import { MicButton } from '@/components/mic-button';
import { openVoiceMode, sayOut, setVoicePrefs, stopSaying, useVoicePrefs } from '@/lib/voice-mode';
import { speakable } from '@/lib/voice-intent';
import { RedFlagCard } from '@/components/red-flag-card';
import { RouteBox, RouteChips } from '@/components/route-box';
import { SafetyBar } from '@/components/safety-bar';
import { Chip, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { aiReady, cloudProvider, DEVICE_MODELS, isAIStopped, stopAI, useAI, usingCloud } from '@/lib/ai';
import { askAI, compactConversation, warmAI } from '@/lib/ai-ask';
import { tokens, type ContextUse } from '@/lib/ai-context';
import { ContextMeter } from '@/components/context-meter';
import { CiteChips } from '@/components/cite-chips';
import { AnswerGraphVisuals } from '@/components/graph-ui/answer-visuals';
import type { Cite } from '@/lib/graph';
import { forgetProfileBlock } from '@/lib/ai-profile';
import { useChatLearning } from '@/lib/ai-learn';
import { cloudAllows } from '@/lib/consent';
import { NoticedInbox } from '@/components/noticed-inbox';
import { LearnedChip } from '@/components/care-ui';
import { learnFromExchange } from '@/lib/learn-exchange';
import { isLongAnswer } from '@/lib/tell';
import { saveSourceText } from '@/lib/you';
import { track } from '@/lib/progress';
import { describeSuggestion, type Suggestion } from '@/lib/agent';
import type { Feature } from '@/lib/features';
import { addFacts, applyProfile } from '@/lib/memory';
import { currentPersona, usePersona } from '@/lib/persona';
import { usePeople } from '@/lib/people';
import { useLang } from '@/lib/i18n';
import { useT } from '@/i18n';
import { detectRedFlags, type RedFlag } from '@/lib/red-flags';

const NO_CITES: Cite[] = [];
type Msg = { role: 'me' | 'ai'; text: string; flag?: RedFlag; actions?: Feature[]; memory?: Suggestion | null; saved?: 'yes' | 'no'; checked?: string[]; learned?: number; at?: number; cites?: Cite[] };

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
  /** What was asked when the AI failed (no internet?), so keyword routes can still help. */
  const [failedQ, setFailedQ] = useState('');
  const [checking, setChecking] = useState<string[]>([]);
  /** This chat is waiting for an answer (ai.busy is also true for background work, so it isn't used here). */
  const [asking, setAsking] = useState(false);
  /** What is happening now: reading the health map, then writing. */
  const [stage, setStage] = useState('');
  /** "Stopped." after Stop: said plainly, not as an error. */
  const [note, setNote] = useState('');
  const stopper = useRef<AbortController | null>(null);
  /** This chat, for Gemma on the phone to keep open between questions. New chat starts a new one. */
  const [chatId, setChatId] = useState(() => Date.now().toString(36));
  // Warm-up: Gemma reads its instructions while the person is still typing (only when idle, on the phone).
  useEffect(() => {
    if (ai.status === 'ready' && !cloudProvider(ai)) warmAI({ chatId, lang, useProfile });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, ai.status, ai.engine, lang, useProfile]);
  /** Ready before the AI writes: matching map facts and the screens that fit (askAI onEarly). */
  const [early, setEarly] = useState<{ cites: Cite[]; actions: Feature[] } | null>(null);
  const stop = () => {
    stopper.current?.abort();
    stopAI();
  };
  // Context engineering (ai-context.ts): what the last question used, and the compacted summary.
  const [ctx, setCtx] = useState<ContextUse | null>(null);
  const [summary, setSummary] = useState('');
  /** Messages before this index are in the summary, not sent again. */
  const [from, setFrom] = useState(0);
  const [compacting, setCompacting] = useState(false);
  // Hear answers out loud: off by default (the same Sound switch as the voice sheet).
  const { muted } = useVoicePrefs();
  useEffect(() => () => stopSaying(), []);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const starters = useStarters();
  const provider = cloudProvider(ai);
  const engineName = provider ? ai.engine : tr('toolsa.chatOnPhone', { model: DEVICE_MODELS.find((m) => m.id === ai.deviceModel)?.name ?? 'Gemma 4' });
  // When this chat ends, unanswered "remember this?" items and a short summary go to the "I noticed" inbox.
  const { endChat } = useChatLearning(person.id, msgs, lang);

  const remember = async (i: number, yes: boolean) => {
    const m = msgs[i];
    if (yes && m.memory) {
      if (m.memory.profile) await applyProfile(m.memory.profile);
      if (m.memory.facts.length) await addFacts(m.memory.facts, 'ai');
      forgetProfileBlock();
    }
    setMsgs((all) => all.map((x, j) => (j === i ? { ...x, saved: yes ? 'yes' : 'no' } : x)));
  };

  const send = async (text: string) => {
    const t = text.trim();
    if (!t) return;
    setQ('');
    if (asking) return;
    setErr('');
    setNote('');
    setFailedQ('');
    setHeardFlag(null);
    stopSaying();
    // askAI checks emergency/crisis words by code first, so the 911/988 card shows whatever the AI says.
    const flag = detectRedFlags(t);
    const history = msgs.slice(from).slice(-6).map((m) => ({ role: m.role, text: m.text }));
    setMsgs((m) => [...m, { role: 'me', text: t, flag: flag.level ? flag : undefined }]);
    track('chat');
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    setAsking(true);
    const ctl = new AbortController();
    stopper.current = ctl;
    setStage(useProfile ? tr('ai.stageRecords') : '');
    try {
      const r = await askAI({ text: t, history, summary, lang, useProfile, chatId, signal: ctl.signal, onEarly: setEarly, onStage: (s) => setStage(s === 'records' ? tr('ai.stageRecords') : ''), onToken: setLive, onTool: (label) => setChecking((x) => (x.includes(label) ? x : [...x, label])) });
      const at = Date.now();
      if (r.context) setCtx(r.context);
      if (!muted) sayOut(speakable(r.text), lang);
      setMsgs((m) => [...m, { role: 'ai', text: r.text, actions: r.actions, memory: r.memory, checked: r.checked, cites: r.cites, at }]);
      // Learn from the exchange: profile facts go to the "I noticed" inbox (never saved silently). Not in a private chat.
      if (useProfile && !flag.level)
        (async () => {
          // A pasted email or long text is kept as a document so its facts can point back to it.
          const docId = isLongAnswer(t) ? await saveSourceText(person.id, t, new Date().toLocaleDateString()).catch(() => null) : null;
          const n = await learnFromExchange(person.id, t, r.text, { ref: docId ? `doc:${docId}` : `chat:${at.toString(36)}` });
          if (n) setMsgs((all) => all.map((x) => (x.at === at ? { ...x, learned: n } : x)));
        })();
    } catch (e: any) {
      if (isAIStopped(e) && e.code === 'stopped') setNote(tr('ai.stopped'));
      else {
        setErr(
          isAIStopped(e)
            ? e.code === 'slow'
              ? tr(e.where === 'phone' ? 'ai.slowStartPhone' : 'ai.slowStartCloud', { s: e.seconds })
              : tr(e.where === 'phone' ? 'ai.timeoutPhone' : 'ai.timeoutCloud', { min: Math.round(e.seconds / 60) })
            : (e?.message ?? tr('toolsa.somethingWrong')),
        );
        setFailedQ(t);
      }
    } finally {
      setAsking(false);
      setEarly(null);
      setStage('');
      setLive('');
      setChecking([]);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    }
  };

  const clearChat = () => {
    endChat();
    setMsgs([]);
    setChatId(Date.now().toString(36));
    setSummary('');
    setFrom(0);
    setCtx(null);
  };
  const compact = async () => {
    setCompacting(true);
    try {
      const sum = await compactConversation(msgs.slice(from).map((m) => ({ role: m.role, text: m.text })), summary);
      setSummary(sum);
      setFrom(msgs.length);
      // The next question sends the summary instead of the messages.
      setCtx((x) => (x ? { ...x, parts: { ...x.parts, conversation: tokens(sum) }, used: x.used - x.parts.conversation + tokens(sum) } : x));
    } finally {
      setCompacting(false);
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
      {asTab ? <TopActions /> : null}
      {/* B-057: with no AI on, words still go to the right promise by keyword. The AI setup below is the side note. */}
      {!aiReady(ai) ? (
        <>
          <RouteBox initial={params.q ?? ''} voiceLongPress />
          <Muted style={{ fontSize: 14 }}>{tr('steps.rAiNote')}</Muted>
        </>
      ) : null}
      <AIGate>
        {msgs.length === 0 ? (
          <View style={{ gap: 10 }}>
            <Text style={[Type.title2, { color: c.text }]}>{tr('ai.chatEmptyTitle')}</Text>
            <Muted>{tr('ai.chatEmptyBody')}</Muted>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {starters.map((s) => (
                <Chip key={s} label={s} onPress={() => send(s)} />
              ))}
            </View>
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>
              {person.id === 'me' ? tr('toolsa.chatUseKnowsMe') : tr('toolsa.chatUseKnowsName', { name: person.name })}
            </Text>
            <Text style={[Type.footnote, { color: c.textSecondary }]}>
              {useProfile
                ? usingCloud(ai)
                  ? cloudAllows('list')
                    ? tr('toolsa.chatProfileOnCloud')
                    : tr('toolsa.chatProfileOnLocalOnly')
                  : tr('toolsa.chatProfileOnDevice')
                : tr('toolsa.chatProfileOff')}
            </Text>
          </View>
          <Switch testID="chat-profile" value={useProfile} onValueChange={setUseProfile} trackColor={{ true: c.primary }} />
        </View>
        <ContextMeter
          use={ctx}
          where={provider ?? 'phone'}
          canCompact={msgs.length - from >= 2 && !asking}
          canClear={msgs.length > 0}
          compacting={compacting}
          summary={summary}
          onCompact={compact}
          onClear={clearChat}
        />
        {msgs.map((m, i) =>
          m.role === 'me' ? (
            <View key={i} style={{ gap: 10 }}>
              <CopyTap text={m.text} testID={`chat-me-${i}`} style={{ alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: c.primary, borderRadius: Radius.card, borderBottomEndRadius: 6, paddingVertical: 10, paddingHorizontal: 14 }}>
                <Text style={[Type.body, { color: c.onPrimary }]}>{m.text}</Text>
              </CopyTap>
              {m.flag ? <RedFlagCard flag={m.flag} note={tr('safety.rfAnswerBelow')} /> : null}
            </View>
          ) : (
            <View key={i} style={{ gap: 8 }}>
              {m.checked?.length ? (
                <Text testID="checked-sensors" style={{ color: c.textSecondary, fontSize: 12.5 }}>
                  {tr('toolsa.chatChecked', { list: m.checked.join(' · ') })}
                </Text>
              ) : null}
              <AIAnswer text={m.text} emergency={!!msgs[i - 1]?.flag} />
              {m.cites?.length ? <CiteChips cites={m.cites} /> : null}
              <AnswerGraphVisuals question={msgs[i - 1]?.role === 'me' ? msgs[i - 1].text : ''} answer={m.text} cites={m.cites ?? NO_CITES} />
              {m.actions?.length ? <FeatureChips features={m.actions} /> : null}
              {m.learned ? <LearnedChip count={m.learned} personId={person.id} /> : null}
              {m.memory && !m.saved ? (
                <View testID="remember-card" style={{ gap: 8, padding: 14, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 1, borderColor: c.primary }}>
                  <Text style={[Type.headline, { color: c.text }]}>{person.id === 'me' ? tr('toolsa.chatRememberYou') : tr('toolsa.chatRememberName', { name: person.name })}</Text>
                  {describeSuggestion(m.memory).map((d) => (
                    <Text key={d} style={[Type.body, { color: c.text }]}>
                      • {d}
                    </Text>
                  ))}
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <GlassButton testID="remember-yes" title={tr('toolsa.save')} onPress={() => remember(i, true)} style={{ flex: 1 }} />
                    <GlassButton title={tr('toolsa.notNow')} variant="glass" onPress={() => remember(i, false)} style={{ flex: 1 }} />
                  </View>
                </View>
              ) : m.saved === 'yes' ? (
                <Pressable accessibilityRole="button" onPress={() => router.push('/tools/memory' as never)}>
                  <Text style={{ color: c.textSecondary, fontSize: 13 }}>{tr('toolsa.chatSavedMemory')}</Text>
                </Pressable>
              ) : null}
            </View>
          ),
        )}
        {asking && checking.length ? (
          <Text style={{ color: c.primary, fontSize: 13, fontWeight: '700' }}>{tr('toolsa.chatChecking', { list: checking.join(' · ') })}</Text>
        ) : null}
        {asking ? <AIAnswer text={live} busy stage={stage} onStop={stop} /> : null}
        {asking && early?.cites.length ? <CiteChips cites={early.cites} /> : null}
        {asking && early?.actions.length ? <FeatureChips features={early.actions} /> : null}
        {note ? <Muted testID="chat-stopped">{note}</Muted> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
        {err && failedQ ? <RouteChips text={failedQ} intro={tr('steps.rOffline')} /> : null}
        {!asking && msgs.length ? <NoticedInbox personId={person.id} /> : null}
        {heardFlag ? <RedFlagCard flag={heardFlag} /> : null}
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <TextInput
            testID="chat-input"
            value={q}
            onChangeText={setQ}
            placeholder={tr('toolsa.chatPlaceholder')}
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
            key={params.talk ?? 'mic'}
            lang={lang}
            autoStart={!!params.talk}
            onRedFlag={(f) => setHeardFlag(f)}
            onText={(t) => (q.trim() ? setQ((p) => `${p} ${t}`) : send(t))}
            onLongPress={openVoiceMode}
            longPressHint={tr('voice.micLongHint')}
          />
        </View>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Pressable
            testID="chat-sound"
            accessibilityRole="switch"
            accessibilityLabel={muted ? tr('voice.soundOff') : tr('voice.soundOn')}
            accessibilityHint={tr('voice.soundHint')}
            accessibilityState={{ checked: !muted }}
            onPress={() => {
              if (!muted) stopSaying();
              setVoicePrefs({ muted: !muted });
            }}
            hitSlop={6}
            style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: c.glassStroke, backgroundColor: muted ? c.glassFill : c.primarySoft }}>
            <Text accessible={false} style={{ fontSize: 18 }}>
              {muted ? '🔇' : '🔊'}
            </Text>
          </Pressable>
          {asking ? (
            <GlassButton testID="chat-stop" title={tr('ai.stop')} icon="stop.fill" variant="glass" onPress={stop} style={{ flex: 1 }} />
          ) : (
            <GlassButton testID="chat-send" title={tr('toolsa.send')} icon="arrow.up" onPress={() => send(q)} style={{ flex: 1 }} />
          )}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          {msgs.length ? (
            <Pressable
              accessibilityRole="button"
              onPress={clearChat}
              hitSlop={8}>
              <Text style={{ color: c.link, fontWeight: '700' }}>{tr('toolsa.chatNew')}</Text>
            </Pressable>
          ) : (
            <View />
          )}
          <Pressable accessibilityRole="button" onPress={() => router.push('/tools/ai-settings')} hitSlop={8}>
            <Text style={{ color: c.textSecondary, fontSize: 13 }}>{tr('toolsa.chatUsing', { engine: engineName })}</Text>
          </Pressable>
        </View>
        <View style={{ alignItems: 'center' }}>
          <Pressable accessibilityRole="button" onPress={() => router.push('/tools/persona' as never)} hitSlop={8}>
            <Text style={{ color: c.link, fontSize: 13, fontWeight: '600' }}>{tr('toolsa.chatPersonality', { name: persona.name })}</Text>
          </Pressable>
        </View>
        <Muted style={{ fontSize: 13.5, textAlign: 'center' }}>{tr('safety.aiMistakes')}</Muted>
      </AIGate>
      <SafetyBar />
    </Screen>
  );
}
