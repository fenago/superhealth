import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Keyboard, Linking, Pressable, Text, TextInput, View } from 'react-native';

import { ActionPill, ChoiceChip } from '@/components/care-ui';
import { GlassButton, GlassCard } from '@/components/glass';
import { Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { splitAddress } from '@/lib/care-team';
import { usePeople } from '@/lib/people';
import { hasPremiumSearch, SearchError, specialistsNear, type SearchResult } from '@/lib/search';
import { useCare } from '@/lib/use-care';

const QUICK = ['primary', 'endo', 'cardio', 'derm', 'psych'] as const;

/** A doctor's name from a result title: "Dr. Jane Smith, MD - Endocrinology | Healthgrades" → "Jane Smith, MD". */
const nameFrom = (title: string) => {
  const head = title.split(/\s[-|–—]\s|\|/)[0].trim();
  return /^dr\.?\s/i.test(head) || /,\s*(MD|DO|NP|PA)\b/.test(head) ? head.replace(/^dr\.?\s+/i, '') : '';
};

/**
 * Find a specialist near a city with the person's own Firecrawl key. Only the specialty and the city
 * are searched. Without a key: how to set one up, and a plain web search link with the same two words.
 */
export default function FindSpecialist() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const { care } = useCare(active);
  const [premium, setPremium] = useState<boolean | null>(null);
  const [specialty, setSpecialty] = useState('');
  // Untouched (null): start from the city of a saved doctor or pharmacy, when there is one.
  const [cityTyped, setCity] = useState<string | null>(null);
  const [stateTyped, setState] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    hasPremiumSearch().then(setPremium);
  }, []);
  const savedAddr = care ? [...care.doctors, care.pharmacy].map((m) => m?.address).find((a) => a && splitAddress(a).city) : undefined;
  const saved = savedAddr ? splitAddress(savedAddr) : { city: '', state: '' };
  const city = cityTyped ?? saved.city;
  const state = stateTyped ?? saved.state;

  const input = { borderWidth: 1, borderColor: c.glassStroke, borderRadius: Radius.md, paddingHorizontal: 12, paddingVertical: 10, minHeight: 46, color: c.text, fontSize: 16 } as const;
  const ready = !!specialty.trim() && !!city.trim();
  const plainSearch = () => Linking.openURL(`https://www.google.com/search?q=${encodeURIComponent(`${specialty.trim()} near ${[city.trim(), state.trim()].filter(Boolean).join(' ')}`)}`);

  const go = async () => {
    Keyboard.dismiss();
    if (!ready) return setErr(t('care.fsNeedBoth'));
    if (busy) return;
    setBusy(true);
    setErr('');
    setResults(null);
    try {
      const r = await specialistsNear(specialty.trim(), city.trim(), state.trim());
      setResults(r);
      const line = r.length ? t('care.fsFound', { n: r.length }) : t('care.fsNone');
      if (!r.length) setErr(line);
      AccessibilityInfo.announceForAccessibility(line);
    } catch (e) {
      const line = t(`care.err_${e instanceof SearchError ? e.code : 'other'}` as MessageKey);
      setErr(line);
      AccessibilityInfo.announceForAccessibility(line);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen noTopInset>
      <Text key="sub" style={[Type.body, { color: c.textSecondary }]}>
        {t('care.fsSub')}
      </Text>
      <GlassCard key="form" gap={10} testID="fs-form">
        <Text style={[Type.headline, { color: c.text }]}>{t('care.fsSpecialty')}</Text>
        <TextInput testID="fs-specialty" value={specialty} onChangeText={setSpecialty} placeholder={t('care.fsSpecialtyPh')} placeholderTextColor={c.textSecondary} accessibilityLabel={t('care.fsSpecialty')} autoCorrect={false} style={input} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {QUICK.map((q) => {
            const label = t(`care.fsChip_${q}` as MessageKey);
            return <ChoiceChip key={q} testID={`fs-chip-${q}`} label={label} selected={specialty === label} onPress={() => setSpecialty(label)} />;
          })}
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput testID="fs-city" value={city} onChangeText={setCity} placeholder={t('care.city')} placeholderTextColor={c.textSecondary} accessibilityLabel={t('care.city')} style={[input, { flex: 2 }]} />
          <TextInput testID="fs-state" value={state} onChangeText={(v) => setState(v.toUpperCase().slice(0, 2))} placeholder="FL" placeholderTextColor={c.textSecondary} accessibilityLabel={t('care.state')} autoCapitalize="characters" maxLength={2} style={[input, { flex: 1 }]} />
        </View>
        {premium ? (
          <GlassButton testID="fs-go" title={busy ? t('care.premiumBusy') : t('care.fsGo')} loading={busy} disabled={busy} onPress={go} />
        ) : premium === false ? (
          <>
            <Text style={[Type.subheadline, { color: c.text }]}>{t('care.fsNeedKey')}</Text>
            <GlassButton testID="fs-setup" title={t('care.premiumSetUp')} onPress={() => router.push('/you/premium-search' as never)} />
            <GlassButton testID="fs-plain" title={t('care.fsPlainSearch')} variant="glass" disabled={!ready} onPress={plainSearch} />
          </>
        ) : null}
        {err ? (
          <Text accessibilityLiveRegion="polite" style={[Type.subheadline, { color: c.text }]}>
            {err}
          </Text>
        ) : null}
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.fsPrivacy')}</Text>
      </GlassCard>

      {results?.length ? (
        <View key="results" style={{ gap: 12 }} testID="fs-results">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('care.fsFound', { n: results.length })}
          </Text>
          {results.map((r) => {
            const name = nameFrom(r.title);
            return (
              <GlassCard key={r.url} gap={8}>
                <Pressable accessibilityRole="link" accessibilityHint={t('care.fsOpen')} onPress={() => Linking.openURL(r.url)} style={{ gap: 4, minHeight: 44 }}>
                  <Text style={[Type.headline, { color: c.link }]}>{r.title || r.url}</Text>
                  {r.description ? (
                    <Text numberOfLines={3} style={[Type.subheadline, { color: c.textSecondary }]}>
                      {r.description}
                    </Text>
                  ) : null}
                </Pressable>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <ActionPill label={t('care.fsOpen')} a11y={`${t('care.fsOpen')}: ${r.title}`} onPress={() => Linking.openURL(r.url)} />
                  <ActionPill
                    primary
                    label={t('care.fsAdd')}
                    a11y={`${t('care.fsAdd')}: ${name || r.title}`}
                    onPress={() => router.push(`/you/doctor-add?name=${encodeURIComponent(name)}` as never)}
                  />
                </View>
              </GlassCard>
            );
          })}
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.fsWebNote')}</Text>
        </View>
      ) : null}
    </Screen>
  );
}
