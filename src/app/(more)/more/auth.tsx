import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Text } from 'react-native';

import { Button, Card, Hero, Muted, Screen } from '@/components/ui';
import { useT } from '@/i18n';
import { finishFromLink } from '@/lib/auth';
import { success } from '@/lib/haptics';

/** Opens from the email sign-in link (superhealth://auth?code=...) and finishes signing in. */
export default function AuthFinish() {
  const params = useLocalSearchParams<{ code?: string; error_description?: string }>();
  const [state, setState] = useState<'working' | 'done' | 'error'>('working');
  const [err, setErr] = useState('');
  const t = useT();

  useEffect(() => {
    let live = true;
    finishFromLink({ code: params.code, error_description: params.error_description })
      .then((r) => {
        if (!live) return;
        if (r === 'done') success();
        setState('done');
        router.replace('/');
      })
      .catch((e: any) => {
        if (!live) return;
        setErr(e?.message ?? '');
        setState('error');
      });
    return () => {
      live = false;
    };
  }, [params.code, params.error_description]);

  return (
    <Screen>
      <Stack.Screen options={{ title: t('screens.authSigningIn') }} />
      {state === 'error' ? (
        <>
          <Hero title={t('screens.authLinkFailed')} />
          <Card>
            <Text style={{ color: '#FF5CAD', fontSize: 15 }}>{err || t('screens.authLinkFailedBody')}</Text>
            <Muted>{t('screens.authLinkRules')}</Muted>
            <Button title={t('screens.authNewLink')} onPress={() => router.replace('/more/sign-in' as never)} />
            <Button title={t('screens.authGoHome')} variant="ghost" onPress={() => router.replace('/')} />
          </Card>
        </>
      ) : (
        <>
          <Hero title={t('screens.authSigningYouIn')} />
          <ActivityIndicator color="#61D8FE" />
        </>
      )}
    </Screen>
  );
}
