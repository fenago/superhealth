import { useEffect, useState } from 'react';
import { Linking, Text, TextInput, View } from 'react-native';

import { ActionPill } from '@/components/care-ui';
import { GlassButton, GlassCard } from '@/components/glass';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { AIRNOW_KEY_URL, clearAirNowKey, hasAirNow, setAirNowKey, testAirNowKey } from '@/lib/airnow';

/**
 * Optional AirNow key (official EPA air quality). Kept in secure storage, never shown again or
 * logged, sent only to airnowapi.org. Without it the app uses Open-Meteo, as before.
 */
export function AirNowKeyCard() {
  const c = useTheme();
  const t = useT();
  const [on, setOn] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    hasAirNow().then(setOn);
  }, []);

  const save = async () => {
    if (!key.trim()) return;
    setBusy(true);
    setMsg('');
    try {
      await setAirNowKey(key.trim());
      setKey('');
      setOn(true);
      setMsg((await testAirNowKey()) ? t('wxalerts.keyOk') : t('wxalerts.keyBad'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassCard gap={10} testID="airnow-card">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t('wxalerts.keyH')}
      </Text>
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>{on ? t('wxalerts.keyOn') : t('wxalerts.keySub')}</Text>
      {!on ? (
        <>
          <TextInput
            testID="airnow-key"
            value={key}
            onChangeText={setKey}
            placeholder={t('wxalerts.keyPh')}
            placeholderTextColor={c.textSecondary}
            accessibilityLabel={t('wxalerts.keyPh')}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            style={{ borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.control, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17, color: c.text }}
          />
          <GlassButton testID="airnow-save" title={t('wxalerts.keySave')} loading={busy} disabled={!key.trim()} onPress={save} />
          <View style={{ flexDirection: 'row' }}>
            <ActionPill label={t('wxalerts.keyGet')} onPress={() => Linking.openURL(AIRNOW_KEY_URL).catch(() => {})} />
          </View>
        </>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <ActionPill
            label={t('wxalerts.keyRemove')}
            onPress={async () => {
              await clearAirNowKey();
              setOn(false);
              setMsg('');
            }}
          />
        </View>
      )}
      {msg ? (
        <Text accessibilityLiveRegion="polite" style={[Type.subheadline, { color: c.text }]}>
          {msg}
        </Text>
      ) : null}
      <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('wxalerts.keyStored')}</Text>
    </GlassCard>
  );
}
