import { Linking, Pressable, Text, View } from 'react-native';

import { openLink } from '@/components/rich-text';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type TFn } from '@/i18n';
import { addressOf, telLink, type Center, type Hospital, type PlaceItem, type PlacesBlock } from '@/lib/care-finder';
import type { Treatment } from '@/lib/find-treatment';
import { press } from '@/lib/haptics';
import { openDirections } from '@/lib/maps';

/**
 * Real places near the person (build 30 care finder): health centers, hospitals with Medicare stars,
 * mental health and drug or alcohol care. Each card has tap-to-call and directions (in the phone's
 * maps app). Also draws the AI's ```places block (markdown.tsx).
 */

/** Medicare stars, drawn as 5 marks. Screen readers hear "4 of 5 stars from Medicare". */
export function Stars({ stars, size = 16 }: { stars?: number; size?: number }) {
  const c = useTheme();
  const t = useT();
  if (!stars) return <Text style={{ color: c.textSecondary, fontSize: 13.5 }}>{t('carefind.noRating')}</Text>;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={t('carefind.starsLabel', { stars })} style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Text key={i} style={{ color: i <= stars ? c.modest : c.line, fontSize: size, lineHeight: size + 4 }}>
          {i <= stars ? '★' : '☆'}
        </Text>
      ))}
      <Text style={{ color: c.textSecondary, fontSize: 13.5, fontWeight: '600', marginStart: 4 }}>{`${stars}/5`}</Text>
    </View>
  );
}

function Action({ label, a11y, onPress, testID }: { label: string; a11y: string; onPress: () => void; testID?: string }) {
  const c = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      hitSlop={4}
      onPress={() => {
        press();
        onPress();
      }}
      style={({ pressed }) => ({
        minHeight: 44,
        paddingHorizontal: 14,
        justifyContent: 'center',
        borderRadius: Radius.control,
        backgroundColor: c.backgroundSelected,
        opacity: pressed ? 0.75 : 1,
      })}>
      <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

type CardProps = {
  name: string;
  address?: string;
  phone?: string;
  web?: string;
  miles?: number;
  stars?: number | null;
  /** Short lines under the name (fees, hours, setting). */
  lines?: string[];
  /** Small tags (Emergency room, Spanish spoken). */
  tags?: string[];
  accent?: string;
  testID?: string;
};

export function PlaceCard({ name, address, phone, web, miles, stars, lines = [], tags = [], accent, testID }: CardProps) {
  const c = useTheme();
  const t = useT();
  const tel = phone ? telLink(phone) : null;
  return (
    <View testID={testID} style={{ backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.md, padding: 14, flexDirection: 'row', gap: 10 }}>
      <View style={{ width: 6, alignSelf: 'stretch', borderRadius: 3, backgroundColor: accent ?? c.doctor }} />
      <View style={{ flex: 1, gap: 4 }}>
        <Text accessibilityRole="header" style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>
          {name}
        </Text>
        {stars !== undefined ? <Stars stars={stars ?? undefined} /> : null}
        {lines.filter(Boolean).map((l, i) => (
          <Text key={i} style={{ color: i === 0 ? c.text : c.textSecondary, fontSize: i === 0 ? 15 : 14, fontWeight: i === 0 ? '600' : '400' }}>
            {l}
          </Text>
        ))}
        {address ? (
          <Text selectable style={{ color: c.textSecondary, fontSize: 14 }}>
            {miles !== undefined ? `${t('carefind.milesAway', { miles: miles < 1 ? '<1' : Math.round(miles) })} · ` : ''}
            {address}
          </Text>
        ) : null}
        {tags.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {tags.map((g) => (
              <View key={g} style={{ backgroundColor: c.doctorSoft, borderRadius: Radius.pill, paddingHorizontal: 8, paddingVertical: 2 }}>
                <Text style={{ color: c.doctor, fontSize: 12.5, fontWeight: '700' }}>{g}</Text>
              </View>
            ))}
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
          {tel ? <Action testID={testID ? `${testID}-call` : undefined} label={t('carefind.call')} a11y={`${t('carefind.callLabel', { name })}, ${phone}`} onPress={() => Linking.openURL(tel).catch(() => {})} /> : null}
          {address ? <Action testID={testID ? `${testID}-dir` : undefined} label={t('carefind.directions')} a11y={t('carefind.dirLabel', { name })} onPress={() => openDirections(address)} /> : null}
          {web ? <Action label={t('carefind.website')} a11y={t('carefind.webLabel', { name })} onPress={() => openLink(/^https?:/i.test(web) ? web : `https://${web}`)} /> : null}
        </View>
      </View>
    </View>
  );
}

export function CenterCard({ x, testID }: { x: Center; testID?: string }) {
  const t = useT();
  const hours = x.hoursPerWeek ? t('carefind.hoursWeek', { hours: x.hoursPerWeek }) : t('carefind.hoursUnknown');
  return (
    <PlaceCard
      testID={testID}
      name={x.name}
      address={addressOf(x)}
      phone={x.phone}
      web={x.web}
      miles={x.miles}
      lines={[t('carefind.sliding'), hours]}
      tags={x.seasonal ? [t('carefind.seasonal')] : []}
    />
  );
}

export function HospitalCard({ x, testID }: { x: Hospital; testID?: string }) {
  const c = useTheme();
  const t = useT();
  return (
    <PlaceCard
      testID={testID}
      name={x.name}
      address={addressOf(x)}
      phone={x.phone}
      miles={x.miles}
      stars={x.stars ?? null}
      accent={x.er ? c.danger : c.doctor}
      tags={x.er ? [t('carefind.hasEr')] : []}
    />
  );
}

export function TreatmentCard({ x, testID }: { x: Treatment; testID?: string }) {
  const t = useT();
  const tags = [x.spanish ? t('carefind.spanish') : '', x.selfPay ? t('carefind.selfPay') : ''].filter(Boolean);
  return (
    <PlaceCard
      testID={testID}
      name={x.name}
      address={x.street ? addressOf(x) : undefined}
      phone={x.phone}
      web={x.web}
      miles={x.miles}
      lines={[x.facility ?? '', x.setting ?? '']}
      tags={tags}
    />
  );
}

/** Always next to mental health results: 988 by call or text. Never replaced by a list of places. */
export function Crisis988() {
  const c = useTheme();
  const t = useT();
  return (
    <View
      accessibilityRole="summary"
      style={{ borderRadius: Radius.md, borderWidth: 1, borderColor: c.danger, backgroundColor: c.dangerSoft, padding: 12, gap: 8 }}>
      <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '700' }}>{t('safety.crisisLine')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Pressable
          testID="carefind-988-call"
          accessibilityRole="button"
          accessibilityLabel={t('safety.call988')}
          accessibilityHint={t('safety.hintCall988')}
          onPress={() => Linking.openURL('tel:988').catch(() => {})}
          style={({ pressed }) => ({ minHeight: 48, flexGrow: 1, paddingHorizontal: 14, borderRadius: Radius.control, backgroundColor: c.danger, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}>
          <Text style={{ color: c.onDanger, fontSize: 16, fontWeight: '800' }}>{t('safety.call988')}</Text>
        </Pressable>
        <Pressable
          testID="carefind-988-text"
          accessibilityRole="button"
          accessibilityLabel={t('safety.text988')}
          accessibilityHint={t('safety.hintText988')}
          onPress={() => Linking.openURL('sms:988').catch(() => {})}
          style={({ pressed }) => ({ minHeight: 48, flexGrow: 1, paddingHorizontal: 14, borderRadius: Radius.control, backgroundColor: c.surface, borderWidth: 1, borderColor: c.danger, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '800' }}>{t('safety.text988')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- the AI's ```places block

/** The words a screen reader (or "Read as text") gives for a places block. */
export function describePlaces(p: PlacesBlock, t: TFn): string {
  const one = (x: PlaceItem) =>
    [
      x.name,
      x.miles !== undefined ? t('carefind.milesAway', { miles: Math.round(x.miles) }) : '',
      x.stars ? t('carefind.starsLabel', { stars: x.stars }) : '',
      x.note ?? '',
      x.phone ?? '',
    ]
      .filter(Boolean)
      .join(', ');
  return [p.title, t('carefind.placesLabel', { list: p.items.map(one).join('; ') }), p.source ? t('carefind.placesSource', { source: p.source }) : '']
    .filter(Boolean)
    .join('. ');
}

export function PlacesList({ title, source, items }: PlacesBlock) {
  const c = useTheme();
  return (
    <View style={{ gap: 8 }}>
      {title ? <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '700' }}>{title}</Text> : null}
      {items.map((x, i) => (
        <PlaceCard key={`${x.name}-${i}`} testID={`places-${i}`} name={x.name} address={x.address} phone={x.phone} miles={x.miles} stars={x.stars} lines={x.note ? [x.note] : []} />
      ))}
      {source ? <Text style={{ color: c.textSecondary, fontSize: 12.5 }}>{source}</Text> : null}
    </View>
  );
}
