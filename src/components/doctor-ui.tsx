import { router } from 'expo-router';
import { forwardRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View, type View as RNView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AddToCalendar } from '@/components/add-to-calendar';
import { openLink } from '@/components/rich-text';
import { SafetyBar } from '@/components/safety-bar';
import { BottomTabInset, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { PRICES_CHECKED, teleVars } from '@/lib/care-costs';
import { tick } from '@/lib/haptics';

/**
 * Shared pieces for the Doctor promise: the safety bar pinned above the tab bar, big one-question
 * answer buttons for triage, and the short list of video visits people can pay for themselves.
 */

/**
 * Emergency help pinned to the bottom of the screen. Put a spacer of `height` at the end of the scroll content.
 * Default: a small "Emergency?" link in the corner (opens the 911 / 988 / Poison Control sheet).
 * `full`: the full 911 / 988 bar, for symptom and triage screens.
 */
export function SafetyDock({ onHeight, full }: { onHeight?: (h: number) => void; full?: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View
      testID="safety-dock"
      onLayout={(e) => onHeight?.(e.nativeEvent.layout.height + 16)}
      style={{ position: 'absolute', left: full ? 12 : undefined, right: 12, bottom: insets.bottom + BottomTabInset + 8 }}>
      <SafetyBar full={full} />
    </View>
  );
}

/** One big answer button (at least 60pt tall, wraps at large text). */
export function BigOption({ label, selected, onPress, tone, testID }: { label: string; selected?: boolean; onPress: () => void; tone?: 'danger'; testID?: string }) {
  const c = useTheme();
  const danger = tone === 'danger';
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={() => {
        tick();
        onPress();
      }}
      style={({ pressed }) => ({
        minHeight: 60,
        paddingVertical: 14,
        paddingHorizontal: 18,
        borderRadius: Radius.control,
        justifyContent: 'center',
        backgroundColor: danger ? c.danger : selected ? c.doctorSoft : c.glassFillOpaque,
        borderWidth: selected ? 2 : 1,
        borderColor: danger ? c.danger : selected ? c.doctor : c.line,
        opacity: pressed ? 0.8 : 1,
      })}>
      <Text style={{ color: danger ? c.onDanger : c.text, fontSize: 18, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

/** A screen-level question title that VoiceOver can jump to (and that we move focus to). */
export const QuestionTitle = forwardRef<RNView, { children: ReactNode }>(function QuestionTitle({ children }, ref) {
  const c = useTheme();
  return (
    <Text ref={ref as never} accessibilityRole="header" style={{ color: c.text, fontSize: 24, fontWeight: '800', lineHeight: 30 }}>
      {children}
    </Text>
  );
});

type Option = { id: string; name: string; sub: MessageKey; url: string; night: boolean };

/**
 * Real, low-cost video visit options, checked Dec 2026. Listed, not endorsed: we get nothing from them.
 * Links verified Dec 12 2026. Re-check prices and links when PRICES_CHECKED changes.
 */
const OPTIONS: Option[] = [
  // Circle Medical first (Dr. Lee's pick): a regular primary care doctor by video. Checked 2026-12-13 on circlemedical.com:
  // self-pay from $120, many plans accepted (about $35 average with insurance), 32 states, not Medicaid. Not open 24/7.
  { id: 'circle', name: 'Circle Medical', sub: 'doctor.teleCircle', url: 'https://www.circlemedical.com/', night: false },
  { id: 'amazon', name: 'Amazon One Medical On-Demand Care', sub: 'doctor.teleAmazon', url: 'https://health.amazon.com/onemedical', night: true },
  { id: 'sesame', name: 'Sesame', sub: 'doctor.teleSesame', url: 'https://sesamecare.com/complaint/online-urgent-care', night: true },
  { id: 'mdlive', name: 'MDLIVE', sub: 'doctor.teleMdlive', url: 'https://www.mdlive.com/urgent-care', night: true },
  { id: 'chc', name: '', sub: 'doctor.teleChc', url: 'https://findahealthcenter.hrsa.gov/', night: false },
];

/** "Start a video visit": the options, open-now ones only at night, with an honest note. */
export function TelehealthOptions({ night, baby, insured, kitLink = true }: { night: boolean; baby?: boolean; insured?: boolean; kitLink?: boolean }) {
  const c = useTheme();
  const t = useT();
  const shown = OPTIONS.filter((o) => !night || o.night);
  // After they open a visit, offer to save what the doctor said (summary, medicine changes, follow-up).
  const [opened, setOpened] = useState(false);
  return (
    <View testID="telehealth-options" style={{ gap: 10, padding: 14, borderRadius: Radius.tile, backgroundColor: c.glassFillOpaque, borderWidth: 1, borderColor: c.doctor }}>
      <Text accessibilityRole="header" style={{ color: c.text, fontSize: 19, fontWeight: '800' }}>
        {t('doctor.teleTitle')}
      </Text>
      {baby ? <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{t('doctor.teleBaby')}</Text> : null}
      {insured ? <Text style={{ color: c.text, fontSize: 16 }}>{t('doctor.teleInsured')}</Text> : null}
      {kitLink ? (
        <Pressable
          testID="tele-vitals-kit"
          accessibilityRole="button"
          accessibilityLabel={`${t('vitals.teleLink')}. ${t('vitals.teleLinkSub')}`}
          onPress={() => router.push('/tools/vitals-kit' as never)}
          style={({ pressed }) => ({ minHeight: 48, padding: 12, gap: 3, borderRadius: Radius.control, borderWidth: 1, borderColor: c.line, opacity: pressed ? 0.8 : 1 })}>
          <Text style={{ color: c.link, fontSize: 17, fontWeight: '700' }}>{t('vitals.teleLink')} ›</Text>
          <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t('vitals.teleLinkSub')}</Text>
        </Pressable>
      ) : null}
      {shown.map((o) => {
        const name = o.id === 'chc' ? t('doctor.placeChc') : o.name;
        return (
          <Pressable
            key={o.id}
            testID={`tele-${o.id}`}
            accessibilityRole="link"
            accessibilityLabel={`${name}. ${t(o.sub, teleVars())}`}
            accessibilityHint={t('doctor.opensSite')}
            onPress={() => {
              setOpened(true);
              openLink(o.url);
            }}
            style={({ pressed }) => ({
              minHeight: 56,
              padding: 12,
              gap: 3,
              borderRadius: Radius.control,
              backgroundColor: c.backgroundSelected,
              opacity: pressed ? 0.8 : 1,
            })}>
            <Text style={{ color: c.link, fontSize: 17, fontWeight: '700' }}>{name}</Text>
            <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t(o.sub, teleVars())}</Text>
          </Pressable>
        );
      })}
      {night ? <Text style={{ color: c.text, fontSize: 15 }}>{t('doctor.teleChcNight')}</Text> : null}
      {/* After they open a site (and book), put the visit on their calendar. */}
      {opened ? <AddToCalendar kind="video" pickTime label={t('share.calAddVisit')} testID="tele-add-calendar" /> : null}
      <Pressable
        testID="tele-after-visit"
        accessibilityRole="button"
        accessibilityHint={t('you.visitAfterHint')}
        onPress={() => router.push('/you/visit?video=1' as never)}
        style={({ pressed }) => ({
          minHeight: 48,
          padding: 12,
          gap: 3,
          borderRadius: Radius.control,
          borderWidth: opened ? 1.5 : 0.5,
          borderColor: opened ? c.doctor : c.line,
          opacity: pressed ? 0.8 : 1,
        })}>
        <Text style={{ color: c.link, fontSize: 17, fontWeight: '700' }}>{opened ? t('you.visitAfterTitle') : t('you.visitAfterLater')}</Text>
        <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t('you.visitAfterSub')}</Text>
      </Pressable>
      <Text style={{ color: c.textSecondary, fontSize: 14, lineHeight: 20 }}>{t('doctor.teleDisclaimer', { date: PRICES_CHECKED })}</Text>
    </View>
  );
}
