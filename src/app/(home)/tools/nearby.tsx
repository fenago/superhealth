import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, Pressable, Text, View } from 'react-native';

import { TelehealthOptions } from '@/components/doctor-ui';
import { NextSteps } from '@/components/feature-ui';
import { openLink } from '@/components/rich-text';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { isNight } from '@/lib/care-costs';

type Place = { q: string; label: string; sub: string };

const PLACES: Place[] = [
  { q: 'pharmacy', label: 'Pharmacies', sub: 'Refills, flu shots, blood pressure checks, advice' },
  { q: 'urgent care', label: 'Urgent care', sub: 'Same-day care that isn’t an emergency, usually cheaper than the ER' },
  { q: 'community health center', label: 'Community health centers', sub: 'Sliding-scale fees based on income, with or without insurance' },
  { q: 'free clinic', label: 'Free clinics', sub: 'Free or low-cost care, often run by volunteers' },
  { q: 'dentist', label: 'Dentists', sub: 'Including dental schools, which often charge less' },
  { q: 'Quest Diagnostics OR Labcorp', label: 'Lab test centers', sub: 'For blood tests you or your doctor order' },
  { q: 'emergency room', label: 'Emergency rooms', sub: 'For emergencies, call 911 first' },
];

/** Opens the phone's maps app searching near the person. The location only goes to the maps app. */
function mapsUrl(q: string, at?: { latitude: number; longitude: number }) {
  const e = encodeURIComponent(q);
  if (Platform.OS === 'android') return at ? `geo:${at.latitude},${at.longitude}?q=${e}` : `geo:0,0?q=${e}`;
  return at ? `https://maps.apple.com/?q=${e}&sll=${at.latitude},${at.longitude}` : `https://maps.apple.com/?q=${e}`;
}

export default function Nearby() {
  const c = useTheme();
  const [at, setAt] = useState<{ latitude: number; longitude: number }>();
  const [where, setWhere] = useState('');
  const [state, setState] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [tele, setTele] = useState(false);
  const [night] = useState(() => isNight());
  const t = useT();

  const locate = async () => {
    setBusy(true);
    setMsg('');
    try {
      const p = await Location.requestForegroundPermissionsAsync();
      if (!p.granted) {
        setMsg('Location is off. Searches will still work, your maps app will just ask where you are.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setAt(pos.coords);
      const [a] = await Location.reverseGeocodeAsync(pos.coords).catch(() => []);
      if (a) {
        setWhere([a.city, a.region].filter(Boolean).join(', '));
        setState(a.region ?? '');
      }
    } catch {
      setMsg('Couldn’t find your location. Searches will still work without it.');
    } finally {
      setBusy(false);
    }
  };

  const open = (q: string) => Linking.openURL(mapsUrl(q, at)).catch(() => openLink(mapsUrl(q)));

  return (
    <Screen noTopInset>
      <Card>
        <H level={3}>{where ? `Near ${where}` : 'Find care near you'}</H>
        <Muted>Tap a type of place to see the closest ones in your maps app. Your location is only used for that search and isn’t saved or sent to us.</Muted>
        {!at ? <Button testID="nearby-locate" title={busy ? 'Finding you…' : 'Use my location'} variant="ghost" onPress={locate} /> : null}
        {msg ? <Muted>{msg}</Muted> : null}
      </Card>

      <View style={{ gap: 8 }}>
        {/* Telehealth first: no travel, often open any time, and usually the cheapest visit. */}
        <Pressable
          testID="nearby-tele"
          accessibilityRole="button"
          accessibilityLabel={`${t('doctor.nearbyTele')}. ${t('doctor.nearbyTeleSub')}`}
          accessibilityState={{ expanded: tele }}
          onPress={() => setTele((v) => !v)}
          style={({ pressed }) => ({ backgroundColor: c.surface, borderColor: c.doctor, borderWidth: 1, borderRadius: Radius.md, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10, opacity: pressed ? 0.75 : 1 })}>
          <View style={{ width: 6, alignSelf: 'stretch', borderRadius: 3, backgroundColor: c.doctor }} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{t('doctor.nearbyTele')}</Text>
            <Text style={{ color: c.textSecondary, fontSize: 13.5 }}>{t('doctor.nearbyTeleSub')}</Text>
          </View>
          <Text accessible={false} importantForAccessibility="no" style={{ color: c.textSecondary, fontSize: 20 }}>
            {tele ? '⌄' : '›'}
          </Text>
        </Pressable>
        {tele ? <TelehealthOptions night={night} /> : null}
        {PLACES.map((p) => (
          <Pressable
            key={p.q}
            accessibilityRole="button"
            onPress={() => open(p.q)}
            style={({ pressed }) => ({ backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.md, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10, opacity: pressed ? 0.75 : 1 })}>
            <View style={{ width: 6, alignSelf: 'stretch', borderRadius: 3, backgroundColor: p.q === 'emergency room' ? c.danger : c.primary }} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{p.label}</Text>
              <Text style={{ color: c.textSecondary, fontSize: 13.5 }}>{p.sub}</Text>
            </View>
            <Text style={{ color: c.textSecondary, fontSize: 20 }}>›</Text>
          </Pressable>
        ))}
      </View>

      <Card>
        <H level={3}>Official finders</H>
        <Button title="Health centers (HRSA)" variant="ghost" onPress={() => openLink('https://findahealthcenter.hrsa.gov/')} />
        <Button title="Free and charitable clinics" variant="ghost" onPress={() => openLink('https://nafcclinics.org/find-clinic/')} />
        <Button title="Where to go: ER, urgent care or doctor?" variant="ghost" onPress={() => router.push('/guide/where')} />
        {/florida/i.test(state) ? <Button title="Florida: hurricanes, heat and mosquitoes" variant="ghost" onPress={() => router.push('/guide/florida')} /> : null}
      </Card>
      <NextSteps id="nearby" />
    </Screen>
  );
}
