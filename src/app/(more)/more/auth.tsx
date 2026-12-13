import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Text } from 'react-native';

import { Button, Card, Hero, Muted, Screen } from '@/components/ui';
import { finishFromLink } from '@/lib/auth';
import { success } from '@/lib/haptics';

/** Opens from the email sign-in link (superhealth://auth?code=...) and finishes signing in. */
export default function AuthFinish() {
  const params = useLocalSearchParams<{ code?: string; error_description?: string }>();
  const [state, setState] = useState<'working' | 'done' | 'error'>('working');
  const [err, setErr] = useState('');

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
        setErr(e?.message ?? 'That link didn’t work. Please ask for a new one.');
        setState('error');
      });
    return () => {
      live = false;
    };
  }, [params.code, params.error_description]);

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Signing in' }} />
      {state === 'error' ? (
        <>
          <Hero title="That link didn’t work" />
          <Card>
            <Text style={{ color: '#FF5CAD', fontSize: 15 }}>{err}</Text>
            <Muted>Links work once, for about an hour, and only on the phone where you asked for them.</Muted>
            <Button title="Get a new link" onPress={() => router.replace('/more/sign-in' as never)} />
            <Button title="Go to Home" variant="ghost" onPress={() => router.replace('/')} />
          </Card>
        </>
      ) : (
        <>
          <Hero title="Signing you in…" />
          <ActivityIndicator color="#61D8FE" />
        </>
      )}
    </Screen>
  );
}
