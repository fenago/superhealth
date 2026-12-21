import { useSegments } from 'expo-router';
import { Component, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/calm';
import { GlassButton, useReduceMotion } from '@/components/glass';
import { EmergencyLink } from '@/components/safety-bar';
import { OnScene } from '@/components/scene';
import { BottomTabInset, Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { lastCheckLog, phoneFacts } from '@/lib/check-log';
import { note, noteReport, recentErrors, sendWaiting } from '@/lib/error-report';
import { useFloatShown } from '@/lib/float-buttons';
import { press } from '@/lib/haptics';
import { sendProblem, type Problem } from '@/lib/problem-send';
import { setReportFlag, useReportFlag } from '@/lib/report-flag';
import { useVoicePrefs } from '@/lib/voice-mode';

export { setReportFlag, useReportFlag };

// Anything in the app (the "stopped working" screen) can open the form that is on screen now.
let opener: ((screen?: string) => void) | null = null;
export const openReport = (screen?: string) => opener?.(screen);

async function takePicture(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    return await (require('react-native-view-shot') as typeof import('react-native-view-shot')).captureScreen({ format: 'jpg', quality: 0.8, result: 'tmpfile' });
  } catch (e) {
    console.warn('report picture', e);
    return null;
  }
}

/** The same button for the top row of a setup screen, where the floating one stays away. Opens the form that is there already. */
export function ReportTop() {
  const t = useT();
  if (!useReportFlag()) return null;
  return (
    <Pressable
      testID="report-top"
      accessibilityRole="button"
      accessibilityLabel={t('problem.button')}
      accessibilityHint={t('problem.hint')}
      onPress={() => {
        press();
        openReport();
      }}
      style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
      <Icon sf="exclamationmark.bubble" size={20} color={OnScene.soft} />
    </Pressable>
  );
}

/** Calls back when the person takes a screenshot. Android before 14 would need access to all photos for this, so it's left out there. */
function useScreenshot(then: () => void, active: boolean) {
  const cb = useRef(then);
  useEffect(() => {
    cb.current = then;
  });
  useEffect(() => {
    if (!active || Platform.OS === 'web' || (Platform.OS === 'android' && Number(Platform.Version) < 34)) return;
    try {
      const sub = (require('expo-screen-capture') as typeof import('expo-screen-capture')).addScreenshotListener(() => cb.current());
      return () => sub.remove();
    } catch {
      return;
    }
  }, [active]);
}

/**
 * "Report a problem" on every screen: a small round button above the chat button (`header`: a plain icon for the top
 * of the chat), and an offer right after the person takes a screenshot. It takes a picture of the screen before
 * anything covers it, then shows all that would be sent. Sending always happens in the person's own email or share sheet.
 */
export function ReportProblem({ active = true, header }: { active?: boolean; header?: boolean }) {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const flag = useReportFlag();
  const shown = useFloatShown();
  const { fab } = useVoicePrefs();
  const segments = useSegments();
  // The kind of screen ("/thing/[id]"), not which record is open.
  const screen = `/${segments.filter((s) => !s.startsWith('(')).join('/')}`;
  // Ask has no chat button there, and its message box is higher up: sit in the gap under the box.
  const onAsk = screen === '/ask' || screen === '/tools/chat';
  const [form, setForm] = useState<{ picture: string | null; screen: string } | null>(null);
  const [offer, setOffer] = useState<{ picture: string | null } | null>(null);
  const busy = useRef(false);

  const open = async (ready?: { picture: string | null }, broke?: string) => {
    if (busy.current) return;
    busy.current = true;
    const picture = ready ? ready.picture : await takePicture();
    setOffer(null);
    setForm({ picture, screen: broke ?? screen });
    busy.current = false;
  };
  useScreenshot(() => {
    if (form) return;
    takePicture().then((picture) => setOffer({ picture }));
  }, active);
  useEffect(() => {
    if (!offer) return;
    const id = setTimeout(() => setOffer(null), 8000);
    return () => clearTimeout(id);
  }, [offer]);
  useEffect(() => {
    if (!active) return;
    const before = opener;
    const mine = (s?: string) => void open(undefined, s);
    opener = mine;
    return () => {
      if (opener === mine) opener = before;
    };
  });

  if (!active) return null;
  const button = (
    <Pressable
      testID="report-problem"
      accessibilityRole="button"
      accessibilityLabel={t('problem.button')}
      accessibilityHint={t('problem.hint')}
      hitSlop={header ? 0 : 6}
      onPress={() => {
        press();
        open();
      }}
      style={({ pressed }) => ({
        width: header ? 44 : 38,
        height: header ? 44 : 38,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: header ? 'transparent' : c.glassFillOpaque,
        borderWidth: header ? 0 : 1,
        borderColor: c.line,
        opacity: pressed ? 0.6 : 0.92,
      })}>
      <Icon sf="exclamationmark.bubble.fill" size={header ? 19 : 18} color={c.accent} />
    </Pressable>
  );
  return (
    <>
      {header ? button : flag && shown ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', right: 25, bottom: insets.bottom + (onAsk ? BottomTabInset + 4 : (Platform.OS === 'android' ? 92 : 62) + (fab ? 68 : 0)) }}>
          {button}
        </View>
      ) : null}
      {offer ? (
        <View
          accessibilityLiveRegion="polite"
          style={{ position: 'absolute', left: 16, right: 16, top: header ? 48 : insets.top + 56, zIndex: 10, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, paddingStart: 16, borderRadius: Radius.tile, backgroundColor: c.glassFillOpaque, borderWidth: 1, borderColor: c.line }}>
          <Text style={[Type.body, { color: c.text, flex: 1 }]}>{t('problem.shot')}</Text>
          <GlassButton testID="report-offer" title={t('problem.shotGo')} variant="glass" onPress={() => open(offer)} />
        </View>
      ) : null}
      {form ? <ReportForm picture={form.picture} screen={form.screen} onClose={() => setForm(null)} /> : null}
    </>
  );
}

function ReportForm({ picture, screen, onClose }: { picture: string | null; screen: string; onClose: () => void }) {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const reduce = useReduceMotion();
  const [start] = useState(() => ({ id: `SH-${Date.now().toString(36).slice(-6).toUpperCase()}`, errors: recentErrors(), facts: phoneFacts(), log: lastCheckLog() }));
  const [text, setText] = useState('');
  const [withPicture, setWithPicture] = useState(true);
  const [withLog, setWithLog] = useState(true);
  const [state, setState] = useState<{ k: 'edit' | 'busy' | 'sent' | 'shared' | 'cancelled' } | { k: 'failed'; why: string }>({ k: 'edit' });
  const [mail, setMail] = useState(true);
  useEffect(() => {
    (require('expo-mail-composer') as typeof import('expo-mail-composer')).isAvailableAsync().then(setMail, () => setMail(false));
  }, []);

  const details = [
    `${t('problem.number', { id: start.id })}`,
    `Screen: ${screen}`,
    `App: ${start.facts.app}`,
    `Phone: ${start.facts.phone}, ${start.facts.system}`,
    ...start.errors.slice(0, 6).map((e) => `${new Date(e.at).toISOString().slice(11, 19)} ${e.where}: ${e.name}: ${e.message}${e.stack ? `\n${e.stack.split('\n').slice(0, 3).join('\n')}` : ''}`),
  ].join('\n');

  const send = async () => {
    setState({ k: 'busy' });
    const p: Problem = { id: start.id, text: text.trim(), details, picture: withPicture ? picture : null, log: withLog ? (start.log?.uri ?? null) : null };
    try {
      const how = await sendProblem(p, mail);
      setState({ k: how });
      if (how !== 'cancelled') {
        noteReport(start.id);
        sendWaiting();
      }
    } catch (e) {
      const x = note(e, 'problem report');
      setState({ k: 'failed', why: x.message });
    }
  };

  const h = [Type.headline, { color: c.text }] as const;
  const small = [Type.footnote, { color: c.textSecondary }] as const;
  const box = { gap: 8, padding: 14, borderRadius: Radius.tile, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface } as const;
  const toggle = (title: string, value: boolean, set: (v: boolean) => void, testID: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text style={[...h, { flex: 1 }]}>{title}</Text>
      <Switch testID={testID} accessibilityLabel={title} value={value} onValueChange={set} />
    </View>
  );
  const done = state.k === 'sent';
  return (
    <Modal visible animationType={reduce ? 'none' : 'slide'} onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: c.background }}>
        <View accessibilityViewIsModal testID="report-form" style={{ flex: 1, paddingTop: insets.top }}>
          <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 }}>
            <Pressable testID="report-close" accessibilityRole="button" accessibilityLabel={t('problem.close')} onPress={onClose} style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
              <Icon sf="xmark" size={18} color={c.text} />
            </Pressable>
            <Text accessibilityRole="header" numberOfLines={1} style={[Type.headline, { color: c.text, flex: 1, textAlign: 'center' }]}>{t('problem.button')}</Text>
            <EmergencyLink compact />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 14 }}>
            {done ? (
              <View style={box}>
                <Text accessibilityLiveRegion="polite" style={h}>{t('problem.sent')}</Text>
                <Text selectable style={small}>{t('problem.number', { id: start.id })}</Text>
                <GlassButton title={t('problem.close')} onPress={onClose} />
              </View>
            ) : (
              <>
                <Text style={[Type.body, { color: c.text }]}>{t('problem.intro')}</Text>
                <Text style={h}>{t('problem.what')}</Text>
                <TextInput
                  testID="report-text"
                  accessibilityLabel={t('problem.what')}
                  value={text}
                  onChangeText={setText}
                  multiline
                  maxLength={2000}
                  placeholder={t('problem.whatPh')}
                  placeholderTextColor={c.textSecondary}
                  style={{ minHeight: 96, textAlignVertical: 'top', backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.sm, padding: 12, fontSize: 17, color: c.text }}
                />
                <GlassButton testID="report-send" title={t('problem.send')} icon="paperplane.fill" loading={state.k === 'busy'} onPress={send} />
                <Text style={small}>{t(mail ? 'problem.sendNote' : 'problem.sendNoteShare')}</Text>
                {state.k === 'cancelled' || state.k === 'shared' || state.k === 'failed' ? (
                  <Text accessibilityLiveRegion="polite" style={[Type.body, { color: state.k === 'failed' ? c.danger : c.text }]}>
                    {state.k === 'failed' ? t('problem.failed', { why: state.why }) : t(state.k === 'shared' ? 'problem.shared' : 'problem.notSent')}
                  </Text>
                ) : null}
                <View style={box}>
                  {picture ? (
                    <>
                      {toggle(t('problem.picture'), withPicture, setWithPicture, 'report-picture')}
                      <Text style={small}>{t('problem.pictureNote')}</Text>
                      {withPicture ? <Image accessibilityLabel={t('problem.picture')} source={{ uri: picture }} resizeMode="contain" style={{ width: '100%', height: 420, borderRadius: Radius.sm, backgroundColor: c.backgroundSelected }} /> : null}
                    </>
                  ) : (
                    <Text style={small}>{t('problem.noPicture')}</Text>
                  )}
                </View>
                {start.log ? (
                  <View style={box}>
                    {toggle(t('problem.log'), withLog, setWithLog, 'report-log')}
                    <Text style={small}>{t('problem.logNote')}</Text>
                  </View>
                ) : null}
                <View style={box}>
                  <Text style={h}>{t('problem.details')}</Text>
                  <Text style={small}>{t('problem.detailsNote')}</Text>
                  <Text selectable style={[Type.footnote, { color: c.text }]}>{details}</Text>
                </View>
              </>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Catches a screen that crashes while drawing: instead of the whole app closing, a plain message, "Try again" and the report. */
export class ScreenGuard extends Component<{ children: ReactNode; quiet?: boolean }, { broke: boolean; part: string }> {
  state = { broke: false, part: '' };
  static getDerivedStateFromError() {
    return { broke: true };
  }
  componentDidCatch(e: unknown, info: { componentStack?: string | null }) {
    // The names of the pieces that broke, from the code: after a crash the app no longer knows which screen was open.
    const part = [...(info.componentStack ?? '').matchAll(/^\s*(?:at|in) ([A-Za-z]\w{0,40})/gm)].slice(0, 3).map((m) => m[1]).join(' < ');
    this.setState({ part });
    note(e, 'screen', false, part);
  }
  render() {
    if (!this.state.broke) return this.props.children;
    return this.props.quiet ? null : <Broke part={this.state.part} onAgain={() => this.setState({ broke: false })} />;
  }
}

function Broke({ part, onAgain }: { part: string; onAgain: () => void }) {
  const c = useTheme();
  const t = useT();
  return (
    <View testID="screen-broke" style={{ flex: 1, justifyContent: 'center', gap: 14, padding: 24, backgroundColor: c.background }}>
      <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>{t('problem.broke')}</Text>
      <Text style={[Type.body, { color: c.text }]}>{t('problem.brokeSub')}</Text>
      <GlassButton title={t('problem.again')} onPress={onAgain} />
      <GlassButton title={t('problem.button')} variant="glass" onPress={() => openReport(`stopped working: ${part}`)} />
      <EmergencyLink />
    </View>
  );
}

