import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, TextInput, View } from 'react-native';

import { ActionPill } from '@/components/care-ui';
import { GlassButton, GlassCard } from '@/components/glass';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import * as Location from 'expo-location';
import { findDoctor, findNear, findPharmacy, type NpiMatch } from '@/lib/npi';
import { savedZip } from '@/lib/onboarding';

/**
 * "Is this your doctor?": look a doctor up in the free NPI Registry (from the phone) by name or NPI,
 * near a city or state, and pick the right match. Only the doctor's name and place are sent.
 * `auto` runs the search as soon as it opens (used when a new doctor is added).
 */
export function DoctorLookup({
  name: name0 = '',
  city: city0 = '',
  state: state0 = '',
  auto,
  onPick,
  onNone,
  onName,
  pharmacy,
}: {
  name?: string;
  city?: string;
  state?: string;
  auto?: boolean;
  onPick: (m: NpiMatch) => void;
  onNone?: () => void;
  /** Told the name as it's typed (so "Save without looking up" can use it). */
  onName?: (name: string) => void;
  /** Find a store (Walgreens, CVS…) near a ZIP or city instead of a person. */
  pharmacy?: boolean;
}) {
  const c = useTheme();
  const t = useT();
  const [name, setName] = useState(name0);
  const [city, setCity] = useState(city0);
  const [state, setState] = useState(state0);
  const [busy, setBusy] = useState(false);
  const [matches, setMatches] = useState<NpiMatch[] | null>(null);
  const [err, setErr] = useState('');
  const ran = useRef(false);

  /** "Near me": the phone's location gives a ZIP (only the ZIP is searched); without permission, the ZIP they gave. */
  const nearMe = async () => {
    setBusy(true);
    setErr('');
    try {
      let zip = /^\d{5}$/.test(city.trim()) ? city.trim() : '';
      if (!zip) {
        const perm = await Location.requestForegroundPermissionsAsync().catch(() => null);
        if (perm?.granted) {
          const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
          const [a] = pos ? await Location.reverseGeocodeAsync(pos.coords).catch(() => []) : [];
          zip = (a?.postalCode ?? '').slice(0, 5);
          if (a?.city && !city.trim()) setCity(a.city);
          if (a?.region && !state.trim() && a.region.length === 2) setState(a.region);
        }
      }
      if (!zip) zip = savedZip() ?? '';
      if (!/^\d{5}$/.test(zip)) {
        setMatches(null);
        setErr(t('care.nearNoZip'));
        return;
      }
      const m = await findNear(pharmacy ? 'pharmacy' : 'doctor', zip, name);
      setMatches(m);
      if (!m.length) setErr(t('care.lookupNone'));
    } catch {
      setMatches(null);
      setErr(t('care.lookupFail'));
    } finally {
      setBusy(false);
    }
  };

  const search = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setErr('');
    try {
      const typedZip = /^\d{5}$/.test(city.trim()) ? city.trim() : '';
      const where = { city: typedZip ? undefined : city.trim() || undefined, state: state.trim() || undefined };
      // Pharmacies: near the ZIP they typed, else the one they gave at the start, else the city or state.
      const m = pharmacy
        ? await findPharmacy(name.trim(), { ...where, zip: typedZip || (where.city ? '' : savedZip()) || undefined })
        : await findDoctor(name.trim(), where);
      setMatches(m);
      if (!m.length) setErr(t('care.lookupNone'));
    } catch {
      setMatches(null);
      setErr(t('care.lookupFail'));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (auto && !ran.current && name0.trim()) {
      ran.current = true;
      search();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, name0]);

  const input = {
    borderWidth: 0.5,
    borderColor: c.glassStroke,
    backgroundColor: c.glassFill,
    borderRadius: Radius.control,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 17,
    color: c.text,
  } as const;

  return (
    <View style={{ gap: 12 }} testID="doctor-lookup">
      <GlassButton testID="lookup-near" title={t(pharmacy ? 'care.nearPharm' : 'care.nearDoctor')} icon="location.fill" loading={busy} onPress={nearMe} />
      <Text style={[Type.footnote, { color: c.textSecondary, textAlign: 'center' }]}>{t('care.nearOr')}</Text>
      <TextInput testID="lookup-name" value={name} onChangeText={(v) => {
          setName(v);
          onName?.(v);
        }} placeholder={t(pharmacy ? 'care.pharmName' : 'care.nameOrNpi')} placeholderTextColor={c.textSecondary} accessibilityLabel={t(pharmacy ? 'care.pharmName' : 'care.nameOrNpi')} style={input} autoCorrect={false} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TextInput value={city} onChangeText={setCity} placeholder={t(pharmacy ? 'care.cityOrZip' : 'care.city')} placeholderTextColor={c.textSecondary} accessibilityLabel={t(pharmacy ? 'care.cityOrZip' : 'care.city')} style={[input, { flex: 2 }]} />
        <TextInput
          value={state}
          onChangeText={(v) => setState(v.toUpperCase().slice(0, 2))}
          placeholder={t('care.state')}
          placeholderTextColor={c.textSecondary}
          accessibilityLabel={t('care.state')}
          autoCapitalize="characters"
          style={[input, { flex: 1 }]}
        />
      </View>
      <GlassButton testID="lookup-go" title={busy ? t('care.lookingUp') : t('care.findDetails')} icon="magnifyingglass" loading={busy} onPress={search} variant="glass" />
      <Text style={[Type.footnote, { color: c.textSecondary }]}>{t(pharmacy ? 'care.pharmPrivacy' : 'care.lookupPrivacy')}</Text>
      {busy ? <ActivityIndicator accessibilityLabel={t('care.lookingUp')} /> : null}
      {err ? (
        <Text accessibilityLiveRegion="polite" style={[Type.subheadline, { color: c.textSecondary }]}>
          {err}
        </Text>
      ) : null}
      {matches?.length ? (
        <View style={{ gap: 10 }}>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t(pharmacy ? 'care.isThisPharm' : 'care.isThis')}
          </Text>
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.isThisSub')}</Text>
          {matches.length >= 10 && !city.trim() ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.lookupLoose')}</Text> : null}
          {matches.slice(0, 10).map((m) => (
            <GlassCard key={m.npi} padding={12} gap={6} testID="lookup-match">
              <Text style={[Type.headline, { color: c.text }]}>
                {m.name}
                {m.credential ? `, ${m.credential}` : ''}
              </Text>
              <Text style={[Type.subheadline, { color: c.textSecondary }]}>{[m.role && !pharmacy ? t(`care.role_${m.role}` as MessageKey) : '', m.specialty].filter(Boolean).join(' · ')}</Text>
              <Text style={[Type.subheadline, { color: c.text }]}>{m.address}</Text>
              {m.phone ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{m.phone}</Text> : null}
              <View style={{ flexDirection: 'row' }}>
                <ActionPill primary testID="lookup-yes" label={t('care.yesThis')} a11y={`${t('care.yesThis')}: ${m.name}, ${m.specialty}, ${m.city}`} onPress={() => onPick(m)} />
              </View>
            </GlassCard>
          ))}
        </View>
      ) : null}
      {onNone && (matches !== null || err) ? <ActionPill label={t('care.noneOfThese')} onPress={onNone} /> : null}
    </View>
  );
}
