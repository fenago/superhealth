import { useEffect } from 'react';
import { AccessibilityInfo, Linking, Platform, Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import * as Haptics from 'expo-haptics';

import { Brand, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { press } from '@/lib/haptics';
import type { RedFlag } from '@/lib/red-flags';

const open = (url: string) => {
  press();
  Linking.openURL(url).catch(() => {});
};

type BtnProps = { label: string; hint?: string; url: string; kind: 'danger' | 'human' | 'plain'; testID?: string; big?: boolean };

function CallButton({ label, hint, url, kind, testID, big }: BtnProps) {
  const c = useTheme();
  const bg = kind === 'danger' ? c.danger : kind === 'human' ? c.human : c.backgroundSelected;
  const fg = kind === 'danger' ? c.onDanger : kind === 'human' ? Brand.onHuman : c.text;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={() => open(url)}
      style={({ pressed }) => ({
        flexGrow: 1,
        flexBasis: 140,
        minHeight: big ? 56 : 48,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: Radius.control,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.85 : 1,
      })}>
      <Text style={{ color: fg, fontSize: big ? 19 : 17, fontWeight: '800', textAlign: 'center' }}>{label}</Text>
    </Pressable>
  );
}

/** "Call 988" and "Text 988" side by side, both 48pt+. Used by the crisis card and the mood screen. */
export function Crisis988Buttons({ big }: { big?: boolean }) {
  const t = useT();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <CallButton testID="rf-988-call" label={t('safety.call988')} hint={t('safety.hintCall988')} url="tel:988" kind="human" big={big} />
      <CallButton testID="rf-988-text" label={t('safety.text988')} hint={t('safety.hintText988')} url="sms:988" kind="human" big={big} />
    </View>
  );
}

/**
 * The pinned safety card shown when src/lib/red-flags.ts finds emergency or crisis words in what
 * someone typed or said. It doesn't depend on the AI: it shows before the answer and stays above it.
 *   911: "If this is happening now, call 911." + Call 911 (+ Poison Control for an overdose or poison)
 *   988: "You don't have to go through this alone." + Call 988, Text 988, and Call 911 if in danger
 * VoiceOver announces the title when the card appears. No animation, so Reduce Motion needs nothing.
 */
export function RedFlagCard({ flag, note, style }: { flag: RedFlag; note?: string; style?: StyleProp<ViewStyle> }) {
  const c = useTheme();
  const t = useT();
  const is911 = flag.level === '911';
  const title = is911 ? t('safety.rf911Title') : t('safety.rf988Title');

  useEffect(() => {
    if (!flag.level) return;
    AccessibilityInfo.announceForAccessibility(title);
    if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  }, [flag.level, flag.reason, title]);

  if (!flag.level) return null;

  return (
    <View
      testID={is911 ? 'red-flag-911' : 'red-flag-988'}
      accessibilityRole="alert"
      style={[
        {
          gap: 10,
          padding: 16,
          borderRadius: Radius.card,
          borderWidth: 2,
          borderColor: is911 ? c.danger : c.human,
          backgroundColor: c.glassFillOpaque,
        },
        style,
      ]}>
      <Text accessibilityRole="header" style={{ color: c.text, fontSize: 21, lineHeight: 27, fontWeight: '800' }}>
        {title}
      </Text>

      {is911 ? (
        <>
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('safety.rf911Body')}</Text>
          <CallButton testID="rf-911" label={t('safety.call911Now')} hint={t('safety.hint911')} url="tel:911" kind="danger" big />
          {flag.poison ? (
            <>
              <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('safety.rfPoisonBody')}</Text>
              <CallButton testID="rf-poison" label={t('safety.callPoisonControl')} url="tel:18002221222" kind="plain" />
              <Text style={{ color: c.textSecondary, fontSize: 14 }}>{t('safety.poisonControl')}</Text>
            </>
          ) : null}
          <Text style={{ color: c.textSecondary, fontSize: 14, lineHeight: 20 }}>{t('safety.erByLaw')}</Text>
          {flag.crisis ? (
            <View style={{ gap: 8, paddingTop: 4 }}>
              <Text style={{ color: c.text, fontSize: 16, lineHeight: 23, fontWeight: '700' }}>{t('safety.rf988Body')}</Text>
              <Crisis988Buttons />
            </View>
          ) : null}
        </>
      ) : (
        <>
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('safety.rf988Body')}</Text>
          <Crisis988Buttons big />
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('safety.rf988Danger')}</Text>
          <CallButton testID="rf-911" label={t('safety.call911')} hint={t('safety.hint911')} url="tel:911" kind="danger" />
        </>
      )}

      {note ? <Text style={{ color: c.textSecondary, fontSize: 14, lineHeight: 20 }}>{note}</Text> : null}
    </View>
  );
}
