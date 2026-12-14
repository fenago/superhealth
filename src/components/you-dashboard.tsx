import { openDocument } from '@/lib/open-document';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';

import { BloodCard } from '@/components/blood-card';
import { BodyCard } from '@/components/body-card';
import { ActionPill, CueCard, DoctorCard, SectionHead, Sparkline, telUrl, useFmtDate } from '@/components/care-ui';
import { GlassCard } from '@/components/glass';
import { Thumb } from '@/components/you-ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { costText } from '@/lib/care-costs';
import { LOOSE_CATEGORIES } from '@/lib/care-parse';
import { staffByOrg } from '@/lib/care-team';
import { openMaps } from '@/lib/maps';
import type { CareSummary } from '@/lib/use-care';
import type { YouData, YouRow } from '@/lib/you';

/** A small rounded label. */
function Tag({ label, onPress, tint }: { label: string; onPress?: () => void; tint?: string }) {
  const c = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={label}
      disabled={!onPress}
      onPress={onPress}
      style={{ minHeight: 36, paddingHorizontal: 12, paddingVertical: 7, borderRadius: Radius.pill, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: tint ?? c.glassStroke, justifyContent: 'center' }}>
      <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

/** Up to `n` chips, then "+3 more" that opens the full list. */
function Chips({ rows, route, n = 8, title }: { rows: YouRow[]; route: string; n?: number; title: (r: YouRow) => string }) {
  const t = useT();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {rows.slice(0, n).map((r) => (
        <Tag key={r.id} label={title(r)} onPress={() => router.push(route as never)} />
      ))}
      {rows.length > n ? <Tag label={`+${rows.length - n} ${t('care.more').toLowerCase()}`} onPress={() => router.push(route as never)} /> : null}
    </View>
  );
}

/** Latest result per test, with a tiny trend when there are 2+ numbers. */
function labTrends(d: YouData) {
  const by = new Map<string, { name: string; values: number[]; last: YouRow }>();
  const sorted = [...d.labs].sort((a, b) => (a.values.observed_on ?? '').localeCompare(b.values.observed_on ?? ''));
  for (const r of sorted) {
    const k = r.values.test_key || r.title;
    const n = parseFloat(r.values.value_text ?? '');
    const g = by.get(k) ?? { name: r.values.name || (k.startsWith('said:') ? k.slice(5) : k.toUpperCase()), values: [], last: r };
    if (Number.isFinite(n)) g.values.push(n);
    g.last = r;
    by.set(k, g);
  }
  return [...by.values()].sort((a, b) => (b.last.values.observed_on ?? '').localeCompare(a.last.values.observed_on ?? '')).slice(0, 4);
}

/**
 * The You tab as an actionable dashboard: "Your care" (doctor, pharmacy, last visit, next step),
 * recommendations with one action each, the check-in, blood type, then compact sections (medicines,
 * conditions, labs, documents, about you). The full record stays one tap away.
 */
export function YouDashboard({ personId, data, care }: { personId: string; data: YouData; care: CareSummary }) {
  const c = useTheme();
  const t = useT();
  const fmt = useFmtDate();
  const [allCues, setAllCues] = useState(false);
  const doctor = care.doctors[0] ?? null;
  const ph = care.pharmacy;
  const v = care.lastVisit;
  const isSupp = (r: { values: Record<string, string> }) => r.values.kind === 'supplement' || r.values.kind === 'herbal';
  const meds = data.meds.filter((r) => !r.values.stopped_on && !isSupp(r));
  // Vitamins and supplements: their own section (they can change lab results and mix with medicines).
  const supps = data.meds.filter((r) => !r.values.stopped_on && isSupp(r));
  const trends = labTrends(data);
  const docs = data.documents.filter((d) => d.thumb);
  const loose = data.loose;
  const cues = allCues ? care.cues : care.cues.slice(0, 2);
  const orgs = staffByOrg(data);

  return (
    <View style={{ gap: 16 }} testID="you-dashboard">
      <SectionHead title={t('care.yourCare')} />

      {/* My doctor */}
      {doctor ? (
        <View style={{ gap: 6 }}>
          <DoctorCard m={doctor} testID="you-my-doctor" />
          {care.doctors.length > 1 || orgs.length ? (
            <Pressable accessibilityRole="link" onPress={() => router.push('/you/care-team' as never)} style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ color: c.link, fontWeight: '700' }}>
                {t('care.careTeam')} · {care.doctors.length + orgs.reduce((n, o) => n + o.people.length, 0) + (ph ? 1 : 0)} ›
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        // No doctor saved: most people here don't have one, so this is a way to see one today, not an empty slot.
        <GlassCard gap={8} testID="you-no-doctor">
          <Text style={[Type.headline, { color: c.text }]}>{t('care.noDocTitle')}</Text>
          <Text style={[Type.subheadline, { color: c.textSecondary }]}>
            {t('care.noDocSub', { cost: costText('tele', t).toLowerCase() })}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <ActionPill primary testID="you-no-doctor-video" label={t('care.noDocVideo')} onPress={() => router.push('/tools/nearby' as never)} />
            <ActionPill testID="you-no-doctor-clinic" label={t('care.noDocClinic')} onPress={() => router.push('/tools/nearby?inperson=1' as never)} />
          </View>
          <Pressable testID="add-doctor" accessibilityRole="button" onPress={() => router.push('/you/doctor-add' as never)} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: c.link, fontWeight: '700' }}>{t('care.noDocHave')} ›</Text>
          </Pressable>
          <Pressable testID="find-specialist" accessibilityRole="link" onPress={() => router.push('/you/find-specialist' as never)} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: c.link, fontWeight: '700' }}>{t('care.fsLink')} ›</Text>
          </Pressable>
        </GlassCard>
      )}

      {/* My pharmacy + last visit, side by side when there is room */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <View style={{ flexGrow: 1, flexBasis: 260 }}>
          <GlassCard gap={8} testID="you-pharmacy">
            <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>{t('care.myPharmacy')}</Text>
            {ph || care.kvPharmacy ? (
              <>
                <Pressable accessibilityRole="button" disabled={!ph} onPress={() => ph && router.push(`/you/doctor/${ph.id}` as never)}>
                  <Text style={[Type.headline, { color: c.text }]}>
                    {ph?.name ?? care.kvPharmacy?.name}
                    {ph ? ' ›' : ''}
                  </Text>
                  {ph?.hours ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{ph.hours}</Text> : null}
                </Pressable>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {ph?.phone ? <ActionPill primary label={t('care.call')} a11y={`${t('care.call')} ${ph.name}`} onPress={() => Linking.openURL(telUrl(ph.phone)).catch(() => {})} /> : null}
                  {care.kvPharmacy && !ph ? (
                    <ActionPill label={t('care.directions')} onPress={() => openMaps(care.kvPharmacy!.name, { latitude: care.kvPharmacy!.lat, longitude: care.kvPharmacy!.lng })} />
                  ) : null}
                </View>
              </>
            ) : (
              // No pharmacy saved: show where the medicine costs least first, then let them pick one.
              <View testID="you-no-pharmacy" style={{ gap: 8 }}>
                <Text style={[Type.headline, { color: c.text }]}>{t('care.noPharmTitle')}</Text>
                <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.noPharmSub')}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <ActionPill primary testID="you-no-pharmacy-prices" label={t('care.noPharmPrices')} onPress={() => router.push('/tools/cheaper' as never)} />
                  <ActionPill testID="you-set-pharmacy" label={t('care.setPharmacy')} onPress={() => router.push('/you/doctor-add?kind=pharmacy' as never)} />
                </View>
              </View>
            )}
          </GlassCard>
        </View>
        <View style={{ flexGrow: 1, flexBasis: 260 }}>
          <GlassCard gap={8} testID="you-last-visit">
            <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>{t('care.lastVisit')}</Text>
            {v ? (
              <Pressable accessibilityRole="button" onPress={() => router.push('/you/visits' as never)} style={{ gap: 2 }}>
                <Text style={[Type.headline, { color: c.text }]}>
                  {fmt(v.date)}
                  {v.doctor ? ` · ${t('care.visitWith', { name: v.doctor })}` : ''}
                </Text>
                {v.summary ? (
                  <Text numberOfLines={2} style={[Type.subheadline, { color: c.textSecondary }]}>
                    {v.summary}
                  </Text>
                ) : null}
                {v.followUpOn ? <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t('care.followUpDue', { date: fmt(v.followUpOn) })}</Text> : null}
              </Pressable>
            ) : (
              <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.noVisit')}</Text>
            )}
            <View style={{ flexDirection: 'row' }}>
              <ActionPill label={t('care.tellVisit')} onPress={() => router.push('/you/visit' as never)} />
            </View>
          </GlassCard>
        </View>
      </View>

      {/* Next step: the recommendations, one action each */}
      {care.cues.length ? (
        <View style={{ gap: 10 }} testID="you-cues">
          <SectionHead title={t('care.nextStep')} count={care.cues.length > 2 ? care.cues.length : undefined} action={care.cues.length > 2 ? (allCues ? t('care.less') : t('care.seeAll')) : undefined} onAction={() => setAllCues((a) => !a)} />
          {cues.map((q) => (
            <CueCard key={q.id} cue={q} />
          ))}
        </View>
      ) : null}

      {care.checkInDue && care.questions.length ? (
        <GlassCard gap={8} tint="primary" testID="you-checkin">
          <Text style={[Type.headline, { color: c.text }]}>{care.questions.length === 6 ? t('care.ciCard') : t('care.ciCardN', { count: care.questions.length })}</Text>
          <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.ciCardSub')}</Text>
          <View style={{ flexDirection: 'row' }}>
            <ActionPill primary testID="you-checkin-start" label={t('care.ciStart')} onPress={() => router.push('/you/checkin' as never)} />
          </View>
        </GlassCard>
      ) : null}

      <BodyCard personId={personId} />
      <BloodCard personId={personId} />

      {/* Medicines: cards with dose times and a price button */}
      <View style={{ gap: 8 }}>
        <SectionHead title={t('care.medicines')} count={meds.length || undefined} action={t('care.seeAll')} onAction={() => router.push('/you/meds' as never)} />
        {meds.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingEnd: 8 }}>
            {meds.slice(0, 8).map((m) => (
              <GlassCard key={m.id} padding={12} gap={6} testID={`you-med-${m.id}`}>
                <View style={{ width: 170, gap: 4 }}>
                  <Text numberOfLines={2} style={[Type.headline, { color: c.text }]}>
                    {m.title}
                  </Text>
                  <Text numberOfLines={2} style={[Type.footnote, { color: c.textSecondary }]}>
                    {m.values.dose_text || t('care.noTime')}
                  </Text>
                  <View style={{ flexDirection: 'row', marginTop: 4 }}>
                    <ActionPill label={t('care.prices')} a11y={`${t('care.prices')}: ${m.title}`} onPress={() => router.push(`/tools/cheaper?q=${encodeURIComponent(m.title)}` as never)} />
                  </View>
                </View>
              </GlassCard>
            ))}
          </ScrollView>
        ) : (
          <ActionPill label={t('care.addNew')} onPress={() => router.push('/you/meds' as never)} />
        )}
      </View>

      {supps.length ? (
        <View style={{ gap: 8 }} testID="you-supplements">
          <SectionHead title={t('care.supplements')} count={supps.length} action={t('care.seeAll')} onAction={() => router.push('/you/meds' as never)} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {supps.map((m) => (
              <ActionPill key={m.id} label={m.title} a11y={m.title} onPress={() => router.push('/you/meds' as never)} />
            ))}
          </View>
        </View>
      ) : null}

      {/* Conditions and allergies as chips */}
      {data.conditions.length || data.allergies.length ? (
        <GlassCard gap={10}>
          {data.conditions.length ? (
            <>
              <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                {t('care.conditions')}
              </Text>
              <Chips rows={data.conditions} route="/you/conditions" title={(r) => r.title} />
            </>
          ) : null}
          {data.allergies.length ? (
            <>
              <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                {t('care.allergies')}
              </Text>
              <Chips rows={data.allergies} route="/you/allergies" title={(r) => r.title} />
            </>
          ) : null}
        </GlassCard>
      ) : null}

      {/* Latest labs with a small trend */}
      {trends.length ? (
        <GlassCard gap={8} testID="you-labs">
          <SectionHead title={t('care.latestLabs')} action={t('care.seeAll')} onAction={() => router.push('/tools/lab-results' as never)} />
          {trends.map((g) => (
            <View key={g.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
              <View style={{ flex: 1 }}>
                <Text style={[Type.body, { color: c.text, fontWeight: '600' }]}>{g.name}</Text>
                <Text style={[Type.footnote, { color: c.textSecondary }]}>
                  {[g.last.values.value_text, g.last.values.unit].filter(Boolean).join(' ')}
                  {g.last.values.observed_on ? ` · ${fmt(g.last.values.observed_on)}` : ''}
                </Text>
              </View>
              <Sparkline values={g.values} label={`${g.name}: ${g.values.join(', ')}`} />
            </View>
          ))}
        </GlassCard>
      ) : null}

      {/* Documents as thumbnails */}
      {docs.length ? (
        <View style={{ gap: 8 }}>
          <SectionHead title={t('care.documents')} count={data.documents.length} action={t('care.seeAll')} onAction={() => router.push('/you/documents' as never)} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {docs.slice(0, 10).map((d) => (
              <Pressable key={d.id} accessibilityRole="button" accessibilityLabel={t(`you.k_documents` as MessageKey)} onPress={() => openDocument(d.id)}>
                <Thumb uri={d.thumb!} size={72} />
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {/* About you: personal facts as chips, grouped */}
      <GlassCard gap={10} testID="you-about">
        <SectionHead title={t('care.aboutYou')} action={loose.length ? t('care.seeAll') : undefined} onAction={() => router.push('/you/loose' as never)} />
        {loose.length ? (
          LOOSE_CATEGORIES.map((cat) => {
            const rows = loose.filter((r) => (r.values.category || 'other') === cat);
            return rows.length ? (
              <View key={cat} style={{ gap: 6 }}>
                <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>{t(`care.cat_${cat}` as MessageKey)}</Text>
                <Chips rows={rows} route="/you/loose" n={5} title={(r) => r.title} />
              </View>
            ) : null;
          })
        ) : (
          <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.aboutYouSub')}</Text>
        )}
      </GlassCard>
    </View>
  );
}
