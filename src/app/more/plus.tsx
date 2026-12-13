import { Redirect, router } from 'expo-router';
import { Alert, Text, View } from 'react-native';

import { Button, Card, H, Hero, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { plusAvailable, restorePlus, showPaywall, usePlus } from '@/lib/plus';
import { sceneShadow } from '@/components/scene';

const FREE = ['Every safety tool, emergency card and 988 help', 'Money savers: coupons, coverage, pharmacy tips', 'On-device AI helper, private to your phone'];
const EXTRA = [
  'Family: look after more people in one place',
  'Backup that follows you to a new phone',
  'Monthly health report you can share with your doctor',
  'Longer overnight sound checks and trends',
];
const STEPS: [string, string][] = [
  ['Today', 'Everything in Plus opens up. Free for 7 days.'],
  ['Day 5', 'We remind you the trial is ending.'],
  ['Day 7', 'The plan starts, unless you cancel. Cancel any time in a few taps.'],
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

  const buy = async () => {
    if (!plusAvailable) {
      Alert.alert('Coming soon', 'Plus isn’t open yet. Everything you use today stays free.');
      return;
    }
    try {
      if (await showPaywall()) router.back();
    } catch {
      Alert.alert('Couldn’t open right now', 'Please try again in a moment.');
    }
  };

  return (
    <Screen>
      <Hero title="Super Health Plus" subtitle="Extras for the whole family. The core stays free, always." />
      {plus.plus ? (
        <Card>
          <H level={3}>You have Plus</H>
          <Muted>Thank you for supporting a family effort.</Muted>
        </Card>
      ) : (
        <Card>
          <H level={3}>How the free trial works</H>
          {STEPS.map(([when, what], i) => (
            <View key={when} style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ alignItems: 'center' }}>
                <Dot color={['#61D8FE', '#544AE9', '#FF5CAD'][i]} />
                {i < STEPS.length - 1 ? <View style={{ width: 2, flex: 1, backgroundColor: c.line, marginTop: 4 }} /> : null}
              </View>
              <View style={{ flex: 1, paddingBottom: 14 }}>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{when}</Text>
                <Muted>{what}</Muted>
              </View>
            </View>
          ))}
          <Button testID="plus-start" title={plusAvailable ? 'Start free trial' : 'Coming soon'} onPress={buy} />
        </Card>
      )}
      <Card>
        <H level={3}>Plus adds</H>
        {EXTRA.map((t) => (
          <Text key={t} style={{ color: c.text, fontSize: 15.5 }}>
            ✦ {t}
          </Text>
        ))}
      </Card>
      <Card>
        <H level={3}>Always free</H>
        {FREE.map((t) => (
          <Text key={t} style={{ color: c.textSecondary, fontSize: 15 }}>
            ✓ {t}
          </Text>
        ))}
      </Card>
      {plusAvailable && !plus.plus ? (
        <Button
          title="Restore purchases"
          variant="ghost"
          onPress={() => restorePlus().then((ok) => ok && router.back()).catch(() => {})}
        />
      ) : null}
      <Text style={[{ color: 'rgba(255,255,255,0.72)', fontSize: 12.5, textAlign: 'center' }, sceneShadow]}>
        Billed through your Apple or Google account. Cancel any time in your phone’s subscription settings.
      </Text>
    </Screen>
  );
}
