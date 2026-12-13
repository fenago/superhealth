import AsyncStorage from '@/lib/store';
import { getLocales } from 'expo-localization';
import { router } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useRef, useState, type ComponentRef, type PropsWithChildren } from 'react';
import { AccessibilityInfo, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconBadge } from '@/components/feature-ui';
import { FreeScene } from '@/components/scene';
import { FadeIn, GlassButton, GlassCard, PressableScale } from '@/components/glass';
import { Spacing, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { ACK, useAck } from '@/lib/consent';
import { aiSupported, MODEL, startAI, useAI } from '@/lib/ai';
import { connectHealth, healthAvailable } from '@/lib/health';
import { HEALTH_LINKED_KEY } from '@/lib/memory';
import { LANGS, t, useLang, type Lang } from '@/lib/i18n';

/** 911 and 988 in the person's language (from the shared i18n strings). */
const safetyLine = (lang: Lang) => `${t('emergency', lang)}: ${t('call911', lang)}. ${t('crisis', lang)}: ${t('call988', lang)}.`;

const safety = (lang: Lang): [string, string, string][] => [
  ['stethoscope', '🩺', 'We teach, we don’t diagnose. Ask a doctor or pharmacist before you start, stop or change anything.'],
  ['phone.fill', '📞', safetyLine(lang)],
  ['lock.fill', '🔒', 'Your info stays on your phone. No account needed, no tracking.'],
];

/**
 * How the welcome screens sit on top of the app.
 * First launch: a plain full-screen view inside the app, NOT a native modal. Presenting a native
 * full-screen modal while the tab bar is still mounting (and while the app lock's own modal is
 * presenting/dismissing) left iOS in a half-presented state: the welcome never showed, but an
 * invisible layer swallowed every tap ("Unbalanced calls to begin/end appearance transitions").
 * From More (`forceOpen`) the app is already settled, so a native modal is fine there.
 */
function Shell({ asModal, onRequestClose, children }: PropsWithChildren<{ asModal: boolean; onRequestClose: () => void }>) {
  if (asModal)
    return (
      <Modal animationType="fade" presentationStyle="fullScreen" visible onRequestClose={onRequestClose}>
        {children}
      </Modal>
    );
  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 100, elevation: 100 }]} accessibilityViewIsModal>
      {children}
    </View>
  );
}

/**
 * First launch: language, safety (required), turn on the AI helper, Apple Health, then the get-to-know-you interview.
 * Re-run from More with `?onboarding`; finishing (or "Skip for now") writes ACK.firstRun so it never blocks the app again.
 */
export function FirstRun({ forceOpen, startStep = 0, onClose }: { forceOpen?: boolean; startStep?: number; onClose?: () => void } = {}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const { done, accept } = useAck(ACK.firstRun);
  const { lang, setLang } = useLang();
  const ai = useAI();
  const healthOK = healthAvailable();
  const [rawStep, setStep] = useState(forceOpen ? startStep : 0);
  // Always land on a real step, even if an older value slipped in.
  const step = typeof rawStep === 'number' && rawStep >= 0 && rawStep <= 4 ? rawStep : 0;
  const header = useRef<ComponentRef<typeof Text>>(null);

  // Keep the splash up until we know whether to show the welcome, so nothing half-drawn is tappable.
  // (_layout.tsx also hides it after a short fallback, so it can never stick.)
  useEffect(() => {
    if (done !== null) SplashScreen.hideAsync().catch(() => {});
  }, [done]);

  // Pre-select the phone's language once, if we support it.
  useEffect(() => {
    if (done !== false) return;
    const code = getLocales()[0]?.languageCode;
    if (code === 'es' || code === 'ht') setLang(code as Lang);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  const open = forceOpen || done === false;

  // VoiceOver: start each step on its title, not wherever focus was left.
  useEffect(() => {
    if (!open) return;
    const id = setTimeout(() => {
      if (Platform.OS === 'web' || !header.current) return;
      try {
        AccessibilityInfo.sendAccessibilityEvent(header.current, 'focus');
      } catch {}
    }, 350);
    return () => clearTimeout(id);
  }, [open, step]);

  if (!open) return null;

  const finish = () => {
    if (!forceOpen) accept();
    onClose?.();
  };
  const dots = (
    <View style={{ flexDirection: 'row', gap: 6, justifyContent: 'center' }} accessibilityLabel={`Step ${step + 1} of 5`}>
      {[0, 1, 2, 3, 4].map((i) => (
        <View key={i} style={{ width: i === step ? 22 : 7, height: 7, borderRadius: 4, backgroundColor: i === step ? c.primary : c.line }} />
      ))}
    </View>
  );

  return (
    <Shell asModal={!!forceOpen} onRequestClose={() => onClose?.()}>
      <View style={{ flex: 1, backgroundColor: c.meshBase }}>
        {/* Still picture, no video: one less native view starting up during the first seconds. */}
        <FreeScene still />
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            paddingHorizontal: Spacing.four,
            paddingTop: insets.top + Spacing.four,
            paddingBottom: insets.bottom + Spacing.four,
            gap: Spacing.three,
          }}>
          {/* Always a way out: Close when re-run from More, "Skip for now" on first launch. */}
          <PressableScale
            testID={forceOpen ? 'ob-close' : 'ob-skip'}
            accessibilityRole="button"
            accessibilityLabel={forceOpen ? 'Close' : 'Skip for now'}
            accessibilityHint={forceOpen ? undefined : 'Goes to the app. You can see these screens again in More.'}
            haptic="selection"
            hitSlop={12}
            onPress={() => (forceOpen ? onClose?.() : finish())}
            style={{ alignSelf: 'flex-end', marginBottom: -Spacing.two, paddingVertical: 6, paddingHorizontal: 12 }}>
            <Text style={[Type.headline, { color: c.link }]}>{forceOpen ? 'Close' : 'Skip for now'}</Text>
          </PressableScale>
          {dots}

          {step === 0 ? (
            <FadeIn key="s0" style={{ gap: Spacing.three }}>
              <Text ref={header} accessibilityRole="header" style={[Type.largeTitle, { color: c.text }]}>
                Welcome to Super Health
              </Text>
              <Text style={[Type.body, { color: c.textSecondary }]}>Health care help, in your pocket. First, pick your language.</Text>
              <GlassCard padding={8} gap={0}>
                {LANGS.map((l, i) => (
                  <PressableScale
                    key={l.id}
                    testID={`lang-${l.id}`}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: lang === l.id }}
                    haptic="selection"
                    onPress={() => setLang(l.id)}
                    style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 10, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.line }}>
                    <Text style={[Type.headline, { color: c.text, flex: 1 }]}>{l.label}</Text>
                    {lang === l.id ? <Text style={[Type.headline, { color: c.primary }]}>✓</Text> : null}
                  </PressableScale>
                ))}
              </GlassCard>
              <Text style={[Type.footnote, { color: c.textSecondary }]}>More languages are coming. You can change this any time in More.</Text>
              <Text testID="ob-safety-line" style={[Type.footnote, { color: c.text }]}>
                {safetyLine(lang)}
              </Text>
              <View style={{ flex: 1 }} />
              <GlassButton testID="ob-next" title="Continue" size="lg" onPress={() => setStep(1)} />
            </FadeIn>
          ) : null}

          {step === 1 ? (
            <FadeIn key="s1" style={{ gap: Spacing.three }}>
              <Text ref={header} accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
                Before you start
              </Text>
              {safety(lang).map(([sf, emoji, text]) => (
                <GlassCard key={sf} padding={16} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                  <IconBadge sf={sf} emoji={emoji} tint={sf === 'phone.fill' ? 'danger' : 'primary'} size={42} />
                  <Text style={[Type.callout, { color: c.text, flex: 1 }]}>{text}</Text>
                </GlassCard>
              ))}
              <Text style={[Type.footnote, { color: c.textSecondary }]}>
                By continuing you agree to the Terms of use and Privacy policy. Read them any time in More.
              </Text>
              <View style={{ flex: 1 }} />
              <GlassButton testID="first-run-ok" title="I understand" size="lg" onPress={() => setStep(2)} />
            </FadeIn>
          ) : null}

          {step === 2 ? (
            <FadeIn key="s2" style={{ gap: Spacing.three }}>
              <Text ref={header} accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
                Meet your AI helper
              </Text>
              <GlassCard padding={16} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                <IconBadge sf="sparkles" emoji="✨" size={42} />
                <Text style={[Type.callout, { color: c.text, flex: 1 }]}>
                  Talk to it like a friend who knows health care: bills, medicines, insurance, lab results, or anything else.
                </Text>
              </GlassCard>
              <GlassCard padding={16} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                <IconBadge sf="lock.fill" emoji="🔒" size={42} />
                <Text style={[Type.callout, { color: c.text, flex: 1 }]}>
                  It runs on your phone, so it’s free and private. It needs a one-time {MODEL.sizeGB} GB download. Use Wi-Fi; it keeps going while you set up.
                </Text>
              </GlassCard>
              {ai.status === 'downloading' || ai.status === 'loading' || ai.status === 'ready' ? (
                <Text style={[Type.footnote, { color: c.textSecondary }]}>
                  {ai.status === 'ready' ? 'Ready!' : `Getting it ready… ${Math.round(ai.progress * 100)}%`}
                </Text>
              ) : null}
              <View style={{ flex: 1 }} />
              {aiSupported() ? (
                <>
                  <GlassButton
                    testID="ob-ai-on"
                    title={ai.status === 'off' || ai.status === 'error' ? 'Turn it on' : 'Continue'}
                    size="lg"
                    onPress={() => {
                      if (ai.status === 'off' || ai.status === 'error') startAI();
                      setStep(healthOK ? 3 : 4);
                    }}
                  />
                  <GlassButton testID="ob-ai-later" title="Later" variant="glass" onPress={() => setStep(healthOK ? 3 : 4)} />
                </>
              ) : (
                <>
                  <Text style={[Type.footnote, { color: c.textSecondary }]}>You can turn it on any time from the Ask tab.</Text>
                  <GlassButton testID="ob-next" title="Continue" size="lg" onPress={() => setStep(healthOK ? 3 : 4)} />
                </>
              )}
            </FadeIn>
          ) : null}

          {step === 3 ? (
            <FadeIn key="s3" style={{ gap: Spacing.three }}>
              <Text ref={header} accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
                Connect Apple Health?
              </Text>
              <GlassCard padding={16} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                <IconBadge sf="heart.fill" emoji="❤️" tint="human" size={42} />
                <Text style={[Type.callout, { color: c.text, flex: 1 }]}>
                  Steps, sleep, heart rate, blood pressure, weight and blood sugar from your iPhone, Apple Watch or a connected cuff or meter.
                </Text>
              </GlassCard>
              <GlassCard padding={16} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                <IconBadge sf="sparkles" emoji="✨" size={42} />
                <Text style={[Type.callout, { color: c.text, flex: 1 }]}>
                  Your helper spots patterns and wins, like “your resting heart rate is down since you started walking”. It only reads, and it stays on your phone.
                </Text>
              </GlassCard>
              <View style={{ flex: 1 }} />
              <GlassButton
                testID="ob-health"
                title="Connect"
                size="lg"
                onPress={async () => {
                  if (await connectHealth().catch(() => false)) AsyncStorage.setItem(HEALTH_LINKED_KEY, '1').catch(() => {});
                  setStep(4);
                }}
              />
              <GlassButton testID="ob-health-later" title="Not now" variant="glass" onPress={() => setStep(4)} />
            </FadeIn>
          ) : null}

          {step === 4 ? (
            <FadeIn key="s4" style={{ gap: Spacing.three }}>
              <Text ref={header} accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
                Let’s get to know you
              </Text>
              <Text style={[Type.body, { color: c.textSecondary }]}>
                A few quick questions, about 2 minutes. Tap or just talk. Then I can find free and low-cost care, cheaper medicines and the checkups that matter for you, insurance or not.
              </Text>
              <View style={{ flex: 1 }} />
              <GlassButton
                testID="ob-interview"
                title="Let’s go"
                icon="mic.fill"
                size="lg"
                onPress={() => {
                  finish();
                  router.push('/tools/interview' as never);
                }}
              />
              <GlassButton testID="ob-done" title="Later, take me to the app" variant="glass" onPress={finish} />
            </FadeIn>
          ) : null}
        </ScrollView>
      </View>
    </Shell>
  );
}
