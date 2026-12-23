import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Switch, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { AIAnswer, AIGate, FeatureChips } from '@/components/ai-ui';
import { AnswerFeedback } from '@/components/answer-feedback';
import { Icon } from '@/components/calm';
import { LearnedChip } from '@/components/care-ui';
import { CiteChips } from '@/components/cite-chips';
import { ContextDetails, ContextToggle } from '@/components/context-meter';
import { CopyTap } from '@/components/copy-tap';
import { GlassButton } from '@/components/glass';
import { AnswerGraphVisuals } from '@/components/graph-ui/answer-visuals';
import { Markdown } from '@/components/markdown';
import { ModelChoices, ModelToggle } from '@/components/model-picker';
import { RedFlagCard } from '@/components/red-flag-card';
import { Card, Chip, Muted } from '@/components/ui';
import { Fonts, MaxContentWidth, Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { describeSuggestion } from '@/lib/agent';
import { aiDownloaded, aiReady, aiSupported, cloudProvider, startAI, useAI, usingCloud } from '@/lib/ai';
import { warmAI } from '@/lib/ai-ask';
import { noteChatCorrection, tapInAnswer, type RatedAnswer } from '@/lib/answer-feedback';
import { answerHomeTest, answerMemory, answerPlan, compactChat, newChat, openChatLink, sendChat, setUseProfile, stopChat, useChat, type Msg } from '@/lib/chat';
import { cloudAllows } from '@/lib/consent';
import type { Cite } from '@/lib/graph';
import { press } from '@/lib/haptics';
import { useCloudLists, useModelNow } from '@/lib/model-now';
import { useLang } from '@/lib/i18n';
import { displayName, useMemory } from '@/lib/memory';
import { usePeople } from '@/lib/people';
import { currentPersona, usePersona } from '@/lib/persona';
import { askSpeechPermission, speechPermission, useDictation, type SpeechPerm } from '@/lib/voice';
import { closeVoiceMode, setVoicePrefs, stopSaying, useVoiceOpen, useVoicePrefs } from '@/lib/voice-mode';

const NO_CITES: Cite[] = [];
/** Places to start: the whole record first, then the three promises, then a tour. */
const STARTS: MessageKey[] = ['voice.cxStart_whole', 'voice.start_doctor', 'voice.start_medicine', 'voice.start_labs', 'voice.start_help'];

/**
 * The chat screen, the same in the Ask tab and over any page (voice-mode.tsx): messages on top, one row at
 * the bottom to type, talk or stop. The conversation itself lives in lib/chat.ts, so both show the same one.
 * The keyboard goes away on send, on scrolling, and on tapping the messages.
 *
 * sheet: shown over a page. top/bottom: room for the header and the tab bar. q: a question to ask at once.
 * talk: start the mic at once.
 */
export function ChatPanel({ sheet, top = 0, bottom, q, talk }: { sheet?: boolean; top?: number; bottom: number; q?: string; talk?: boolean }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const ai = useAI();
  const ready = aiReady(ai);
  const chat = useChat();
  const { msgs, asking } = chat;
  const { people, active } = usePeople();
  const person = people.find((p) => p.id === active);
  const name = displayName(useMemory());
  const persona = currentPersona(usePersona());
  const { muted, slow } = useVoicePrefs();
  const sheetOpen = useVoiceOpen();
  const reduce = useReducedMotion();
  const provider = cloudProvider(ai);
  // "Knows your whole health record" is only true when the AI can answer: until then, say what works now.
  const [onPhone, setOnPhone] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    aiDownloaded()
      .then((x) => live && setOnPhone(x))
      .catch(() => live && setOnPhone(false));
    return () => {
      live = false;
    };
  }, [ai.status, ai.deviceModel]);
  const aiOff = !ready && (ai.status === 'downloading' || ai.status === 'error' || ai.hold === 'memory' || onPhone === false || !aiSupported());

  const [text, setText] = useState('');
  /** What is open above the box: the menu, what the AI read, or the models. One at a time. */
  const [panel, setPanel] = useState<'menu' | 'context' | 'model' | null>(null);
  const toggle = (p: 'menu' | 'context' | 'model') => {
    Keyboard.dismiss();
    setPanel((x) => (x === p ? null : p));
  };
  const menu = panel === 'menu';
  const lists = useCloudLists();
  const now = useModelNow(lists);
  const { height } = useWindowDimensions();
  const [keys, setKeys] = useState(false);
  const [perm, setPerm] = useState<SpeechPerm | null>(null);
  const [askedMic, setAskedMic] = useState(false);

  const model = provider ?? ai.deviceModel ?? null;
  const send = (s: string, spoken = false) => {
    if (!s.trim()) return;
    // "No, I stopped that" right after an answer: kept as a correction of that answer (answer-feedback.ts).
    if (!asking) {
      const prev = msgs[msgs.length - 1];
      const q0 = msgs[msgs.length - 2];
      noteChatCorrection({ person: chat.personId, said: s, prev, asked: q0?.role === 'me' ? q0.text : undefined, model });
    }
    Keyboard.dismiss();
    setPanel(null);
    setText('');
    void sendChat(s, { lang, spoken });
  };

  /* ---- the keyboard: less room is needed under the box while it is up (it covers the tab bar) ---- */
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const a = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeys(true));
    const b = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeys(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);

  /* ---- the AI: wake it when the chat opens, and let it read its instructions while the person types ---- */
  useEffect(() => {
    // hold: it was just refused (not enough free memory, say). Starting again at once would loop forever.
    if (aiSupported() && ai.status === 'off' && ai.hold === 'none') void aiDownloaded().then((d) => void (d && startAI()));
  }, [ai.status, ai.hold]);
  useEffect(() => {
    if (ai.status === 'ready' && !provider) warmAI({ chatId: chat.chatId, lang, useProfile: chat.useProfile });
  }, [chat.chatId, ai.status, provider, lang, chat.useProfile]);

  /* ---- the mic ---- */
  const said = (s: string) => (text.trim() ? setText((x) => `${x.trim()} ${s}`) : send(s, true));
  const d = useDictation(said, lang);
  const dRef = useRef(d);
  useEffect(() => {
    dRef.current = d;
  });
  const listen = useCallback(async () => {
    const p = await speechPermission();
    setPerm(p);
    const ok = p === 'ask' ? await askSpeechPermission() : p;
    setPerm(ok);
    if (ok !== 'granted') return setAskedMic(true);
    setAskedMic(false);
    press();
    stopSaying();
    Keyboard.dismiss();
    dRef.current.start();
  }, []);
  const startTalk = useRef(!!talk);
  useEffect(() => {
    if (startTalk.current) {
      startTalk.current = false;
      void listen();
    } else void speechPermission().then(setPerm);
    return () => {
      dRef.current.stop();
      stopSaying();
    };
  }, [listen]);
  // Hands-free: a spoken question was answered out loud, so listen for the next one.
  const heardN = useRef(chat.listenN);
  useEffect(() => {
    if (chat.listenN === heardN.current) return;
    heardN.current = chat.listenN;
    if (!sheet && sheetOpen) return;
    const id = setTimeout(() => void listen(), 0);
    return () => clearTimeout(id);
  }, [chat.listenN, listen, sheet, sheetOpen]);

  /* ---- a question passed in ("Ask about this") ---- */
  const asked = useRef('');
  useEffect(() => {
    if (!q || asked.current === q || asking) return;
    asked.current = q;
    void sendChat(q, { lang });
  }, [q, asking, lang]);

  /* ---- scrolling: the newest question sits at the top with its answer under it ---- */
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const size = useRef({ view: 0, content: 0, mine: 0 });
  const toNewest = useCallback(
    (animated = true) => {
      const { view, content, mine } = size.current;
      scroll.current?.scrollTo({ y: Math.max(0, Math.min(mine - 8, content - view)), animated: animated && !reduce });
    },
    [reduce],
  );
  useEffect(() => {
    const id = setTimeout(() => toNewest(), 60);
    return () => clearTimeout(id);
  }, [msgs.length, asking, toNewest]);
  const lastMine = msgs.reduce((k, m, i) => (m.role === 'me' ? i : k), -1);

  const round = { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' } as const;
  const knows = chat.useProfile ? (active === 'me' || !person ? t('voice.cxKnows') : t('voice.cxKnowsName', { name: person.name })) : t('voice.cxPrivate');
  const canSend = !!text.trim() && !asking;

  return (
    <KeyboardAvoidingView testID={sheet ? 'voice-sheet' : 'chat-page'} behavior={Platform.OS === 'ios' || sheet ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView
        ref={scroll}
        testID="chat-messages"
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        onLayout={(e) => void (size.current.view = e.nativeEvent.layout.height)}
        onContentSizeChange={(_, h) => void (size.current.content = h)}
        contentContainerStyle={{ flexGrow: 1, paddingTop: top + 12, paddingBottom: 16, paddingHorizontal: 16, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center', gap: 14 }}>
        {msgs.length === 0 ? (
          <View testID="chat-start" style={{ gap: 14, paddingTop: 8 }}>
            <Text accessibilityRole="header" maxFontSizeMultiplier={1.6} style={{ color: c.text, fontFamily: Fonts.serif, fontSize: 30, lineHeight: 36 }}>
              {name && active === 'me' ? t('voice.greet', { name }) : t('voice.greetNoName')}
            </Text>
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('voice.greetSub')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {STARTS.map((k) => (
                <Chip key={k} label={t(k)} onPress={() => send(t(k))} />
              ))}
            </View>
            {!ready ? (
              <View style={{ gap: 10 }}>
                <Muted testID="chat-ai-off">{t('voice.cxOffNote')}</Muted>
                <AIGate>{null}</AIGate>
              </View>
            ) : null}
          </View>
        ) : null}

        {msgs.map((m, i) =>
          m.role === 'me' ? (
            <View key={i} onLayout={i === lastMine ? (e) => void (size.current.mine = e.nativeEvent.layout.y) : undefined} style={{ gap: 10 }}>
              <CopyTap text={m.text} testID={`chat-me-${i}`} style={{ alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: c.primary, borderRadius: Radius.card, borderBottomEndRadius: 6, paddingVertical: 10, paddingHorizontal: 14 }}>
                <Text style={[Type.body, { color: c.onPrimary }]}>{m.text}</Text>
              </CopyTap>
              {m.flag ? <RedFlagCard flag={m.flag} note={t('safety.rfAnswerBelow')} /> : null}
            </View>
          ) : (
            <Answer key={i} m={m} asked={msgs[i - 1]} last={i === msgs.length - 1} personId={chat.personId} personName={person?.name ?? ''} onQuick={send} model={model} useProfile={chat.useProfile} />
          ),
        )}

        {asking ? (
          <View style={{ gap: 10 }}>
            {chat.checking.length ? <Text style={[Type.footnote, { color: c.primary, fontWeight: '700' }]}>{t('toolsa.chatChecking', { list: chat.checking.join(' · ') })}</Text> : null}
            <AIAnswer text={chat.live} busy stage={chat.stage} onStop={stopChat} noStop />
            {chat.early?.cites.length ? <CiteChips cites={chat.early.cites} /> : null}
          </View>
        ) : null}
        {chat.note ? <Muted testID="chat-stopped">{chat.note}</Muted> : null}
        {msgs.length && !asking ? <Muted style={{ fontSize: 12.5, textAlign: 'center' }}>{t('safety.aiMistakes')}</Muted> : null}
      </ScrollView>

      <View style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: keys ? 8 : bottom + 8, gap: 8, borderTopWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.background, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' }}>
        {askedMic && perm !== 'granted' ? (
          <View testID="voice-perm" style={{ gap: 10, padding: 14, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
            <Text style={[Type.footnote, { color: c.text }]}>{perm === 'unavailable' ? t('voice.notAvailable') : t('voice.permBlocked')}</Text>
            {perm === 'unavailable' ? null : <GlassButton title={t('voice.openSettings')} onPress={() => void Linking.openSettings().catch(() => {})} />}
          </View>
        ) : null}

        {menu ? (
          <View testID="chat-menu" style={{ borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke, paddingHorizontal: 14, paddingVertical: 4 }}>
            <SwitchRow testID="chat-profile" label={t('voice.cxUseRecords')} sub={chat.useProfile ? (usingCloud(ai) ? (cloudAllows('list') ? t('toolsa.chatProfileOnCloud') : t('toolsa.chatProfileOnLocalOnly')) : t('toolsa.chatProfileOnDevice')) : t('toolsa.chatProfileOff')} value={chat.useProfile} onChange={setUseProfile} />
            <SwitchRow
              testID="chat-sound"
              label={t('voice.cxSound')}
              sub={t('voice.soundHint')}
              value={!muted}
              onChange={(on) => {
                if (!on) stopSaying();
                void setVoicePrefs({ muted: !on });
              }}
            />
            {!muted ? <SwitchRow testID="chat-slow" label={t('voice.slowTitle')} value={slow} onChange={(on) => void setVoicePrefs({ slow: on })} /> : null}
            <LinkRow testID="chat-engine" label={ready ? t('toolsa.chatUsing', { engine: provider ? now.name : t('toolsa.chatOnPhone', { model: now.name }) }) : t('voice.cxTurnOn')} onPress={() => setPanel('model')} />
            <LinkRow testID="chat-persona" label={t('toolsa.chatPersonality', { name: persona.name })} onPress={() => openChatLink({ label: '', href: '/tools/persona' })} />
          </View>
        ) : null}

        {panel === 'context' || panel === 'model' ? (
          <ScrollView
            testID="chat-peek"
            keyboardShouldPersistTaps="handled"
            style={{ maxHeight: height * 0.5, flexGrow: 0, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}
            contentContainerStyle={{ paddingHorizontal: 14 }}>
            {panel === 'context' ? (
              <ContextDetails use={chat.ctx} limit={now.window} model={now.name} knows={aiOff ? t('voice.cxKnowsOff') : knows} canCompact={msgs.length - chat.from >= 2 && !asking} compacting={chat.compacting} summary={chat.summary} onCompact={() => void compactChat()} />
            ) : (
              <ModelChoices lists={lists} locked={asking} onSettings={() => openChatLink({ label: '', href: '/tools/ai-settings' })} />
            )}
          </ScrollView>
        ) : null}

        {/* Before the first question, in a private chat, or with the AI off: what the AI knows or can do now. */}
        {!panel && (aiOff || !msgs.length || !chat.useProfile) ? (
          <Text testID="chat-knows" style={[Type.caption1, { color: c.textSecondary, fontWeight: '400', paddingHorizontal: 4 }]}>{aiOff ? t('voice.cxKnowsOff') : knows}</Text>
        ) : null}

        {/* One quiet line: how full the AI's window is, which model answers, then New chat and the menu. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 4 }}>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 14 }}>
            <ContextToggle use={chat.ctx} limit={now.window} open={panel === 'context'} onPress={() => toggle('context')} />
            <ModelToggle name={now.name} open={panel === 'model'} onPress={() => toggle('model')} />
          </View>
          {msgs.length ? (
            <Pressable testID="chat-new" accessibilityRole="button" onPress={newChat} hitSlop={10} style={{ minHeight: 28, justifyContent: 'center' }}>
              <Text style={[Type.caption1, { color: c.link, fontWeight: '700' }]}>{t('toolsa.chatNew')}</Text>
            </Pressable>
          ) : null}
          <Pressable
            testID="chat-more"
            accessibilityRole="button"
            accessibilityLabel={t('voice.cxMenu')}
            accessibilityState={{ expanded: menu }}
            onPress={() => toggle('menu')}
            hitSlop={10}
            style={{ minHeight: 28, minWidth: 28, alignItems: 'center', justifyContent: 'center' }}>
            <Icon sf={menu ? 'xmark' : 'ellipsis'} size={17} color={c.text} />
          </Pressable>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
          {d.listening ? (
            <View testID="voice-partial" accessibilityLiveRegion="polite" style={{ flex: 1, minHeight: 44, justifyContent: 'center', borderWidth: 1, borderColor: c.human, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 10 }}>
              <Text style={[Type.body, { color: d.partial ? c.text : c.textSecondary }]}>{d.partial || t('voice.listening')}</Text>
            </View>
          ) : (
            <TextInput
              testID="chat-input"
              value={text}
              onChangeText={setText}
              onFocus={() => setPanel(null)}
              placeholder={t('voice.askAnything')}
              placeholderTextColor={c.textSecondary}
              accessibilityLabel={t('voice.chatPlaceholder')}
              multiline
              autoCorrect={false} // it turns "a1c" into "A12" and rewrites medicine names
              returnKeyType="send"
              submitBehavior="submit"
              // The box's own words: when someone types fast, `text` can still be missing the last one.
              onSubmitEditing={(e) => {
                const said = e.nativeEvent.text || text;
                if (said.trim() && !asking) send(said);
              }}
              style={{ flex: 1, minWidth: 0, minHeight: 44, maxHeight: 120, borderWidth: 0.5, borderColor: c.glassStroke, borderRadius: 22, paddingHorizontal: 16, paddingTop: 11, paddingBottom: 11, color: c.text, backgroundColor: c.glassFill, fontSize: 16 }}
            />
          )}
          {perm !== null && perm !== 'unavailable' && !asking ? (
            <Pressable
              testID="chat-mic"
              accessibilityRole="button"
              accessibilityLabel={d.listening ? t('voice.stopListening') : t('voice.talk')}
              accessibilityState={{ selected: d.listening }}
              onPress={() => (d.listening ? d.stop() : void listen())}
              style={({ pressed }) => ({ ...round, backgroundColor: d.listening ? c.human : c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke, opacity: pressed ? 0.7 : 1 })}>
              <Icon sf={d.listening ? 'stop.fill' : 'mic.fill'} size={18} color={d.listening ? c.onPrimary : c.text} />
            </Pressable>
          ) : null}
          {asking ? (
            <Pressable testID="chat-stop" accessibilityRole="button" accessibilityLabel={t('ai.stop')} accessibilityHint={t('ai.stopHint')} onPress={stopChat} style={({ pressed }) => ({ ...round, backgroundColor: c.danger, opacity: pressed ? 0.7 : 1 })}>
              <Icon sf="stop.fill" size={18} color={c.onPrimary} />
            </Pressable>
          ) : d.listening ? null : (
            <Pressable
              testID="chat-send"
              accessibilityRole="button"
              accessibilityLabel={t('voice.sendBtn')}
              accessibilityState={{ disabled: !canSend }}
              disabled={!canSend}
              onPress={() => {
                press();
                send(text);
              }}
              style={({ pressed }) => ({ ...round, backgroundColor: c.primary, opacity: canSend ? (pressed ? 0.7 : 1) : 0.4 })}>
              <Icon sf="arrow.up" size={18} color={c.onPrimary} />
            </Pressable>
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

/** One answer: the words, then what it came from, then what to tap. */
function Answer({ m, asked, last, personId, personName, onQuick, model, useProfile }: { m: Msg; asked?: Msg; last: boolean; personId: string; personName: string; onQuick: (s: string) => void; model: string | null; useProfile: boolean }) {
  const c = useTheme();
  const t = useT();
  // What the feedback and the taps are kept with: the question, the answer, the records it cited, the model.
  const rated: RatedAnswer | null = m.by === 'ai' && asked?.role === 'me' ? { person: personId, answerAt: m.at, question: asked.text, answer: m.text, refs: (m.cites ?? NO_CITES).map((x) => x.ref), model } : null;
  return (
    <View testID={last ? 'chat-last' : undefined} style={{ gap: 8 }}>
      {m.checked?.length ? (
        <Text testID="checked-sensors" style={{ color: c.textSecondary, fontSize: 12.5 }}>
          {t('toolsa.chatChecked', { list: m.checked.join(' · ') })}
        </Text>
      ) : null}
      {m.by === 'ai' ? (
        <AIAnswer text={m.text} emergency={!!asked?.flag} />
      ) : (
        <View testID="chat-app-says" style={{ paddingVertical: 4 }}>
          <Markdown text={m.text} />
        </View>
      )}
      {m.links?.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {m.links.map((l) => (
            <Pressable
              key={l.label}
              testID="chat-link"
              accessibilityRole="button"
              onPress={() => {
                press();
                if (rated && l.href) tapInAnswer(rated, l.href);
                openChatLink(l);
              }}
              style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 16, justifyContent: 'center', borderRadius: Radius.pill, backgroundColor: c.primary, opacity: pressed ? 0.75 : 1 })}>
              <Text style={[Type.subheadline, { color: c.onPrimary, fontWeight: '600' }]}>{l.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {m.cites?.length ? <CiteChips cites={m.cites} /> : null}
      {m.lists ? (
        <Card style={{ gap: 8 }} testID="chat-lists">
          <Text style={[Type.headline, { color: c.text }]}>{t('voice.cxYourRecord')}</Text>
          <Markdown text={m.lists} />
        </Card>
      ) : null}
      {m.by === 'ai' ? <AnswerGraphVisuals question={asked?.role === 'me' ? asked.text : ''} answer={m.text} cites={m.cites ?? NO_CITES} /> : null}
      {m.actions?.length ? <FeatureChips features={m.actions} onOpen={rated ? (f) => tapInAnswer(rated, f.route, f.promise) : undefined} /> : null}
      {rated ? <AnswerFeedback a={rated} useProfile={useProfile} /> : null}
      {last && m.quick?.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {m.quick.map((s) => (
            <Chip key={s} label={s === asked?.text ? t('voice.cxTryAgain') : s} onPress={() => onQuick(s)} />
          ))}
        </View>
      ) : null}
      {m.learned ? <LearnedChip count={m.learned} personId={personId} /> : null}
      {m.homeTest && !m.homeSaved ? (
        <View testID="hometest-card" style={{ gap: 8, padding: 14, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 1, borderColor: c.primary }}>
          <Text style={[Type.headline, { color: c.text }]}>{t('hometests.chatSaveQ')}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <GlassButton testID="hometest-save" title={t('hometests.chatSave')} onPress={() => void answerHomeTest(m.at, true)} style={{ flex: 1 }} />
            <GlassButton title={t('hometests.chatNotNow')} variant="glass" onPress={() => void answerHomeTest(m.at, false)} style={{ flex: 1 }} />
          </View>
        </View>
      ) : m.homeSaved ? (
        <Text testID="hometest-saved" accessibilityLiveRegion="polite" style={{ color: m.homeSaved === 'fail' ? c.danger : c.textSecondary, fontSize: 13 }}>
          {t(m.homeSaved === 'yes' ? 'hometests.chatSaved' : m.homeSaved === 'no' ? 'hometests.chatNotSaved' : 'hometests.saveFail')}
        </Text>
      ) : null}
      {m.plan && !m.planSaved ? (
        <View testID="plan-card" style={{ gap: 8, padding: 14, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 1, borderColor: c.primary }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <GlassButton testID="plan-save" title={t('diabetes.chatPlanSave')} onPress={() => void answerPlan(m.at, true)} style={{ flex: 1 }} />
            <GlassButton title={t('diabetes.chatPlanNo')} variant="glass" onPress={() => void answerPlan(m.at, false)} style={{ flex: 1 }} />
          </View>
        </View>
      ) : m.planSaved ? (
        <Text testID="plan-saved" accessibilityLiveRegion="polite" style={{ color: m.planSaved === 'fail' ? c.danger : c.textSecondary, fontSize: 13 }}>
          {m.planSaved === 'yes' ? t('diabetes.chatPlanSaved', { plan: m.planText ?? '' }) : t(m.planSaved === 'no' ? 'diabetes.chatPlanNotSaved' : 'diabetes.chatPlanFail')}
        </Text>
      ) : null}
      {m.memory && !m.saved ? (
        <View testID="remember-card" style={{ gap: 8, padding: 14, borderRadius: Radius.card, backgroundColor: c.glassFill, borderWidth: 1, borderColor: c.primary }}>
          <Text style={[Type.headline, { color: c.text }]}>{personId === 'me' ? t('toolsa.chatRememberYou') : t('toolsa.chatRememberName', { name: personName })}</Text>
          {describeSuggestion(m.memory).map((x) => (
            <Text key={x} style={[Type.body, { color: c.text }]}>
              • {x}
            </Text>
          ))}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <GlassButton testID="remember-yes" title={t('toolsa.save')} onPress={() => void answerMemory(m.at, true)} style={{ flex: 1 }} />
            <GlassButton title={t('toolsa.notNow')} variant="glass" onPress={() => void answerMemory(m.at, false)} style={{ flex: 1 }} />
          </View>
        </View>
      ) : m.saved === 'yes' ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            closeVoiceMode();
            router.push('/tools/memory' as never);
          }}>
          <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('toolsa.chatSavedMemory')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function SwitchRow({ label, sub, value, onChange, testID }: { label: string; sub?: string; value: boolean; onChange: (v: boolean) => void; testID: string }) {
  const c = useTheme();
  return (
    <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
      <View style={{ flex: 1 }}>
        <Text style={[Type.subheadline, { color: c.text, fontWeight: '600' }]}>{label}</Text>
        {sub ? <Text style={[Type.caption1, { color: c.textSecondary, fontWeight: '400' }]}>{sub}</Text> : null}
      </View>
      <Switch testID={testID} accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: c.primary }} />
    </View>
  );
}

function LinkRow({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) {
  const c = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" onPress={onPress} style={{ minHeight: 44, justifyContent: 'center' }}>
      <Text style={[Type.subheadline, { color: c.link, fontWeight: '600' }]}>{label}</Text>
    </Pressable>
  );
}
