import { router } from 'expo-router';
import { Alert, Text, View } from 'react-native';

import { Button, Card, H, Hero, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { authAvailable, deleteAccount, displayName, signOut, useAuth } from '@/lib/auth';
import { fmtDate } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { managePlus, plusAvailable, restorePlus, usePlus } from '@/lib/plus';

export default function Account() {
  const c = useTheme();
  const { session } = useAuth();
  const plus = usePlus();
  const t = useT();
  const { lang } = useLang();

  const out = () =>
    Alert.alert(t('screens.acctSignOutQ'), t('screens.acctSignOutBody'), [
      { text: t('screens.acctCancel'), style: 'cancel' },
      { text: t('screens.acctSignOut'), style: 'destructive', onPress: () => signOut() },
    ]);
  const del = () =>
    Alert.alert(
      t('screens.acctDeleteQ'),
      t('screens.acctDeleteBody'),
      [
        { text: t('screens.acctCancel'), style: 'cancel' },
        {
          text: t('screens.acctDelete'),
          style: 'destructive',
          onPress: () => deleteAccount().catch(() => Alert.alert(t('screens.acctDeleteFail'), t('screens.acctCheckInternet'))),
        },
      ],
    );
  const restore = async () => {
    try {
      const ok = await restorePlus();
      Alert.alert(ok ? t('screens.acctPlusRestored') : t('screens.acctNoPlan'), ok ? t('screens.acctWelcomeBack') : t('screens.acctNoPlanBody'));
    } catch {
      Alert.alert(t('screens.acctRestoreFail'), t('screens.acctTryAgain'));
    }
  };

  return (
    <Screen>
      <Hero title={t('screens.acctTitle')} subtitle={session ? displayName(session) : t('screens.acctNoAccount')} />
      {/* Plus is hidden until it unlocks something real. Anyone who already has a plan can still manage it. */}
      {plus.plus ? (
        <Card>
          <H level={3}>{t('screens.acctPlus')}</H>
          <Text style={{ color: c.text, fontSize: 17, fontWeight: '600' }}>{plus.trial ? t('screens.acctFreeTrial') : t('screens.acctActive')}</Text>
          {plus.renews ? <Muted>{t('screens.acctRenews', { date: fmtDate(plus.renews, lang) })}</Muted> : null}
          {plusAvailable ? (
            <View style={{ gap: 8 }}>
              <Button title={t('screens.acctChangePlan')} variant="ghost" onPress={() => managePlus()} />
              <Button title={t('screens.acctRestore')} variant="ghost" onPress={restore} />
            </View>
          ) : null}
        </Card>
      ) : null}
      {authAvailable ? (
        <Card>
          <H level={3}>{t('screens.acctSignIn')}</H>
          {session ? (
            <>
              <Muted>{session.user.email ?? t('screens.acctSignedApple')}</Muted>
              <Button testID="account-signout" title={t('screens.acctSignOut')} variant="ghost" onPress={out} />
              <Button testID="account-delete" title={t('screens.acctDeleteAccount')} variant="danger" onPress={del} />
            </>
          ) : (
            <Button testID="account-signin" title={t('screens.acctSignInCreate')} onPress={() => router.push('/more/sign-in' as never)} />
          )}
        </Card>
      ) : null}
      <Muted style={{ fontSize: 13 }}>
        {t('screens.acctLocalNote')}
      </Muted>
    </Screen>
  );
}
