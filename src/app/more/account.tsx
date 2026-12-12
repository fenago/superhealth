import { router } from 'expo-router';
import { Alert, Text, View } from 'react-native';

import { Button, Card, H, Hero, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { authAvailable, deleteAccount, displayName, signOut, useAuth } from '@/lib/auth';
import { managePlus, plusAvailable, restorePlus, usePlus } from '@/lib/plus';

export default function Account() {
  const c = useTheme();
  const { session } = useAuth();
  const plus = usePlus();

  const out = () =>
    Alert.alert('Sign out?', 'Everything on this phone stays here. You can sign back in any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => signOut() },
    ]);
  const del = () =>
    Alert.alert(
      'Delete your account?',
      'This removes your sign-in from our servers. Health notes on this phone stay on this phone. A paid plan must be cancelled separately in your App Store or Google Play settings.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => deleteAccount().catch(() => Alert.alert('Couldn’t delete right now', 'Please check your internet and try again.')),
        },
      ],
    );
  const restore = async () => {
    try {
      const ok = await restorePlus();
      Alert.alert(ok ? 'Plus restored' : 'No plan found', ok ? 'Welcome back.' : 'We didn’t find a Plus plan on this Apple or Google account.');
    } catch {
      Alert.alert('Couldn’t restore right now', 'Please try again.');
    }
  };

  return (
    <Screen>
      <Hero title="Account" subtitle={session ? displayName(session) : 'You’re using Super Health without an account.'} />
      <Card>
        <H level={3}>Super Health Plus</H>
        <Text style={{ color: c.text, fontSize: 17, fontWeight: '600' }}>
          {plus.plus ? (plus.trial ? 'Free trial' : 'Active') : 'Free plan'}
        </Text>
        {plus.plus && plus.renews ? <Muted>Renews or ends {new Date(plus.renews).toLocaleDateString()}</Muted> : null}
        {!plus.plus ? <Button title="See Plus" onPress={() => router.push('/more/plus' as never)} /> : null}
        {plusAvailable ? (
          <View style={{ gap: 8 }}>
            {plus.plus ? <Button title="Change or cancel plan" variant="ghost" onPress={() => managePlus()} /> : null}
            <Button title="Restore purchases" variant="ghost" onPress={restore} />
          </View>
        ) : null}
      </Card>
      {authAvailable ? (
        <Card>
          <H level={3}>Sign-in</H>
          {session ? (
            <>
              <Muted>{session.user.email ?? 'Signed in with Apple'}</Muted>
              <Button testID="account-signout" title="Sign out" variant="ghost" onPress={out} />
              <Button testID="account-delete" title="Delete account" variant="danger" onPress={del} />
            </>
          ) : (
            <Button testID="account-signin" title="Sign in or create account" onPress={() => router.push('/more/sign-in' as never)} />
          )}
        </Card>
      ) : null}
      <Muted style={{ fontSize: 13 }}>
        Your health notes, memory and results are kept on this phone. An account only carries your plan (and, later, a backup you choose
        to turn on).
      </Muted>
    </Screen>
  );
}
