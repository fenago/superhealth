import { Linking, Text, View } from 'react-native';

import { ActionPill } from '@/components/care-ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { isVaAffiliation, officeFromLine, officeLine, sameOffice, type DoctorProfile, type Office } from '@/lib/care-parse';
import { useIsVeteran } from '@/lib/va-coverage';

/**
 * A doctor's full profile from the premium lookup: every office (address, phone, map), the hospitals
 * they work with (VA stands out for veterans), board certification, training, languages, new
 * patients and insurance. Used on the doctor screen for both fresh results and the saved profile.
 * When offices other than the saved one were found, the person can pick which one is theirs.
 */
export function DoctorProfileView({ profile, savedAddress, onPickOffice }: { profile: DoctorProfile; savedAddress: string; onPickOffice?: (o: Office) => void }) {
  const c = useTheme();
  const t = useT();
  const veteran = useIsVeteran();
  const saved = savedAddress.trim() ? officeFromLine(savedAddress) : null;
  const isSaved = (o: Office) => !!saved && sameOffice(o, saved);
  const others = profile.locations.filter((o) => !isSaved(o));
  const differs = !!onPickOffice && others.length > 0;

  const section = (label: string, items: string[]) =>
    items.length ? (
      <View key={label} style={{ gap: 2, paddingVertical: 4 }}>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{label}</Text>
        <Text selectable style={[Type.body, { color: c.text }]}>
          {items.join(' · ')}
        </Text>
      </View>
    ) : null;

  return (
    <View style={{ gap: 6 }} testID="doctor-profile">
      {profile.locations.length ? (
        <View style={{ gap: 4 }}>
          <Text accessibilityRole="header" style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>
            {t('care.officesN', { n: String(profile.locations.length) })}
          </Text>
          {differs ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.otherOffices')}</Text> : null}
          {profile.locations.map((o, i) => {
            const line = officeLine(o);
            const mine = isSaved(o);
            return (
              <View key={`${line}-${i}`} style={{ paddingVertical: 8, borderTopWidth: 0.5, borderTopColor: c.line, gap: 2 }}>
                {mine ? <Text style={[Type.footnote, { color: c.primary, fontWeight: '700' }]}>{t('care.officeSaved')}</Text> : null}
                {o.name ? <Text style={[Type.body, { color: c.text, fontWeight: '600' }]}>{o.name}</Text> : null}
                <Text selectable style={[Type.body, { color: c.text }]}>
                  {line}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                  {o.phone ? (
                    <ActionPill label={o.phone} a11y={t('care.officeCall', { phone: o.phone })} onPress={() => Linking.openURL(`tel:${o.phone.replace(/[^\d+]/g, '')}`).catch(() => {})} />
                  ) : null}
                  <ActionPill
                    label={t('care.officeMap')}
                    a11y={`${t('care.officeMap')}: ${line}`}
                    onPress={() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(line)}`).catch(() => {})}
                  />
                  {!mine && onPickOffice ? <ActionPill primary label={t('care.officeMine')} a11y={`${t('care.officeMine')}: ${line}`} onPress={() => onPickOffice(o)} /> : null}
                </View>
              </View>
            );
          })}
        </View>
      ) : null}

      {profile.affiliations.length ? (
        <View style={{ gap: 4, paddingVertical: 4 }} testID="doctor-affiliations">
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.worksWith')}</Text>
          {profile.affiliations.map((a) => {
            const va = isVaAffiliation(a);
            return (
              <View key={a} style={va ? { backgroundColor: c.primarySoft, borderRadius: 10, padding: 8 } : undefined}>
                <Text selectable style={[Type.body, { color: c.text, fontWeight: va ? '700' : '400' }]}>
                  {a}
                </Text>
                {va && veteran ? <Text style={[Type.footnote, { color: c.text }]}>{t('care.vaNote')}</Text> : null}
              </View>
            );
          })}
        </View>
      ) : null}

      {section(t('care.boardCerts'), profile.boardCertifications)}
      {section(t('care.training'), profile.education)}
      {section(t('care.languages'), profile.languages)}
      {profile.acceptingNewPatients !== null ? section(t('care.newPatients'), [profile.acceptingNewPatients ? t('care.newPatientsYes') : t('care.newPatientsNo')]) : null}
      {section(t('care.insurances'), profile.insurances)}
      <Text style={[Type.caption1, { color: c.textSecondary }]}>{t('care.profileNote')}</Text>
    </View>
  );
}
