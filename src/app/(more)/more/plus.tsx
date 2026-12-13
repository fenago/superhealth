import { Redirect, router } from 'expo-router';
import { Alert, Text, View } from 'react-native';

import { Button, Card, H, Hero, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { plusAvailable, restorePlus, showPaywall, usePlus } from '@/lib/plus';
import { sceneShadow } from '@/components/scene';

const FREE: MessageKey[] = ['screens.plusFree1', 'screens.plusFree2', 'screens.plusFree3'];
const EXTRA: MessageKey[] = ['screens.plusExtra1', 'screens.plusExtra2', 'screens.plusExtra3', 'screens.plusExtra4'];
const STEPS: [MessageKey, MessageKey][] = [
  ['screens.plusStepToday', 'screens.plusStepTodayBody'],
  ['screens.plusStepDay5', 'screens.plusStepDay5Body'],
  ['screens.plusStepDay7', 'screens.plusStepDay7Body'],
];

function Dot({ color }: { color: string }) {
  return <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: color, marginTop: 4 }} />;
}

/**
 * Plus is hidden for now: it doesn't unlock anything yet, and the trial reminder isn't built (App Review 2.1, 3.1.2).
 * Before turning this on: gate real features, show price, period and trial terms from the offering,
 * link the Terms of Use and privacy policy here, and schedule the day-5 reminder (or drop that step).
 */
const PLUS_OPEN = false;

export default function Plus() {
  return PLUS_OPEN ? <PlusScreen /> : <Redirect href={'/more' as never} />;
}

function PlusScreen() {
  const c = useTheme();
  const plus = usePlus();
  const t = useT();

  const buy = async () => {
    if (!plusAvailable) {
      Alert.alert(t('screens.plusComingSoon'), t('screens.plusNotOpen'));
      return;
    }
    try {
      if (await showPaywall()) router.back();
    } catch {
      Alert.alert(t('screens.plusOpenFail'), t('screens.plusTryMoment'));
    }
  };

  return (
    <Screen>
      <Hero title={t('screens.acctPlus')} subtitle={t('screens.plusSubtitle')} />
      {plus.plus ? (
        <Card>
          <H level={3}>{t('screens.plusHave')}</H>
          <Muted>{t('screens.plusThanks')}</Muted>
        </Card>
      ) : (
        <Card>
          <H level={3}>{t('screens.plusHowTrial')}</H>
          {STEPS.map(([when, what], i) => (
            <View key={when} style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ alignItems: 'center' }}>
                <Dot color={['#61D8FE', '#544AE9', '#FF5CAD'][i]} />
                {i < STEPS.length - 1 ? <View style={{ width: 2, flex: 1, backgroundColor: c.line, marginTop: 4 }} /> : null}
              </View>
              <View style={{ flex: 1, paddingBottom: 14 }}>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{t(when)}</Text>
                <Muted>{t(what)}</Muted>
              </View>
            </View>
          ))}
          <Button testID="plus-start" title={plusAvailable ? t('screens.plusStartTrial') : t('screens.plusComingSoon')} onPress={buy} />
        </Card>
      )}
      <Card>
        <H level={3}>{t('screens.plusAdds')}</H>
        {EXTRA.map((k) => (
          <Text key={k} style={{ color: c.text, fontSize: 15.5 }}>
            ✦ {t(k)}
          </Text>
        ))}
      </Card>
      <Card>
        <H level={3}>{t('screens.plusAlwaysFree')}</H>
        {FREE.map((k) => (
          <Text key={k} style={{ color: c.textSecondary, fontSize: 15 }}>
            ✓ {t(k)}
          </Text>
        ))}
      </Card>
      {plusAvailable && !plus.plus ? (
        <Button
          title={t('screens.acctRestore')}
          variant="ghost"
          onPress={() => restorePlus().then((ok) => ok && router.back()).catch(() => {})}
        />
      ) : null}
      <Text style={[{ color: 'rgba(255,255,255,0.72)', fontSize: 12.5, textAlign: 'center' }, sceneShadow]}>
        {t('screens.plusBilling')}
      </Text>
    </Screen>
  );
}
