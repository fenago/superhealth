import { getLocales } from 'expo-localization';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconBadge } from '@/components/feature-ui';
import { FadeIn, GlassBackdrop, GlassButton, GlassCard, PressableScale } from '@/components/glass';
import { Spacing, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { ACK, useAck } from '@/lib/consent';
import { getFeature } from '@/lib/features';
import { LANGS, useLang, type Lang } from '@/lib/i18n';
import { NEEDS, setNeeds, useNeeds, type NeedId } from '@/lib/needs';

const SAFETY: [string, string, string][] = [
  ['stethoscope', '🩺', 'We teach, we don’t diagnose. Ask a doctor or pharmacist before you start, stop or change anything.'],
  ['phone.fill', '📞', 'Emergency: call 911. Mental health crisis: call or text 988.'],
  ['lock.fill', '🔒', 'Your info stays on your phone. No account, no tracking.'],
];

/**
 * First launch: 4 short steps. Language, safety (required), what brings you here, you're set.
 * Re-run from More with `?onboarding`; the safety step writes ACK.firstRun as before.
 */
export function FirstRun({ forceOpen, startStep = 2, onClose }: { forceOpen?: boolean; startStep?: number; onClose?: () => void } = {}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const { done, accept } = useAck(ACK.firstRun);
  const { lang, setLang } = useLang();
  const saved = useNeeds();
  const [rawStep, setStep] = useState(forceOpen ? startStep : 0);
  // Always land on a real step, even if an older value slipped in.
  const step = typeof rawStep === 'number' && rawStep >= 0 && rawStep <= 3 ? rawStep : 0;
  const [picked, setPicked] = useState<NeedId[]>(saved);

  // Pre-select the phone's language once, if we support it.
  useEffect(() => {
    if (done !== false) return;
    const code = getLocales()[0]?.languageCode;
    if (code === 'es' || code === 'ht') setLang(code as Lang);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  const open = forceOpen || done === false;
  if (!open) return null;

  const finish = () => {
    setNeeds(picked);
    if (!forceOpen) accept();
    onClose?.();
  };
  const toggle = (id: NeedId) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const starts = (picked.length ? picked : (['bills', 'care', 'medicine'] as NeedId[]))
    .map((id) => NEEDS.find((n) => n.id === id)!)
    .slice(0, 3);

  const dots = (
    <View style={{ flexDirection: 'row', gap: 6, justifyContent: 'center' }} accessibilityLabel={`Step ${step + 1} of 4`}>
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={{ width: i === step ? 22 : 7, height: 7, borderRadius: 4, backgroundColor: i === step ? c.primary : c.line }} />
      ))}
    </View>
  );

  return (
    <Modal animationType="fade" presentationStyle="fullScreen" visible onRequestClose={() => {
        if (forceOpen) onClose?.();
      }}>
      <View style={{ flex: 1, backgroundColor: c.meshBase }}>
        <GlassBackdrop />
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            paddingHorizontal: Spacing.four,
            paddingTop: insets.top + Spacing.four,
            paddingBottom: insets.bottom + Spacing.four,
            gap: Spacing.three,
          }}>
          {forceOpen ? (
            <PressableScale
              testID="ob-close"
              accessibilityRole="button"
              accessibilityLabel="Close"
              haptic="selection"
              hitSlop={12}
              onPress={() => onClose?.()}
              style={{ position: 'absolute', top: insets.top + 8, right: Spacing.three, zIndex: 2, paddingVertical: 6, paddingHorizontal: 12 }}>
              <Text style={[Type.headline, { color: c.link }]}>Close</Text>
            </PressableScale>
          ) : null}
          {dots}

          {step === 0 ? (
            <FadeIn key="s0" style={{ gap: Spacing.three }}>
              <Text accessibilityRole="header" style={[Type.largeTitle, { color: c.text }]}>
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
              <View style={{ flex: 1 }} />
              <GlassButton testID="ob-next" title="Continue" size="lg" onPress={() => setStep(1)} />
            </FadeIn>
          ) : null}

          {step === 1 ? (
            <FadeIn key="s1" style={{ gap: Spacing.three }}>
              <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
                Before you start
              </Text>
              {SAFETY.map(([sf, emoji, text]) => (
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
              <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
                What brings you here?
              </Text>
              <Text style={[Type.body, { color: c.textSecondary }]}>Pick any that fit. We’ll put them first.</Text>
              <View style={{ gap: 8 }}>
                {NEEDS.map((n) => {
                  const on = picked.includes(n.id);
                  return (
                    <PressableScale
                      key={n.id}
                      testID={`ob-need-${n.id}`}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      accessibilityLabel={`${n.title}, ${n.promise}`}
                      haptic="selection"
                      onPress={() => toggle(n.id)}>
                      <GlassCard
                        interactive
                        padding={14}
                        tint={on ? n.tint : 'none'}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: on ? 2 : 0, borderColor: c.primary }}>
                        <IconBadge sf={n.sf} emoji={n.emoji} tint={n.tint} size={40} />
                        <View style={{ flex: 1 }}>
                          <Text style={[Type.headline, { color: c.text }]}>{n.title}</Text>
                          <Text style={[Type.footnote, { color: c.textSecondary }]}>{n.promise}</Text>
                        </View>
                        <Text style={[Type.title3, { color: on ? c.primary : c.line }]}>{on ? '✓' : '○'}</Text>
                      </GlassCard>
                    </PressableScale>
                  );
                })}
              </View>
              <GlassButton testID="ob-next" title={picked.length ? 'Continue' : 'Just looking'} size="lg" onPress={() => setStep(3)} />
            </FadeIn>
          ) : null}

          {step === 3 ? (
            <FadeIn key="s3" style={{ gap: Spacing.three }}>
              <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
                You’re set
              </Text>
              <Text style={[Type.body, { color: c.textSecondary }]}>Here’s a good place to start. Everything is free.</Text>
              {starts.map((n) => {
                const f = getFeature(n.start)!;
                return (
                  <PressableScale
                    key={n.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${f.title}, ${f.tagline}`}
                    haptic="selection"
                    onPress={() => {
                      finish();
                      router.push(f.route as never);
                    }}>
                    <GlassCard interactive padding={14} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <IconBadge sf={f.sf} emoji={f.icon} tint={n.tint} size={40} />
                      <View style={{ flex: 1 }}>
                        <Text style={[Type.headline, { color: c.text }]}>{f.title}</Text>
                        <Text style={[Type.footnote, { color: c.textSecondary }]}>{f.tagline}</Text>
                      </View>
                      <Text style={{ color: c.textSecondary, fontSize: 22 }}>›</Text>
                    </GlassCard>
                  </PressableScale>
                );
              })}
              <View style={{ flex: 1 }} />
              <GlassButton testID="ob-done" title="Go to Home" size="lg" onPress={finish} />
            </FadeIn>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}
