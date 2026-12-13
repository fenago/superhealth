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
      <Muted>{t('toolsa.fallIntro')}</Muted>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <Text style={{ color: c.text, fontSize: 19, fontWeight: '700', flexShrink: 1 }}>{t('toolsa.fallTitle')}</Text>
          <Switch
            value={on}
            disabled={!fallSupported}
            onValueChange={(v) => {
              setOn(v);
              setFallOn(v);
            }}
          />
        </View>
        <Muted>{on ? t('toolsa.fallOn') : t('toolsa.fallOff')}</Muted>
        <Text testID="fall-limit" style={{ color: c.text, fontSize: 16, lineHeight: 23, fontWeight: '600' }}>
          {t('safety.fallLimit')}
        </Text>
      </Card>
      <Card>
        <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>{t('toolsa.fallWho')}</Text>
        {who === null ? null : who.length ? <Text style={{ color: c.text, fontSize: 16 }}>{who.join(', ')}</Text> : <Muted>{t('toolsa.fallNoOne')}</Muted>}
        <Button title={who?.length ? t('toolsa.fallEditContacts') : t('toolsa.fallAddContacts')} variant="ghost" onPress={() => router.push('/tools/emergency')} />
      </Card>
      <Button title={t('toolsa.fallPractice')} onPress={testFall} />
      <Card>
        <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>{t('toolsa.fallGoodToKnow')}</Text>
        <Muted>{t('toolsa.fallMotionNote')}</Muted>
        <Muted>{t('toolsa.fallTextNote')}</Muted>
      </Card>
      <NextSteps id="fall" />
    </Screen>
  );
}
