import { router, usePathname } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { toolName } from '@/components/feature-ui';
import { RedFlagCard } from '@/components/red-flag-card';
import { AIAnswer } from '@/components/ai-ui';
import { CiteChips } from '@/components/cite-chips';
import type { Cite } from '@/lib/graph';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { aiReady, cloudProvider, useAI } from '@/lib/ai';
import { askAI, compactConversation } from '@/lib/ai-ask';
import { tokens, type ContextUse } from '@/lib/ai-context';
import { ContextMeter } from '@/components/context-meter';
import { myMeds } from '@/lib/doses';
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
          width: 68,
          height: 68,
          borderRadius: 34,
          backgroundColor: c.human,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 3,
          borderColor: c.background,
          opacity: pressed ? 0.8 : 1,
          shadowColor: '#000',
          shadowOpacity: 0.25,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 3 },
          elevation: 6,
        })}>
        <Text accessible={false} style={{ fontSize: 30 }}>
          💬
        </Text>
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
  const older = turns.filter((x) => x !== lastMe && x !== lastApp);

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
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
          borderTopWidth: 1,
          borderColor: c.line,
          paddingTop: 16,
          paddingHorizontal: 20,
          paddingBottom: insets.bottom + 16,
          gap: 12,
        }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Text accessibilityRole="header" style={[Type.title2, { color: c.text, flex: 1 }]}>
            {t('voice.chatTitle')}
          </Text>
          <Pressable
            testID="voice-sound"
            accessibilityRole="switch"
            accessibilityLabel={muted ? t('voice.soundOff') : t('voice.soundOn')}
            accessibilityHint={t('voice.soundHint')}
            accessibilityState={{ checked: !muted }}
            onPress={() => {
              if (!muted) stopSaying();
              setVoicePrefs({ muted: !muted });
            }}
            hitSlop={6}
            style={{ minHeight: 44, paddingHorizontal: 12, borderRadius: 22, flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: c.line, backgroundColor: muted ? c.glassFill : c.primarySoft }}>
            <Text accessible={false} style={{ fontSize: 18 }}>
              {muted ? '🔇' : '🔊'}
            </Text>
            <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{muted ? t('voice.soundOff') : t('voice.soundOn')}</Text>
          </Pressable>
          <Pressable testID="voice-close" accessibilityRole="button" accessibilityLabel={t('voice.close')} onPress={close} hitSlop={10} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={[Type.headline, { color: c.link }]}>{t('voice.close')}</Text>
          </Pressable>
        </View>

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

        {flag ? <RedFlagCard flag={flag} /> : null}

        {askedMic && (perm === 'ask' || perm === 'blocked') ? (
          <View testID="voice-perm" style={{ gap: 10, padding: 16, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 1, borderColor: c.line }}>
            <Text style={[Type.title3, { color: c.text }]}>{t('voice.permTitle')}</Text>
            <Text style={[Type.body, { color: c.text }]}>{perm === 'blocked' ? t('voice.permBlocked') : t('voice.permBody')}</Text>
            <BigButton
              label={perm === 'blocked' ? t('voice.openSettings') : t('voice.permAllow')}
              onPress={perm === 'blocked' ? () => Linking.openSettings().catch(() => {}) : allow}
              color={c.primary}
              fg={c.onPrimary}
            />
          </View>
        ) : null}

        <ScrollView ref={scroll} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 10 }} accessibilityLabel={t('voice.captions')}>
          {older.slice(-4).map((x, i) => (
            <Text key={i} style={[Type.body, { color: c.textSecondary }]}>
              {x.who === 'me' ? `${t('voice.youSaid')}: ` : `${t('voice.appSaid')}: `}
              {x.text}
            </Text>
          ))}
          {lastMe ? (
            <View testID="voice-heard" style={{ gap: 2 }}>
              <Text style={[Type.subheadline, { color: c.textSecondary, fontWeight: '700' }]}>{t('voice.youSaid')}</Text>
              <Text style={{ color: c.text, fontSize: 24, lineHeight: 32, fontWeight: '600' }}>{lastMe.text}</Text>
            </View>
          ) : null}
          {phase === 'listening' && d.partial ? (
            <Text testID="voice-partial" style={{ color: c.text, fontSize: 24, lineHeight: 32, fontStyle: 'italic' }}>
              {d.partial}
            </Text>
          ) : null}
          {lastApp ? (
            <View testID="voice-said" style={{ gap: 2, padding: 14, borderRadius: Radius.card, backgroundColor: c.primarySoft }}>
              <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t('voice.appSaid')}</Text>
              {lastApp.md ? <AIAnswer text={lastApp.md} /> : <Text style={{ color: c.text, fontSize: 24, lineHeight: 33 }}>{lastApp.text}</Text>}
            </View>
          ) : null}
          {lastApp?.cites?.length ? <CiteChips cites={lastApp.cites} /> : null}
        </ScrollView>

        {pending ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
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

        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
          <TextInput
            testID="voice-type"
            value={typed}
            onChangeText={setTyped}
            placeholder={t('voice.chatPlaceholder')}
            autoFocus={phase !== 'listening'}
            placeholderTextColor={c.textSecondary}
            accessibilityLabel={t('voice.chatPlaceholder')}
            multiline
            returnKeyType="send"
            submitBehavior="submit"
            onSubmitEditing={sendTyped}
            style={{ flex: 1, minWidth: 0, minHeight: 48, maxHeight: 120, borderWidth: 1, borderColor: c.line, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 12, color: c.text, backgroundColor: c.glassFill, fontSize: 18 }}
          />
          <Pressable
            testID="voice-send"
            accessibilityRole="button"
            accessibilityLabel={t('voice.sendBtn')}
            accessibilityState={{ disabled: !typed.trim() }}
            disabled={!typed.trim()}
            onPress={sendTyped}
            style={({ pressed }) => ({ minHeight: 48, paddingHorizontal: 18, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: c.primary, opacity: !typed.trim() ? 0.45 : pressed ? 0.8 : 1 })}>
            <Text style={{ color: c.onPrimary, fontSize: 17, fontWeight: '700' }}>{t('voice.sendBtn')}</Text>
          </Pressable>
        </View>

        <Text accessibilityElementsHidden importantForAccessibility="no" style={[Type.headline, { color: c.textSecondary, textAlign: 'center' }]}>
          {status}
        </Text>
        {perm && perm !== 'unavailable' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <SmallButton label={t('voice.repeatBtn')} onPress={() => say(lastSaid.current || t('voice.nothingToRepeat'))} />
            <Pressable
              testID="voice-mic"
              accessibilityRole="button"
              accessibilityLabel={phase === 'listening' ? t('voice.stopListening') : t('voice.talk')}
              accessibilityState={{ selected: phase === 'listening' }}
              onPress={micTap}
              style={({ pressed }) => ({
                width: 92,
                height: 92,
                borderRadius: 46,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: phase === 'listening' ? c.human : c.primary,
                borderWidth: phase === 'listening' ? 5 : 0,
                borderColor: c.text,
                opacity: pressed ? 0.8 : 1,
              })}>
              <Text accessible={false} style={{ fontSize: 40 }}>
                {phase === 'listening' ? '⏹' : '🎙️'}
              </Text>
            </Pressable>
            <SmallButton label={slow ? t('voice.normalBtn') : t('voice.slowerBtn')} onPress={() => setVoicePrefs({ slow: !slow })} selected={slow} />
          </View>
        ) : null}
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
        minHeight: 56,
        borderRadius: 28,
        paddingHorizontal: 16,
        backgroundColor: color,
        borderWidth: 1,
        borderColor: c.line,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.8 : 1,
      })}>
      <Text style={{ color: fg, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>{label}</Text>
    </Pressable>
  );
}

function SmallButton({ label, onPress, selected }: { label: string; onPress: () => void; selected?: boolean }) {
  const c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 52,
        borderRadius: 26,
        paddingHorizontal: 10,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: selected ? c.primarySoft : c.glassFill,
        borderWidth: 1,
        borderColor: c.line,
        opacity: pressed ? 0.8 : 1,
      })}>
      <Text style={[Type.headline, { color: c.text, textAlign: 'center' }]}>{label}</Text>
    </Pressable>
  );
}
