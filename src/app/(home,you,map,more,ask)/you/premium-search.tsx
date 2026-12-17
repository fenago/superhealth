import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Text, TextInput, View } from 'react-native';

import { ActionPill } from '@/components/care-ui';
import { GlassButton, GlassCard } from '@/components/glass';
import { Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { clearSearchKey, FIRECRAWL_KEY_URL, hasPremiumSearch, setSearchKey, testSearchKey } from '@/lib/search';

/**
 * Settings → Premium search: paste your own Firecrawl key. It is kept in the phone's secure storage,
 * never shown again or logged, and sent only to api.firecrawl.dev. Only public words are searched.
 */
export default function PremiumSearch() {
  const c = useTheme();
  const t = useT();
  const [on, setOn] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    hasPremiumSearch().then(setOn);
  }, []);

  const save = async () => {
    if (!key.trim()) return;
    setBusy(true);
    setMsg('');
    try {
      await setSearchKey(key.trim());
      setKey('');
      setOn(true);
      const r = await testSearchKey();
      setMsg(r === 'ok' ? t('care.premiumOk') : t(`care.err_${r}` as MessageKey));
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setBusy(true);
    const r = await testSearchKey();
    setMsg(r === 'ok' ? t('care.premiumOk') : t(`care.err_${r}` as MessageKey));
    setBusy(false);
  };

  return (
    <Screen noTopInset>
      <Text key="sub" style={[Type.body, { color: c.textSecondary }]}>
        {t('care.premiumSub')}
      </Text>
      <GlassCard key="key" gap={10} testID="premium-card">
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {on ? t('care.premiumOn') : t('care.premium')}
        </Text>
        {!on ? (
          <>
            <TextInput
              testID="premium-key"
              value={key}
              onChangeText={setKey}
              placeholder={t('care.premiumKeyPh')}
              placeholderTextColor={c.textSecondary}
              accessibilityLabel={t('care.premiumKeyPh')}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              style={{ borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.control, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17, color: c.text }}
            />
            <GlassButton testID="premium-save" title={t('care.premiumSave')} loading={busy} disabled={!key.trim()} onPress={save} />
            <View style={{ flexDirection: 'row' }}>
              <ActionPill label={t('care.premiumGetKey')} onPress={() => Linking.openURL(FIRECRAWL_KEY_URL).catch(() => {})} />
            </View>
          </>
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <ActionPill label={t('care.premiumTest')} onPress={test} />
            <ActionPill
              label={t('care.premiumRemove')}
              onPress={async () => {
                await clearSearchKey();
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
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.premiumStored')}</Text>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.premiumCost')}</Text>
      </GlassCard>
      <GlassCard key="privacy" gap={6}>
        <Text style={[Type.subheadline, { color: c.text }]}>{t('care.premiumPrivacy')}</Text>
        {!on ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.premiumOff')}</Text> : null}
      </GlassCard>
      {on ? (
        <GlassButton key="research" testID="premium-open-research" size="lg" icon="globe" title={t('webres.open')} onPress={() => router.push('/you/web-research' as never)} />
      ) : null}
    </Screen>
  );
}
