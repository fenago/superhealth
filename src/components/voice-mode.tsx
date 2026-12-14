import { router, usePathname } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { toolName } from '@/components/feature-ui';
import { RedFlagCard } from '@/components/red-flag-card';
import { AIAnswer } from '@/components/ai-ui';
import { Icon } from '@/components/calm';
import { CiteChips } from '@/components/cite-chips';
import type { Cite } from '@/lib/graph';
import { Fonts, Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { aiReady, cloudProvider, useAI } from '@/lib/ai';
import { askAI, compactConversation } from '@/lib/ai-ask';
import { tokens, type ContextUse } from '@/lib/ai-context';
import { ContextMeter } from '@/components/context-meter';
import { myMeds } from '@/lib/doses';
import { displayName, useMemory } from '@/lib/memory';
import { getFeature } from '@/lib/features';
import { press, success } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { usePeople } from '@/lib/people';
import type { RedFlag } from '@/lib/red-flags';
import { askSpeechPermission, speechPermission, useDictation, type SpeechPerm } from '@/lib/voice';
import { bloodWords, doctorToCall, priceWords, resultsWords, tookWords, videoWords } from '@/lib/voice-actions';
import { sayPhone, speakable, voiceIntent, type VoiceIntent } from '@/lib/voice-intent';
import { closeVoiceMode, openVoiceMode, sayOut, setVoicePrefs, stopSaying, takeListenFirst, useVoiceOpen, useVoicePrefs, voicePrefs } from '@/lib/voice-mode';

/** md: the AI's full answer (charts, lists), shown with AIAnswer; text is what is read out loud. */
type Turn = { who: 'me' | 'app'; text: string; md?: string; cites?: Cite[] };
type Pending = { kind: 'call'; name: string; tel: string } | { kind: 'open'; href: string; name: string };
type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';
/** Places to start when nothing is asked yet: the three promises, then a tour. */
const STARTS = ['doctor', 'medicine', 'labs', 'help'] as const;

/** Where each offline route opens, named by its feature. */
const ROUTE_FEATURE: Record<string, string> = { triage: 'triage', cheaper: 'cheaper', labs: 'labtests', telehealth: 'telehealth' };

/**
 * Always mounted (root layout). A chat button floats on every screen except Ask (More can turn it off).
 * It opens a chat over the page you are on, so you keep your place: type first, or tap the mic; answers
 * are read out loud only when Sound is on. The mic buttons in screen corners open it listening.
 */
export function VoiceModeHost() {
  const open = useVoiceOpen();
  const { fab } = useVoicePrefs();
  const path = usePathname();
  const onAsk = path === '/ask' || path.startsWith('/ask/') || path.startsWith('/tools/chat');
  return (
    <>
      {fab && !open && !onAsk ? <VoiceFab /> : null}
      {open ? <VoiceSheet /> : null}
    </>
  );
}

function VoiceFab() {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', right: 16, bottom: insets.bottom + (Platform.OS === 'android' ? 92 : 62) }}>
      <Pressable
        testID="voice-fab"
        accessibilityRole="button"
        accessibilityLabel={t('voice.chatFab')}
        accessibilityHint={t('voice.chatFabHint')}
        onPress={() => {
          press();
          openVoiceMode();
        }}
        hitSlop={8}
        style={({ pressed }) => ({
          width: 56,
          height: 56,
          borderRadius: 28,
          backgroundColor: c.primary,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 1,
          borderColor: c.glassStroke,
          opacity: pressed ? 0.85 : 1,
          shadowColor: '#000',
          shadowOpacity: 0.3,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 4 },
          elevation: 6,
        })}>
        <Icon sf="sparkles" size={24} color={c.onPrimary} />
      </Pressable>
    </View>
  );
}

function VoiceSheet() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const ai = useAI();
  const { slow, muted } = useVoicePrefs();
  const reduce = useReducedMotion();
  const insets = useSafeAreaInsets();
  const name = displayName(useMemory());

  const [turns, setTurns] = useState<Turn[]>([]);
  const [phase, setPhase] = useState<Phase>('idle');
  const [perm, setPerm] = useState<SpeechPerm | null>(null);
  const [flag, setFlag] = useState<RedFlag | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [meds, setMeds] = useState<string[]>([]);
  const [typed, setTyped] = useState('');
  /** The mic was tapped without permission: show how to allow it (typing never needs it). */
  const [askedMic, setAskedMic] = useState(false);
  // The context meter (ai-context.ts): what the last question used; earlier turns compacted into a summary.
  const [ctx, setCtx] = useState<ContextUse | null>(null);
  const [summary, setSummary] = useState('');
  const [from, setFrom] = useState(0);
  const [compacting, setCompacting] = useState(false);
  const lastSaid = useRef('');
  const expectMed = useRef(false);
  const alive = useRef(true);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);

  // Refs so callbacks from speech and the recognizer always see the latest state (set after each render).
  const pendingRef = useRef<Pending | null>(null);
  const handleRef = useRef<(text: string) => void>(() => {});

  const heard = useCallback((text: string) => handleRef.current(text), []);
  // Listening ended without words: go quiet and show "Tap the mic and talk".
  const ended = useCallback(() => setPhase((p) => (p === 'listening' ? 'idle' : p)), []);
  const d = useDictation(heard, lang, ended);
  const dRef = useRef(d);

  const listen = useCallback(() => {
    if (!alive.current) return;
    press();
    setPhase('listening');
    dRef.current.start();
  }, []);

  /**
   * Say something, show it as a caption, then listen again (or not). With the sound off (the default) it is
   * shown only, and the mic waits for a tap instead of listening again by itself.
   */
  const say = useCallback(
    (text: string, then: 'listen' | 'idle' | 'close' | (() => void) = 'listen', md?: { text: string; cites?: Cite[] }) => {
      if (!alive.current) return;
      lastSaid.current = text;
      setTurns((x) => [...x, { who: 'app', text, md: md?.text, cites: md?.cites }]);
      if (voicePrefs().muted) {
        if (then === 'close') closeVoiceMode();
        else if (typeof then === 'function') {
          setPhase('idle');
          then();
        } else setPhase('idle');
        return;
      }
      setPhase('speaking');
      sayOut(text, lang, () => {
        if (!alive.current) return;
        if (then === 'listen') listen();
        else if (then === 'close') closeVoiceMode();
        else if (typeof then === 'function') {
          setPhase('idle');
          then();
        } else setPhase('idle');
      });
    },
    [lang, listen],
  );

  const featureName = (id: string) => {
    const f = getFeature(id);
    return f ? toolName(f, lang) : id;
  };

  const doPending = (p: Pending) => {
    setPending(null);
    if (p.kind === 'call') {
      success();
      say(t('voice.calling', { name: p.name }), () => Linking.openURL(`tel:${p.tel}`).catch(() => {}));
    } else {
      router.push(p.href as never);
      say(t('voice.openRoute', { name: p.name }));
    }
  };

  const cheaper = async (med: string) => {
    router.push(`/tools/cheaper?q=${encodeURIComponent(med)}` as never);
    setPhase('thinking');
    say(await priceWords(med, lang));
  };

  const act = async (i: VoiceIntent, text: string) => {
    switch (i.kind) {
      case 'emergency': {
        setFlag(i.flag);
        setPending(null);
        return say(t(i.flag.level === '988' ? 'voice.emergency988' : 'voice.emergency911'), 'idle');
      }
      case 'yes':
        if (pendingRef.current) return doPending(pendingRef.current);
        return say(t('voice.help'));
      case 'no':
        setPending(null);
        return say(t('voice.cancelled'));
      case 'repeat':
        return say(lastSaid.current || t('voice.nothingToRepeat'));
      case 'slower':
        await setVoicePrefs({ slow: true });
        return say(t('voice.slowerOn'));
      case 'faster':
        await setVoicePrefs({ slow: false });
        return say(t('voice.fasterOn'));
      case 'stop':
        if (pendingRef.current) {
          setPending(null);
          return say(t('voice.cancelled'));
        }
        return say(t('voice.bye'), 'close');
      case 'help':
        return say(t('voice.help'));
      case 'took':
        setPhase('thinking');
        return say(await tookWords(lang));
      case 'results':
        router.push('/tools/lab-results' as never);
        setPhase('thinking');
        return say(await resultsWords(active, lang));
      case 'cheaper':
        if (!i.med) {
          expectMed.current = true;
          return say(t('voice.cheaperAsk'));
        }
        return cheaper(i.med);
      case 'callDoctor': {
        setPhase('thinking');
        const doc = await doctorToCall(active);
        if (!doc) {
          const name = t('care.careTeam');
          setPending({ kind: 'open', href: '/you/care-team', name });
          return say(`${t('voice.callNone')} ${t('voice.openAsk', { name })}`);
        }
        setPending({ kind: 'call', name: doc.name, tel: doc.tel });
        return say(t('voice.callConfirm', { name: doc.name, phone: sayPhone(doc.phone) }));
      }
      case 'bookVideo':
        router.push('/doctor?tele=1' as never);
        return say(videoWords(lang));
      case 'bloodType':
        setPhase('thinking');
        return say(await bloodWords(active, lang));
      case 'readLabel':
        return say(t('voice.labelOpen'), () => {
          closeVoiceMode();
          router.push('/tools/label?voice=1' as never);
        });
      case 'technique':
        router.push((i.device ? `/tools/technique?device=${i.device}` : '/tools/technique') as never);
        return say(t('voice.techniqueOpen'));
      case 'route': {
        router.push(i.route.href as never);
        return say(t('voice.openRoute', { name: featureName(ROUTE_FEATURE[i.route.kind] ?? 'triage') }));
      }
      case 'ask': {
        if (!aiReady(ai)) return say(t('voice.aiOff'));
        setPhase('thinking');
        try {
          const history = turns.slice(from).slice(-6).map((x) => ({ role: x.who === 'me' ? ('me' as const) : ('ai' as const), text: x.text }));
          // askAI: Gemma on the phone, then their own Google key, then their own Anthropic key; profile on.
          const out = await askAI({ text, lang, history, summary, useProfile: true });
          if (out.context) setCtx(out.context);
          if (out.flag.level) setFlag(out.flag);
          let words = speakable(out.text);
          const next = out.actions[0];
          if (next && !out.flag.level) {
            const name = toolName(next, lang);
            setPending({ kind: 'open', href: next.route, name });
            words += ` ${t('voice.openAsk', { name })}`;
          }
          return say(words || t('voice.aiError'), 'listen', out.text ? { text: out.text, cites: out.cites } : undefined);
        } catch {
          return say(t('voice.aiError'));
        }
      }
    }
  };

  const handle = (text: string) => {
    const said = text.trim();
    if (!said || !alive.current) return;
    setTurns((x) => [...x, { who: 'me', text: said }]);
    let i = voiceIntent(said, { meds, waiting: !!pendingRef.current });
    // "Which medicine?" was asked: the next words are the name (unless it's a control word or an emergency).
    if (expectMed.current) {
      expectMed.current = false;
      if (i.kind === 'ask' || i.kind === 'route') i = { kind: 'cheaper', med: said };
    }
    // An open question ignores everything but yes/no/stop/repeat/emergency, so nothing happens by accident.
    if (pendingRef.current && !['yes', 'no', 'stop', 'repeat', 'emergency', 'slower', 'faster'].includes(i.kind)) setPending(null);
    act(i, said).catch(() => say(t('voice.aiError')));
  };

  // Start: check the microphone and speech permission, then say hello and listen.
  useEffect(() => {
    alive.current = true;
    myMeds().then(setMeds).catch(() => {});
    speechPermission().then((p) => {
      if (!alive.current) return;
      setPerm(p);
      const listenNow = takeListenFirst();
      if (p === 'unavailable') return say(t('voice.notAvailable'), 'idle');
      // Typing first (the chat button): a short hello, no mic. The mic buttons start listening at once.
      say(t('voice.chatHello'), p === 'granted' && listenNow ? 'listen' : 'idle');
      if (p === 'granted' && listenNow && voicePrefs().muted) listen();
    });
    return () => {
      alive.current = false;
      stopSaying();
      dRef.current.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    pendingRef.current = pending;
    dRef.current = d;
    handleRef.current = handle;
  });

  useEffect(() => {
    setTimeout(() => scroll.current?.scrollToEnd({ animated: !reduce }), 50);
  }, [turns, reduce]);

  const allow = async () => {
    const p = await askSpeechPermission();
    setPerm(p);
    if (p === 'granted') {
      setAskedMic(false);
      listen();
    }
  };

  const sendTyped = () => {
    const s = typed.trim();
    if (!s) return;
    setTyped('');
    stopSaying();
    if (phase === 'listening') d.stop();
    handle(s);
  };
  const clear = () => {
    stopSaying();
    setTurns([]);
    setSummary('');
    setFrom(0);
    setCtx(null);
    setPending(null);
    setPhase('idle');
  };
  const compact = async () => {
    setCompacting(true);
    try {
      const sum = await compactConversation(turns.slice(from).map((x) => ({ role: x.who === 'me' ? ('me' as const) : ('ai' as const), text: x.text })), summary);
      setSummary(sum);
      setFrom(turns.length);
      setCtx((x) => (x ? { ...x, parts: { ...x.parts, conversation: tokens(sum) }, used: x.used - x.parts.conversation + tokens(sum) } : x));
    } finally {
      setCompacting(false);
    }
  };

  const close = () => {
    dRef.current.stop();
    closeVoiceMode();
  };

  const micTap = () => {
    if (perm !== 'granted') {
      setAskedMic(true);
      if (perm === 'ask') allow();
      return;
    }
    if (phase === 'listening') {
      d.stop();
      setPhase('idle');
    } else {
      stopSaying();
      listen();
    }
  };

  const status =
    phase === 'listening' ? t('voice.listening') : phase === 'thinking' ? t('voice.thinking') : phase === 'speaking' ? t('voice.speaking') : t('voice.tapToTalk');
  const lastMe = [...turns].reverse().find((x) => x.who === 'me');
  const lastApp = [...turns].reverse().find((x) => x.who === 'app');

  return (
    <Modal visible transparent animationType={reduce ? 'none' : 'slide'} onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <Pressable accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onPress={close} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.3)' }} />
      <View
        testID="voice-sheet"
        accessibilityViewIsModal
        style={{
          maxHeight: '92%',
          backgroundColor: c.background,
          borderTopLeftRadius: 24,
          borderTopRightRadius: 24,
          borderTopWidth: 0.5,
          borderColor: c.glassStroke,
          paddingTop: 12,
        }}>
        <View style={{ paddingHorizontal: 16, gap: 12, flexShrink: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <RoundIcon testID="voice-close" sf="xmark" label={t('voice.close')} onPress={close} />
            <Text accessibilityRole="header" numberOfLines={1} style={[Type.subheadline, { color: c.text, flex: 1, textAlign: 'center', fontWeight: '600' }]}>
              {t('voice.chatTitle')}
            </Text>
            <RoundIcon
              testID="voice-sound"
              role="switch"
              sf={muted ? 'speaker.slash.fill' : 'speaker.wave.2.fill'}
              label={muted ? t('voice.soundOff') : t('voice.soundOn')}
              hint={t('voice.soundHint')}
              checked={!muted}
              on={!muted}
              onPress={() => {
                if (!muted) stopSaying();
                setVoicePrefs({ muted: !muted });
              }}
            />
          </View>

          {flag ? <RedFlagCard flag={flag} /> : null}

          {askedMic && (perm === 'ask' || perm === 'blocked') ? (
            <View testID="voice-perm" style={{ gap: 10, padding: 14, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
              <Text style={[Type.headline, { color: c.text }]}>{t('voice.permTitle')}</Text>
              <Text style={[Type.footnote, { color: c.text }]}>{perm === 'blocked' ? t('voice.permBlocked') : t('voice.permBody')}</Text>
              <BigButton
                label={perm === 'blocked' ? t('voice.openSettings') : t('voice.permAllow')}
                onPress={perm === 'blocked' ? () => Linking.openSettings().catch(() => {}) : allow}
                color={c.primary}
                fg={c.onPrimary}
              />
            </View>
          ) : null}

          {!lastMe && phase !== 'listening' ? (
            /* Nothing asked yet: a calm greeting and a few places to start. */
            <View testID="voice-start" style={{ gap: 12, paddingTop: 8 }}>
              <Text accessibilityRole="header" style={{ color: c.text, fontFamily: Fonts.serif, fontSize: 30, lineHeight: 36 }}>
                {name ? t('voice.greet', { name }) : t('voice.greetNoName')}
              </Text>
              <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('voice.greetSub')}</Text>
              <View style={{ gap: 8 }}>
                {STARTS.map((k) => (
                  <Pressable
                    key={k}
                    testID={`voice-start-${k}`}
                    accessibilityRole="button"
                    accessibilityHint={t(`voice.start_${k}Sub`)}
                    onPress={() => {
                      press();
                      handle(t(`voice.start_${k}`));
                    }}
                    style={({ pressed }) => ({ gap: 2, paddingVertical: 11, paddingHorizontal: 14, borderRadius: 14, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke, opacity: pressed ? 0.7 : 1 })}>
                    <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{t(`voice.start_${k}`)}</Text>
                    <Text style={[Type.caption1, { color: c.textSecondary, fontWeight: '400' }]}>{t(`voice.start_${k}Sub`)}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : (
            <ScrollView ref={scroll} style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ gap: 14, paddingVertical: 4 }} accessibilityLabel={t('voice.captions')}>
              {turns
                .filter((x) => x.text !== t('voice.chatHello'))
                .slice(-12)
                .map((x, i) =>
                x.who === 'me' ? (
                  <View key={i} testID={x === lastMe ? 'voice-heard' : undefined} style={{ alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke, borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14 }}>
                    <Text style={[Type.body, { color: c.text }]}>{x.text}</Text>
                  </View>
                ) : (
                  <View key={i} testID={x === lastApp ? 'voice-said' : undefined} style={{ gap: 8 }}>
                    {x.md ? <AIAnswer text={x.md} /> : <Text style={[Type.body, { color: c.text }]}>{x.text}</Text>}
                    {x === lastApp && x.cites?.length ? <CiteChips cites={x.cites} /> : null}
                  </View>
                ),
              )}
              {phase === 'listening' && d.partial ? (
                <View testID="voice-partial" style={{ alignSelf: 'flex-end', maxWidth: '85%', borderRadius: 16, borderWidth: 0.5, borderColor: c.glassStroke, paddingVertical: 10, paddingHorizontal: 14 }}>
                  <Text style={[Type.body, { color: c.textSecondary, fontStyle: 'italic' }]}>{d.partial}</Text>
                </View>
              ) : null}
            </ScrollView>
          )}

          {pending ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <BigButton
                testID="voice-yes"
                label={pending.kind === 'call' ? t('voice.callBtn', { name: pending.name }) : t('voice.openBtn', { name: pending.name })}
                onPress={() => doPending(pending)}
                color={c.primary}
                fg={c.onPrimary}
                flex
              />
              <BigButton
                testID="voice-no"
                label={t('voice.noBtn')}
                onPress={() => {
                  setPending(null);
                  say(t('voice.cancelled'));
                }}
                color={c.glassFill}
                fg={c.text}
                flex
              />
            </View>
          ) : null}

          {lastMe || ctx ? (
            <ContextMeter
              use={ctx}
              where={cloudProvider(ai) ?? 'phone'}
              canCompact={turns.length - from >= 3 && phase !== 'thinking'}
              canClear={turns.length > 1}
              compacting={compacting}
              summary={summary}
              onCompact={compact}
              onClear={clear}
            />
          ) : null}
        </View>

        {/* The ask panel: type first; Talk sits small at the bottom left, send at the right. */}
        <View
          style={{
            marginTop: 12,
            paddingHorizontal: 16,
            paddingTop: 12,
            paddingBottom: insets.bottom + 10,
            gap: 8,
            borderTopLeftRadius: 22,
            borderTopRightRadius: 22,
            borderTopWidth: 0.5,
            borderColor: c.glassStroke,
            backgroundColor: c.glassFill,
          }}>
          <TextInput
            testID="voice-type"
            value={typed}
            onChangeText={setTyped}
            placeholder={t('voice.askAnything')}
            autoFocus={phase !== 'listening'}
            placeholderTextColor={c.textSecondary}
            accessibilityLabel={t('voice.chatPlaceholder')}
            multiline
            returnKeyType="send"
            submitBehavior="submit"
            onSubmitEditing={sendTyped}
            style={{ minHeight: 40, maxHeight: 120, paddingVertical: 8, color: c.text, fontSize: 17 }}
          />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            {perm && perm !== 'unavailable' ? (
              <Pressable
                testID="voice-mic"
                accessibilityRole="button"
                accessibilityLabel={phase === 'listening' ? t('voice.stopListening') : t('voice.talk')}
                accessibilityState={{ selected: phase === 'listening' }}
                onPress={micTap}
                hitSlop={4}
                style={({ pressed }) => ({
                  minHeight: 40,
                  paddingHorizontal: 14,
                  borderRadius: 20,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  backgroundColor: phase === 'listening' ? c.human : c.background,
                  opacity: pressed ? 0.75 : 1,
                })}>
                <Icon sf={phase === 'listening' ? 'stop.fill' : 'mic.fill'} size={15} color={phase === 'listening' ? c.onPrimary : c.text} />
                <Text style={[Type.subheadline, { color: phase === 'listening' ? c.onPrimary : c.text, fontWeight: '600' }]}>
                  {phase === 'listening' ? t('voice.stopPill') : t('voice.talkPill')}
                </Text>
              </Pressable>
            ) : null}
            <Text accessibilityElementsHidden importantForAccessibility="no" numberOfLines={1} style={[Type.caption1, { color: c.textSecondary, flex: 1, fontWeight: '400' }]}>
              {phase === 'idle' ? '' : status}
            </Text>
            {!muted && perm && perm !== 'unavailable' ? (
              <>
                <TextLink label={t('voice.repeatBtn')} onPress={() => say(lastSaid.current || t('voice.nothingToRepeat'))} />
                <TextLink label={slow ? t('voice.normalBtn') : t('voice.slowerBtn')} onPress={() => setVoicePrefs({ slow: !slow })} selected={slow} />
              </>
            ) : null}
            <RoundIcon testID="voice-send" size={40} sf="arrow.up" label={t('voice.sendBtn')} disabled={!typed.trim()} filled onPress={sendTyped} />
          </View>
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function BigButton({ label, onPress, color, fg, flex, testID }: { label: string; onPress: () => void; color: string; fg: string; flex?: boolean; testID?: string }) {
  const c = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        flex: flex ? 1 : undefined,
        minHeight: 44,
        borderRadius: Radius.pill,
        paddingHorizontal: 16,
        backgroundColor: color,
        borderWidth: 0.5,
        borderColor: c.glassStroke,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.8 : 1,
      })}>
      <Text style={[Type.subheadline, { color: fg, fontWeight: '600', textAlign: 'center' }]}>{label}</Text>
    </Pressable>
  );
}

/** A small round icon button (sound, close, mic, send). */
function RoundIcon({
  sf,
  label,
  hint,
  onPress,
  testID,
  size = 36,
  on,
  filled,
  disabled,
  selected,
  checked,
  role = 'button',
}: {
  sf: string;
  label: string;
  hint?: string;
  onPress: () => void;
  testID?: string;
  size?: number;
  on?: boolean;
  filled?: boolean;
  disabled?: boolean;
  selected?: boolean;
  checked?: boolean;
  role?: 'button' | 'switch';
}) {
  const c = useTheme();
  const solid = filled || on;
  return (
    <Pressable
      testID={testID}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled, selected: !!selected, ...(role === 'switch' ? { checked: !!checked } : {}) }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={size < 44 ? (44 - size) / 2 : 0}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: solid ? (on && !filled ? c.human : c.primary) : c.glassFill,
        borderWidth: 0.5,
        borderColor: c.glassStroke,
        opacity: disabled ? 0.4 : pressed ? 0.75 : 1,
      })}>
      <Icon sf={sf} size={size * 0.42} color={solid ? c.onPrimary : c.text} />
    </Pressable>
  );
}

/** A quiet text button (Repeat, Slower). */
function TextLink({ label, onPress, selected }: { label: string; onPress: () => void; selected?: boolean }) {
  const c = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected }} onPress={onPress} hitSlop={10} style={{ minHeight: 32, justifyContent: 'center' }}>
      <Text style={[Type.footnote, { color: c.link, fontWeight: selected ? '700' : '600' }]}>{label}</Text>
    </Pressable>
  );
}
