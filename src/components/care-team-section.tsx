import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { ActionPill, ContactActions, DoctorCard, SectionHead } from '@/components/care-ui';
import { GlassCard } from '@/components/glass';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { careTeamOf, pharmaciesOf, staffByOrg } from '@/lib/care-team';
import type { YouData } from '@/lib/you';

/**
 * "Your care team": doctors (primary first), pharmacies, then other contacts (a lab's patient
 * services, billing, front desk) grouped by organization, each with call (dialing the extension)
 * and email. Used on the care team screen and, with `limit`, on the You tab.
 */
export function CareTeamSection({ data, limit }: { data: YouData | null; limit?: number }) {
  const c = useTheme();
  const t = useT();
  const doctors = careTeamOf(data);
  const pharmacies = pharmaciesOf(data);
  const orgs = staffByOrg(data);
  const shown = limit ? doctors.slice(0, limit) : doctors;
  return (
    <View style={{ gap: 10 }} testID="care-team">
      <SectionHead title={t('care.careTeam')} count={doctors.length + pharmacies.length + orgs.reduce((n, o) => n + o.people.length, 0)} action={limit ? t('care.seeAll') : undefined} onAction={() => router.push('/you/care-team' as never)} />
      {shown.map((m) => (
        <DoctorCard key={m.id} m={m} testID={`doctor-${m.id}`} />
      ))}
      {!doctors.length ? (
        <GlassCard gap={8}>
          <Text style={[Type.body, { color: c.text }]}>{t('care.noDoctor')}</Text>
        </GlassCard>
      ) : null}
      {limit && doctors.length > limit ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.moreDoctors', { count: doctors.length - limit })}</Text> : null}
      {!limit
        ? pharmacies.map((m) => (
            <GlassCard key={m.id} gap={8}>
              <Pressable accessibilityRole="button" onPress={() => router.push(`/you/doctor/${m.id}` as never)}>
                <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.myPharmacy')}</Text>
                <Text style={[Type.headline, { color: c.text }]}>{m.name} ›</Text>
              </Pressable>
              <ContactActions m={m} />
            </GlassCard>
          ))
        : null}
      {(limit ? orgs.slice(0, 2) : orgs).map((o) => (
        <GlassCard key={o.org || '-'} gap={8} testID="org-group">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {o.org || t('care.otherContacts')}
          </Text>
          {o.people.map((m) => (
            <View key={m.id} style={{ gap: 6, paddingTop: 6, borderTopWidth: 0.5, borderTopColor: c.line }}>
              <Pressable accessibilityRole="button" onPress={() => router.push(`/you/doctor/${m.id}` as never)}>
                <Text style={[Type.body, { color: c.text, fontWeight: '600' }]}>{m.name} ›</Text>
                {m.specialty || m.department ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{[m.specialty, m.department].filter(Boolean).join(' · ')}</Text> : null}
              </Pressable>
              <ContactActions m={m} />
            </View>
          ))}
        </GlassCard>
      ))}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <ActionPill testID="add-doctor" label={t('care.addDoctor')} onPress={() => router.push('/you/doctor-add' as never)} />
        {!pharmacies.length ? <ActionPill label={t('care.addPharmacy')} onPress={() => router.push('/you/doctor-add?kind=pharmacy' as never)} /> : null}
      </View>
    </View>
  );
}
