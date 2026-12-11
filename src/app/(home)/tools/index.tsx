import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { FEATURES } from '@/lib/features';
import { inExpoGo } from '@/lib/native';

function Row({ label, text }: { label: string; text: string }) {
  const c = useTheme();
  return (
    <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 21 }}>
      <Text style={{ fontWeight: '700' }}>{label} </Text>
      {text}
    </Text>
  );
}

/** What each feature does, where its information comes from and what stays private. */
export default function Tools() {
  const c = useTheme();
  return (
    <Screen noTopInset>
      <Muted style={{ fontSize: 15.5 }}>
        Super Health uses your phone’s camera, motion sensor, alarms and maps, plus trusted public data like the FDA drug database, to make the list easier to act on. Here is how each feature
        works, where its information comes from and what stays private.
      </Muted>
      {FEATURES.map((f) => (
        <Card key={f.id} testID={`feature-${f.id}`}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text style={{ fontSize: 28 }}>{f.icon}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.text, fontSize: 18, fontWeight: '800' }}>{f.title}</Text>
              <Muted style={{ fontSize: 13.5 }}>
                {f.tagline}
                {f.fullAppOnly && inExpoGo ? ' · in the full app' : ''}
              </Muted>
            </View>
          </View>
          <Row label="What it does:" text={f.what} />
          <Row label="Where it comes from:" text={f.source} />
          <Row label="Your privacy:" text={f.privacy} />
          <Row label="Needs:" text={f.needs} />
          <Button title={`Open ${f.title.toLowerCase()}`} onPress={() => router.push(f.route as never)} />
        </Card>
      ))}
      <Muted style={{ fontSize: 13, textAlign: 'center' }}>These features are for education and convenience, not medical advice.</Muted>
    </Screen>
  );
}
