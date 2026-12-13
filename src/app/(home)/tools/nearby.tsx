import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Keyboard, Linking, Platform, Pressable, Text, View } from 'react-native';

import { CentersSection, HospitalsSection, TreatmentSection } from '@/components/care-finder-ui';
import { TelehealthOptions } from '@/components/doctor-ui';
import { NextSteps } from '@/components/feature-ui';
import { openLink } from '@/components/rich-text';
import { ShareButton } from '@/components/share-button';
import { Field } from '@/components/tool-ui';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { LAB_TESTS } from '@/data/lab-tests';
import { useT, type MessageKey, type TFn } from '@/i18n';
import { CARE_COSTS, costText, isNight, openNow, type CareId } from '@/lib/care-costs';
import { cleanZip, roundPoint, zipPoint, type Point } from '@/lib/care-finder';
import { useStart } from '@/lib/onboarding';
import { saveTriage, useLastTriage, type LastTriage } from '@/lib/care-loop';
import { prepareCareData } from '@/lib/care-refresh';
import { fwd } from '@/lib/rtl';

type Place = {
  q: string;
  label: MessageKey;
  sub: MessageKey;
  /** The kind of place in the shared price table (care-costs.ts), when there is one. */
  care?: CareId;
  /** Price text when the table has none (or a better one for this place). */
  price?: (t: TFn) => string;
  /** Rough sort key: typical low price in dollars. */
  low: number;
};

const LAB_LOW = Math.min(...LAB_TESTS.flatMap((x) => x.offers.map((o) => o.price)));

/**
 * The kinds of places, cheapest first, ER last. Prices are the app's typical self-pay ranges
 * (care-costs.ts, checked yearly), not quotes for a specific place.
 */
const PLACES: Place[] = [
  { q: 'pharmacy', label: 'steps.nPharm', sub: 'steps.nPharmSub', care: 'pharm', price: (t) => t('steps.nPharmPrice'), low: 0 },
  { q: 'free clinic', label: 'steps.nFree', sub: 'steps.nFreeSub', price: (t) => t('steps.nFreePrice'), low: 0 },
  { q: 'community health center', label: 'steps.nChc', sub: 'steps.nChcSub', care: 'chc', low: CARE_COSTS.chc.low },
  { q: 'Quest Diagnostics OR Labcorp', label: 'steps.nLab', sub: 'steps.nLabSub', price: (t) => t('steps.nLabPrice', { price: '$' + LAB_LOW }), low: LAB_LOW },
  { q: 'urgent care', label: 'steps.nUrgent', sub: 'steps.nUrgentSub', care: 'urgent', low: CARE_COSTS.urgent.low },
  { q: 'dentist', label: 'steps.nDentist', sub: 'steps.nDentistSub', price: (t) => t('steps.nDentistPrice'), low: 150 },
  { q: 'emergency room', label: 'steps.nEr', sub: 'steps.nErSub', care: 'er', low: CARE_COSTS.er.low },
];

/** Opens the phone's maps app searching near the person (Maps lists the closest first). The location only goes to the maps app. */
function mapsUrl(q: string, at?: { latitude: number; longitude: number }) {
  const e = encodeURIComponent(q);
  if (Platform.OS === 'android') return at ? `geo:${at.latitude},${at.longitude}?q=${e}` : `geo:0,0?q=${e}`;
  return at ? `https://maps.apple.com/?q=${e}&sll=${at.latitude},${at.longitude}` : `https://maps.apple.com/?q=${e}`;
}

/** Usually open right now? From the shared table; clinics, labs and dentists keep day hours. */
/** Remember the kind of place so Home can ask "How did it go?" later, unless a "Where to go" answer is still waiting. */
function remember(p: Place, last: LastTriage | null) {
  const waiting = !!last && !last.closed && Date.now() - last.t < 3 * 86_400_000;
  if (p.care && p.care !== 'er' && !waiting) saveTriage('nearby', p.care).catch(() => {});
}

const usuallyOpen = (p: Place) => (p.care ? openNow(p.care) : !isNight());

export default function Nearby() {
  const c = useTheme();
  const [at, setAt] = useState<{ latitude: number; longitude: number }>();
  const [where, setWhere] = useState('');
  const [state, setState] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [tele, setTele] = useState(false);
  const [night] = useState(() => isNight());
  // Where the care finder searches from: always rounded (0.1 degree) or a ZIP code's center.
  const [chosen, setPoint] = useState<Point | null>(null);
  const [zip, setZip] = useState('');
  // Until they share a location or type a ZIP, use the ZIP from the start questions (it never leaves the phone).
  const start = useStart();
  const point = chosen ?? (start.zip ? zipPoint(start.zip) : null);
  const shownWhere = where || (point && !chosen && start.zip ? start.zip : '');
  const [ready, setReady] = useState(false);
  const t = useT();

  // Load any newer health center and hospital lists, and check for new ones about once a month.
  useEffect(() => {
    prepareCareData()
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const searchZip = () => {
    Keyboard.dismiss(); // the number pad has no return key; close it so the results show
    const z = cleanZip(zip);
    const p = z ? zipPoint(z) : null;
    if (!z || !p) {
      setMsg(t('carefind.zipBad'));
      return;
    }
    setMsg('');
    setPoint(p);
    if (!at) setWhere(z);
  };

  const locate = async () => {
    setBusy(true);
    setMsg('');
    try {
      const p = await Location.requestForegroundPermissionsAsync();
      if (!p.granted) {
        setMsg(t('steps.nLocOff'));
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setAt(pos.coords);
      setPoint(roundPoint({ lat: pos.coords.latitude, lon: pos.coords.longitude }));
      const [a] = await Location.reverseGeocodeAsync(pos.coords).catch(() => []);
      if (a) {
        setWhere([a.city, a.region].filter(Boolean).join(', '));
        setState(a.region ?? '');
      }
    } catch {
      setMsg(t('steps.nLocFail'));
    } finally {
      setBusy(false);
    }
  };

  const last = useLastTriage();
  const open = (p: Place) => {
    remember(p, last);
    Linking.openURL(mapsUrl(p.q, at)).catch(() => openLink(mapsUrl(p.q)));
  };

  return (
    <Screen noTopInset>
      <Card>
        <H level={3}>{shownWhere ? t('steps.nNear', { where: shownWhere }) : t('steps.nTitle')}</H>
        <Muted>{t('steps.nBody')}</Muted>
        <Muted style={{ fontSize: 13.5 }}>{t('steps.nPrivacy')}</Muted>
        {!at ? <Button testID="nearby-locate" title={busy ? t('steps.nFinding') : t('steps.nLocate')} variant="ghost" onPress={locate} /> : null}
        <View style={{ gap: 6 }}>
          <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>{t('carefind.zipLabel')}</Text>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <Field
              testID="nearby-zip"
              value={zip}
              onChangeText={setZip}
              placeholder={t('carefind.zipPlaceholder')}
              accessibilityLabel={t('carefind.zipLabel')}
              keyboardType="number-pad"
              returnKeyType="search"
              maxLength={10}
              autoComplete="postal-code"
              textContentType="postalCode"
              onSubmitEditing={searchZip}
              style={{ flex: 1 }}
            />
            <Button testID="nearby-zip-go" title={t('carefind.zipGo')} variant="ghost" onPress={searchZip} />
          </View>
          <Muted style={{ fontSize: 13 }}>{t('carefind.zipPrivacy')}</Muted>
        </View>
        {msg ? <Muted>{msg}</Muted> : null}
      </Card>

      {point && ready ? <CentersSection at={point} /> : <Muted>{t('carefind.needPlace')}</Muted>}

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
            {tele ? '⌄' : fwd()}
          </Text>
        </Pressable>
        {tele ? <TelehealthOptions night={night} /> : null}
        {PLACES.map((p) => {
          const price = p.price ? p.price(t) : p.care ? costText(p.care, t) : '';
          const isOpen = usuallyOpen(p);
          const er = p.care === 'er';
          const label = t(p.label);
          return (
            <View key={p.q} style={{ backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.md, flexDirection: 'row', alignItems: 'flex-start' }}>
            <Pressable
              testID={`nearby-${p.care ?? p.q.split(' ')[0].toLowerCase()}`}
              accessibilityRole="button"
              accessibilityLabel={t('steps.nMapsLabel', { place: label, price, open: t(isOpen ? 'steps.nOpen' : 'steps.nClosed') })}
              accessibilityHint={t(p.sub)}
              onPress={() => open(p)}
              style={({ pressed }) => ({ flex: 1, padding: 14, paddingEnd: 4, flexDirection: 'row', alignItems: 'center', gap: 10, opacity: pressed ? 0.75 : 1 })}>
              <View style={{ width: 6, alignSelf: 'stretch', borderRadius: 3, backgroundColor: er ? c.danger : c.primary }} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>{label}</Text>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{price}</Text>
                <Text style={{ color: c.textSecondary, fontSize: 14 }}>{t(p.sub)}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: isOpen ? c.medicine : c.textSecondary }} />
                    <Text style={{ color: c.textSecondary, fontSize: 13.5, fontWeight: '600' }}>{t(isOpen ? 'steps.nOpen' : 'steps.nClosed')}</Text>
                  </View>
                  <Text style={{ color: c.link, fontSize: 14, fontWeight: '700' }}>{t('steps.nMaps')} ›</Text>
                </View>
              </View>
            </Pressable>
            {/* Share the kind of place (and the town, never the exact location) so family can find one too. */}
            <View style={{ paddingTop: 6, paddingEnd: 6 }}>
              <ShareButton
                kind="place"
                variant="icon"
                label={`${t('share.sharePlace')}: ${label}`}
                place={{ name: label, note: price, mapsQuery: where ? `${p.q} near ${where}` : p.q }}
                testID={`nearby-share-${p.care ?? p.q.split(' ')[0].toLowerCase()}`}
              />
            </View>
            </View>
          );
        })}
      </View>

      {point && ready ? <HospitalsSection at={point} /> : null}
      <TreatmentSection at={point} />

      <Card>
        <H level={3}>{t('toolsb.nearOfficial')}</H>
        <Button title={t('toolsb.nearHrsa')} variant="ghost" onPress={() => openLink('https://findahealthcenter.hrsa.gov/')} />
        <Button title={t('toolsb.nearFree')} variant="ghost" onPress={() => openLink('https://nafcclinics.org/find-clinic/')} />
        <Button title={t('toolsb.nearWhere')} variant="ghost" onPress={() => router.push('/guide/where')} />
        {/florida/i.test(state) ? <Button title={t('toolsb.nearFlorida')} variant="ghost" onPress={() => router.push('/guide/florida')} /> : null}
      </Card>
      <NextSteps id="nearby" />
    </Screen>
  );
}
