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
      'This deletes your account and everything linked to it on our servers, and cancels Sign in with Apple for Super Health. Health notes on this phone stay on this phone (use “Erase everything” in More to remove them). A paid plan must be cancelled separately in your App Store or Google Play settings.',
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
      {/* Plus is hidden until it unlocks something real. Anyone who already has a plan can still manage it. */}
      {plus.plus ? (
        <Card>
          <H level={3}>Super Health Plus</H>
          <Text style={{ color: c.text, fontSize: 17, fontWeight: '600' }}>{plus.trial ? 'Free trial' : 'Active'}</Text>
          {plus.renews ? <Muted>Renews or ends {new Date(plus.renews).toLocaleDateString()}</Muted> : null}
          {plusAvailable ? (
            <View style={{ gap: 8 }}>
              <Button title="Change or cancel plan" variant="ghost" onPress={() => managePlus()} />
              <Button title="Restore purchases" variant="ghost" onPress={restore} />
            </View>
          ) : null}
        </Card>
      ) : null}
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
        Your health notes, memory and results are kept on this phone. An account only lets you sign in on a new phone.
      </Muted>
    </Screen>
  );
}
