import { router, Stack } from 'expo-router';
import { Linking, Platform, Switch, Text, View } from 'react-native';

import { fmt } from '@/components/charts';
import { GlassButton, GlassCard } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { localeOf } from '@/lib/format';
import { press } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { VA_CHECKED, VA_CRISIS, VA_EMERGENCY_NOTIFY_HOURS, VA_LINKS, VA_RX_COPAYS, VA_URGENT, vaMonthRange } from '@/lib/va';
import { setVeteran, useIsVeteran } from '@/lib/va-coverage';

/**
 * For veterans who get care from the VA (Doctor, Medicine and Labs promises). Records first (Carlos
 * already has them), then VA medicine copays and refills, urgent and community care, labs through the
 * VA care team, and the Veterans Crisis Line. Facts and links: lib/va.ts (checked on VA.gov).
 * The switch saves VA coverage on the phone so the medicine, lab and emergency screens show VA options.
 */
const call = (url: string) => {
  press();
  Linking.openURL(url).catch(() => {});
};

function Section({ title, children, testID, tint }: { title: string; children: React.ReactNode; testID: string; tint?: 'accent' | 'danger' }) {
  const c = useTheme();
  return (
    <GlassCard gap={10} testID={testID} tint={tint}>
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
        {title}
      </Text>
      {children}
    </GlassCard>
  );
}

function Line({ text }: { text: string }) {
  const c = useTheme();
  return <Text style={[Type.body, { color: c.text }]}>{text}</Text>;
}

export default function ForVeterans() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const veteran = useIsVeteran();
  const { low, high } = vaMonthRange();
  const tiers = VA_RX_COPAYS.tiers;
  const date = new Date(`${VA_CHECKED}T12:00:00`).toLocaleDateString(localeOf(lang), { month: 'short', day: 'numeric', year: 'numeric' });

  return (
    <Screen noTopInset>
      <Stack.Screen options={{ title: t('va.title') }} />
      <Text style={[Type.body, { color: c.text }]}>{t('va.intro')}</Text>

      <GlassCard gap={6} testID="va-switch-card">
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <Text style={[Type.headline, { color: c.text, flex: 1 }]}>{t('va.switchLabel')}</Text>
          <Switch testID="va-switch" accessibilityLabel={t('va.switchLabel')} value={veteran} onValueChange={(on) => setVeteran(on)} />
        </View>
        <Muted>{veteran ? t('va.switchOn') : t('va.switchOff')}</Muted>
      </GlassCard>

      <Section title={t('va.recordsH')} testID="va-records" tint="accent">
        <Line text={t('va.records1')} />
        <Line text={t('va.records2')} />
        {Platform.OS === 'ios' ? <Line text={t('va.records3')} /> : null}
        <Muted>{t('va.records4')}</Muted>
        <GlassButton title={t('va.recordsAdd')} icon="tray.and.arrow.down" onPress={() => router.push('/you/tell?file=1' as never)} testID="va-records-add" />
        <GlassButton title={t('va.recordsFile')} variant="glass" icon="doc.text" onPress={() => router.push('/tools/health' as never)} testID="va-records-file" />
        <GlassButton title={t('va.recordsOpen')} variant="glass" icon="arrow.up.right.square" onPress={() => openLink(VA_LINKS.records)} testID="va-records-open" />
      </Section>

      <Section title={t('va.medsH')} testID="va-meds">
        <Line text={t('va.meds1', { low: fmt(low, '$'), high: fmt(high, '$') })} />
        <Muted>{t('va.meds2', { low90: fmt(tiers[1].d90, '$'), high90: fmt(tiers[3].d90, '$') })}</Muted>
        <Muted>{t('va.meds3', { cap: fmt(VA_RX_COPAYS.yearCap, '$') })}</Muted>
        <Line text={t('va.meds4')} />
        <GlassButton title={t('va.medsRefill')} icon="arrow.up.right.square" onPress={() => openLink(VA_LINKS.refills)} testID="va-refill" />
        <GlassButton title={t('va.medsApp')} variant="glass" icon="iphone" onPress={() => openLink(VA_LINKS.app)} testID="va-app" />
        <GlassButton title={t('va.medsCompare')} variant="glass" icon="pills" onPress={() => router.push('/tools/cheaper' as never)} testID="va-compare" />
      </Section>

      <Section title={t('va.urgentH')} testID="va-urgent">
        <Line text={t('va.urgent1')} />
        <Muted>{t('va.urgent2', { free: VA_URGENT.freeVisits, copay: fmt(VA_URGENT.copay, '$') })}</Muted>
        <Muted>{t('va.urgent3')}</Muted>
        <Line text={t('va.urgent4')} />
        <Line text={t('va.urgent5', { hours: VA_EMERGENCY_NOTIFY_HOURS })} />
        <GlassButton title={t('va.urgentWhere')} icon="cross.case" onPress={() => router.push('/tools/triage' as never)} testID="va-where" />
        <GlassButton title={t('va.urgentRules')} variant="glass" icon="arrow.up.right.square" onPress={() => openLink(VA_LINKS.urgentCare)} testID="va-urgent-rules" />
      </Section>

      <Section title={t('va.labsH')} testID="va-labs">
        <Line text={t('va.labs1')} />
        <Muted>{t('va.labs2')}</Muted>
        <GlassButton title={t('va.labsCash')} variant="glass" icon="testtube.2" onPress={() => router.push('/tools/lab-tests' as never)} testID="va-labs-cash" />
      </Section>

      <Section title={t('va.crisisH')} testID="va-crisis">
        <Line text={t('va.crisis1')} />
        <GlassButton title={t('va.crisisCall')} variant="danger" icon="phone.fill" onPress={() => call(VA_CRISIS.call)} testID="va-crisis-call" />
        <GlassButton title={t('va.crisisText')} variant="glass" icon="message" onPress={() => call(VA_CRISIS.text)} testID="va-crisis-text" />
        <GlassButton title={t('va.crisisChat')} variant="glass" icon="bubble.left.and.bubble.right" onPress={() => openLink(VA_CRISIS.chat)} testID="va-crisis-chat" />
      </Section>

      <Muted>{t('va.checked', { date })}</Muted>
      <Muted>{t('va.notVA')}</Muted>
    </Screen>
  );
}
