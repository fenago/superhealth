import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { loadIce } from '@/lib/emergency';
import { fallOn, fallSupported, setFallOn, testFall } from '@/lib/fall';

/** Turn the fall check-in on or off, practice it, and see who gets the text. */
export default function Fall() {
  const c = useTheme();
  const t = useT();
  const [on, setOn] = useState(false);
  const [who, setWho] = useState<string[] | null>(null);

  useEffect(() => {
    fallOn().then(setOn);
    loadIce().then((i) => setWho((i?.contacts ?? []).filter((x) => x.phone).map((x) => x.name || x.phone)));
  }, []);

  return (
    <Screen noTopInset>
      <Muted>If your phone feels a fall while Super Health is open, it asks “Are you OK?” out loud. No answer in 30 seconds, and it gets a text to your family ready with where you are, plus a big Call 911 button.</Muted>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <Text style={{ color: c.text, fontSize: 19, fontWeight: '700', flexShrink: 1 }}>Fall check-in</Text>
          <Switch
            value={on}
            disabled={!fallSupported}
            onValueChange={(v) => {
              setOn(v);
              setFallOn(v);
            }}
          />
        </View>
        <Muted>{on ? 'On while the app is open.' : 'Off.'}</Muted>
        <Text testID="fall-limit" style={{ color: c.text, fontSize: 16, lineHeight: 23, fontWeight: '600' }}>
          {t('safety.fallLimit')}
        </Text>
      </Card>
      <Card>
        <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>Who gets the text</Text>
        {who === null ? null : who.length ? <Text style={{ color: c.text, fontSize: 16 }}>{who.join(', ')}</Text> : <Muted>No one yet. Add family in your Emergency card.</Muted>}
        <Button title={who?.length ? 'Edit emergency contacts' : 'Add emergency contacts'} variant="ghost" onPress={() => router.push('/tools/emergency')} />
      </Card>
      <Button title="Practice it now" onPress={testFall} />
      <Card>
        <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>Good to know</Text>
        <Muted>Phones only let apps feel motion reliably while the app is open, so keep Super Health on screen during a walk or a shower. For round-the-clock protection, Apple Watch and many Android watches have built-in fall detection that can call for help on their own.</Muted>
        <Muted>Your phone won’t let any app send a text by itself. Super Health opens the message ready to go; tap Send.</Muted>
      </Card>
      <NextSteps id="fall" />
    </Screen>
  );
}
