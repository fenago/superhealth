import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { GlassButton, GlassCard, type GlassTint } from '@/components/glass';
import { Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';

/**
 * About Super Health (owner request): what the app does, why it matters and what makes it
 * different. Deliberately balanced: the three promises come first; privacy is one strength among
 * several, not the whole story. Copy lives in src/i18n/about.ts.
 */
type Part = { key: string; sf: string; tint?: GlassTint };

const PROMISES: Part[] = [
  { key: 'doctor', sf: 'stethoscope', tint: 'primary' },
  { key: 'med', sf: 'pills.fill', tint: 'primary' },
  { key: 'lab', sf: 'testtube.2', tint: 'primary' },
];
const STRENGTHS: Part[] = [
  { key: 'knows', sf: 'person.crop.circle' },
  { key: 'talk', sf: 'waveform' },
  { key: 'private', sf: 'lock.shield.fill', tint: 'accent' },
  { key: 'anywhere', sf: 'wifi.slash' },
  { key: 'planet', sf: 'leaf.fill' },
  { key: 'safe', sf: 'cross.case' },
];

export default function AboutApp() {
  const c = useTheme();
  const t = useT();
  const k = (s: string) => s as MessageKey;

  const card = ({ key, sf, tint }: Part) => (
    <GlassCard key={key} tint={tint ?? 'none'} gap={8} testID={`about-${key}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} accessible accessibilityRole="header">
        <Icon sf={sf} size={22} color={c.primary} />
        <Text style={[Type.title3, { color: c.text, flex: 1 }]}>{t(k(`about.${key}Title`))}</Text>
      </View>
      <Text style={[Type.body, { color: c.text }]}>{t(k(`about.${key}Body`))}</Text>
      {key === 'private'
        ? t('about.privatePoints')
            .split('\n')
            .map((line) => (
              <View key={line} style={{ flexDirection: 'row', gap: 8 }}>
                <Text style={[Type.body, { color: c.textSecondary }]} importantForAccessibility="no">
                  •
                </Text>
                <Text style={[Type.body, { color: c.textSecondary, flex: 1 }]}>{line}</Text>
              </View>
            ))
        : null}
    </GlassCard>
  );

  return (
    <Screen noTopInset>
      <GlassCard key="hero" tint="human" gap={10} testID="about-hero">
        <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
          {t('about.heroTitle')}
        </Text>
        <Text style={[Type.body, { color: c.text }]}>{t('about.heroBody')}</Text>
      </GlassCard>

      <GlassCard key="why" gap={8} testID="about-why">
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          {t('about.whyTitle')}
        </Text>
        <Text style={[Type.body, { color: c.text }]}>{t('about.whyBody')}</Text>
      </GlassCard>

      {PROMISES.map(card)}
      {STRENGTHS.map(card)}

      <Text key="closing" style={[Type.headline, { color: c.text, textAlign: 'center', paddingHorizontal: 8 }]}>
        {t('about.closing')}
      </Text>
      <GlassButton key="privacy" testID="about-privacy" title={t('about.privacyLink')} variant="glass" onPress={() => router.push('/more/privacy')} />
      <GlassButton key="us" testID="about-us" title={t('about.aboutUsLink')} variant="glass" onPress={() => router.push('/more/about')} />
    </Screen>
  );
}
