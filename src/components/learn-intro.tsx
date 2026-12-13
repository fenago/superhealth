import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { GlassButton, GlassCard } from '@/components/glass';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { learnIntroSeen, markLearnIntroSeen } from '@/lib/learning';

/**
 * Onboarding (start.tsx), once, after the profile questions: what "Learn about me" does, in the
 * owner's words. Learning is already on; "Change" opens the settings. Shown once per phone.
 */
export function LearnIntroCard() {
  const c = useTheme();
  const t = useT();
  const [show, setShow] = useState(false);
  useEffect(() => {
    learnIntroSeen().then((seen) => setShow(!seen));
  }, []);
  if (!show) return null;
  const close = () => {
    markLearnIntroSeen();
    setShow(false);
  };
  return (
    <GlassCard gap={10} testID="learn-intro">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t('learn.introTitle')}
      </Text>
      <Text style={[Type.body, { color: c.text }]}>{t('learn.introBody')}</Text>
      <View style={{ gap: 8 }}>
        <GlassButton testID="learn-intro-ok" title={t('learn.introOk')} onPress={close} />
        <GlassButton
          testID="learn-intro-change"
          title={t('learn.introChange')}
          variant="glass"
          onPress={() => {
            close();
            router.push('/more/learn' as never);
          }}
        />
      </View>
    </GlassCard>
  );
}
