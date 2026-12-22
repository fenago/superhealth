import { openDocument } from '@/lib/open-document';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { ActionPill, CueCard, SectionHead, Sparkline, useFmtDate } from '@/components/care-ui';
import { GlassCard } from '@/components/glass';
import { LinkRow, Thumb, useRowTitle } from '@/components/you-ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { costText } from '@/lib/care-costs';
import { LOOSE_CATEGORIES } from '@/lib/care-parse';
import { staffByOrg } from '@/lib/care-team';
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

/** What needs you, from the record: the recommendations (one action each) and the check-in. */
/** Urgent cues (red flags, danger-tinted): My Care pins these at the top; they can't be hidden or folded. */
export const urgentCues = (care: CareSummary) => care.cues.filter((q) => q.tint === 'danger');

/**
 * only: 'urgent' shows just the urgent cues (no check-in); 'rest' everything else. head={false}: My Care's
 * section frame draws the title, so a "See all" link sits under the cues instead.
 */
export function NextSteps({ care, only, head = true }: { care: CareSummary; only?: 'urgent' | 'rest'; head?: boolean }) {
  const c = useTheme();
  const t = useT();
  const [allCues, setAllCues] = useState(false);
  const pool = only === 'urgent' ? urgentCues(care) : only === 'rest' ? care.cues.filter((q) => q.tint !== 'danger') : care.cues;
  // Urgent ones all show, always.
  const cues = allCues || only === 'urgent' ? pool : pool.slice(0, 2);
  const more = only !== 'urgent' && pool.length > 2;
  return (
    <>
      {/* Next step: the recommendations, one action each */}
      {pool.length ? (
        <View style={{ gap: 10 }} testID={only === 'urgent' ? 'you-urgent' : 'you-cues'}>
          {head ? <SectionHead title={t('care.nextStep')} count={more ? pool.length : undefined} action={more ? (allCues ? t('care.less') : t('care.seeAll')) : undefined} onAction={() => setAllCues((a) => !a)} /> : null}
          {cues.map((q) => (
            <CueCard key={q.id} cue={q} />
          ))}
          {!head && more ? (
            <Pressable accessibilityRole="button" onPress={() => setAllCues((a) => !a)} style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ color: c.link, fontWeight: '700' }}>{allCues ? t('care.less') : `${t('care.seeAll')} · ${pool.length}`}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {only !== 'urgent' && care.checkInDue && care.questions.length ? (
        <GlassCard gap={8} tint="primary" testID="you-checkin">
          <Text style={[Type.headline, { color: c.text }]}>{care.questions.length === 6 ? t('care.ciCard') : t('care.ciCardN', { count: care.questions.length })}</Text>
          <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.ciCardSub')}</Text>
          <View style={{ flexDirection: 'row' }}>
            <ActionPill primary testID="you-checkin-start" label={t('care.ciStart')} onPress={() => router.push('/you/checkin' as never)} />
          </View>
        </GlassCard>
      ) : null}

    </>
  );
}

/** One tile of "Your care at a glance": what it is, the one fact that matters, and where a tap goes. */
function GlanceTile({ icon, label, value, sub, onPress, testID }: { icon: string; label: string; value: string; sub: string; onPress: () => void; testID: string }) {
  const c = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={`${label}: ${value}. ${sub}`} onPress={onPress} style={({ pressed }) => ({ flexGrow: 1, flexBasis: 150, opacity: pressed ? 0.85 : 1 })}>
      <GlassCard gap={4} padding={14}>
        <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>{`${icon}  ${label}`}</Text>
        <Text numberOfLines={2} style={[Type.headline, { color: c.text }]}>{value}</Text>
        <Text numberOfLines={2} style={[Type.footnote, { color: c.link, fontWeight: '600' }]}>{`${sub} ›`}</Text>
      </GlassCard>
    </Pressable>
  );
}

/** Your care at a glance: the three promises plus the pharmacy, each one tap from its page (or from getting one). */
export function AtAGlance({ data, care, head = true }: { data: YouData; care: CareSummary; head?: boolean }) {
  const c = useTheme();
  const t = useT();
  const fmt = useFmtDate();
  const doctor = care.doctors.find((d) => d.isPrimary) ?? care.doctors[0] ?? null;
  const ph = care.pharmacy;
  const isSupp = (r: { values: Record<string, string> }) => r.values.kind === 'supplement' || r.values.kind === 'herbal';
  const meds = data.meds.filter((r) => !r.values.stopped_on && !isSupp(r));
  const lab = labTrends(data)[0];
  const orgs = staffByOrg(data);
  const team = care.doctors.length + orgs.reduce((n, o) => n + o.people.length, 0);
  return (
    <View style={{ gap: 10 }} testID="you-glance">
      {head ? <SectionHead title={t('care.yourCare')} /> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <GlanceTile
          testID="glance-doctor"
          icon="🩺"
          label={t('care.glanceDoctor')}
          value={doctor ? doctor.name : t('care.glanceNoDoctor')}
          sub={doctor ? t('care.glanceDoctorSub') : t('care.glanceSeeOne', { cost: costText('tele', t).toLowerCase() })}
          onPress={() => router.push((doctor ? `/you/doctor/${doctor.id}` : '/need/doctor') as never)}
        />
        <GlanceTile
          testID="glance-meds"
          icon="💊"
          label={t('care.glanceMeds')}
          value={meds.length ? t('care.glanceMedsN', { n: String(meds.length) }) : t('care.glanceMedsNone')}
          sub={meds.length ? t('care.glancePrices') : t('care.glanceAdd')}
          onPress={() => router.push((meds.length ? '/tools/cheaper' : '/you/meds') as never)}
        />
        <GlanceTile
          testID="glance-labs"
          icon="🧪"
          label={t('care.glanceLabs')}
          value={lab ? `${lab.name} · ${lab.last.values.observed_on ? fmt(lab.last.values.observed_on) : ''}`.replace(/ · $/, '') : t('care.glanceLabsNone')}
          sub={lab ? t('care.glanceLabsSee') : t('care.glanceLabsFind')}
          onPress={() => router.push((lab ? '/tools/lab-results' : '/tools/lab-tests') as never)}
        />
        <GlanceTile
          testID="glance-pharmacy"
          icon="🏪"
          label={t('care.glancePharmacy')}
          value={ph?.name ?? care.kvPharmacy?.name ?? t('care.glancePharmNone')}
          sub={ph || care.kvPharmacy ? t('care.glancePharmSub') : t('care.glancePharmFind')}
          onPress={() => router.push((ph ? `/you/doctor/${ph.id}` : '/tools/cheaper') as never)}
        />
      </View>
      {team > 1 ? (
        <Pressable accessibilityRole="link" onPress={() => router.push('/you/care-team' as never)} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={{ color: c.link, fontWeight: '700' }}>{`${t('care.careTeam')} · ${team} ›`}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * My Care opens with this (audit B5, records first): the person's own record in four short lines, each with a
 * count and a few names, one tap from its full list: medicines taking now, conditions, latest lab results and
 * the care team. A line with nothing in it is left out; with nothing at all, one plain line and an Add button.
 */
export function RecordsSummary({ data, care }: { data: YouData; care: CareSummary }) {
  const c = useTheme();
  const t = useT();
  const fmt = useFmtDate();
  const rowTitle = useRowTitle();
  const isSupp = (r: { values: Record<string, string> }) => r.values.kind === 'supplement' || r.values.kind === 'herbal';
  const meds = data.meds.filter((r) => !r.values.stopped_on && !isSupp(r));
  const tests = new Set(data.labs.map((r) => r.values.test_key || r.title)).size;
  const lab = labTrends(data)[0];
  const names = (xs: string[]) => xs.slice(0, 3).join(', ') + (xs.length > 3 ? '…' : '');
  const lines = [
    { id: 'meds', n: meds.length, title: t('you.k_meds'), sub: names(meds.map(rowTitle)), route: '/you/meds' },
    { id: 'conditions', n: data.conditions.length, title: t('you.k_conditions'), sub: names(data.conditions.map(rowTitle)), route: '/you/conditions' },
    {
      id: 'labs',
      n: tests,
      title: t('you.k_labs'),
      sub: lab ? [lab.name, [lab.last.values.value_text, lab.last.values.unit].filter(Boolean).join(' '), lab.last.values.observed_on ? fmt(lab.last.values.observed_on) : ''].filter(Boolean).join(' · ') : '',
      route: '/tools/lab-results',
    },
    { id: 'contacts', n: care.doctors.length, title: t('you.k_contacts'), sub: names(care.doctors.map((d) => d.name)), route: '/you/contacts' },
  ].filter((l) => l.n > 0);
  return (
    <View style={{ gap: 10 }} testID="you-summary">
      <SectionHead title={t('care.yourRecord')} />
      {lines.length ? (
        <GlassCard padding={14} gap={0}>
          {lines.map((l, i) => (
            <LinkRow key={l.id} first={i === 0} testID={`you-sum-${l.id}`} title={l.title} badge={l.n} sub={l.sub} onPress={() => router.push(l.route as never)} />
          ))}
        </GlassCard>
      ) : (
        <GlassCard gap={10} padding={14} testID="you-summary-empty">
          <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('you.none')}</Text>
          <View style={{ flexDirection: 'row' }}>
            <ActionPill primary testID="you-summary-add" label={t('care.addNew')} onPress={() => router.push('/you/tell' as never)} />
          </View>
        </GlassCard>
      )}
    </View>
  );
}

/** One part of My Care's record: its title, a count for the folded header, one header action, and what it shows (null: nothing to show, so it is left out). */
export type RecordSection = { title: string; count?: number; action?: { label: string; onPress: () => void }; body: ReactNode | null };
export type RecordSectionId = 'visit' | 'meds' | 'supps' | 'conditions' | 'labs' | 'docs' | 'about';

/**
 * My Care's record as separate parts, so each can be moved, folded or hidden (Arrange My Care): last visit,
 * medicines (cards with a price button), vitamins and supplements, conditions and allergies, latest labs with a
 * small trend, documents as thumbnails, and About you. The headers are drawn by My Care's section frame.
 */
export function recordSections(
  data: YouData,
  care: CareSummary,
  { c, t, fmt }: { c: ReturnType<typeof useTheme>; t: ReturnType<typeof useT>; fmt: ReturnType<typeof useFmtDate> },
): Record<RecordSectionId, RecordSection> {
  const v = care.lastVisit;
  const isSupp = (r: { values: Record<string, string> }) => r.values.kind === 'supplement' || r.values.kind === 'herbal';
  const meds = data.meds.filter((r) => !r.values.stopped_on && !isSupp(r));
  // Vitamins and supplements: their own section (they can change lab results and mix with medicines).
  const supps = data.meds.filter((r) => !r.values.stopped_on && isSupp(r));
  const trends = labTrends(data);
  const docs = data.documents.filter((d) => d.thumb);
  const loose = data.loose;
  const go = (route: string) => () => router.push(route as never);
  const seeAll = (route: string) => ({ label: t('care.seeAll'), onPress: go(route) });

  return {
    // Last visit (doctor, pharmacy, medicines and labs are at a glance above).
    visit: {
      title: t('care.lastVisit'),
      body: (
        <GlassCard gap={8} testID="you-last-visit">
          {v ? (
            <Pressable accessibilityRole="button" onPress={go('/you/visits')} style={{ gap: 2 }}>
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
            <ActionPill label={t('care.tellVisit')} onPress={go('/you/visit')} />
          </View>
        </GlassCard>
      ),
    },
    // Medicines: cards with dose times and a price button.
    meds: {
      title: t('care.medicines'),
      count: meds.length || undefined,
      action: seeAll('/you/meds'),
      body: meds.length ? (
        <ScrollView testID="you-meds" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingEnd: 8 }}>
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
                  <ActionPill label={t('care.prices')} a11y={`${t('care.prices')}: ${m.title}`} onPress={go(`/tools/cheaper?q=${encodeURIComponent(m.title)}`)} />
                </View>
              </View>
            </GlassCard>
          ))}
        </ScrollView>
      ) : (
        <View style={{ flexDirection: 'row' }}>
          <ActionPill label={t('care.addNew')} onPress={go('/you/meds')} />
        </View>
      ),
    },
    supps: {
      title: t('care.supplements'),
      count: supps.length || undefined,
      action: seeAll('/you/meds'),
      body: supps.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} testID="you-supplements">
          {supps.map((m) => (
            <ActionPill key={m.id} label={m.title} a11y={m.title} onPress={go('/you/meds')} />
          ))}
        </View>
      ) : null,
    },
    // Conditions and allergies as chips.
    conditions: {
      title: t('care.arCondAll'),
      count: data.conditions.length + data.allergies.length || undefined,
      body:
        data.conditions.length || data.allergies.length ? (
          <GlassCard gap={10}>
            {data.conditions.length ? (
              <>
                <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                  {t('care.conditions')}
                </Text>
                <Chips rows={data.conditions} route="/you/conditions" title={(r) => (r.unconfirmed ? `${r.title} (${t('you.notConfirmed')})` : r.title)} />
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
        ) : null,
    },
    // Latest labs with a small trend.
    labs: {
      title: t('care.latestLabs'),
      count: trends.length || undefined,
      action: seeAll('/tools/lab-results'),
      body: trends.length ? (
        <GlassCard gap={8} testID="you-labs">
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
      ) : null,
    },
    // Documents as thumbnails.
    docs: {
      title: t('care.documents'),
      count: data.documents.length || undefined,
      action: seeAll('/you/documents'),
      body: docs.length ? (
        <ScrollView testID="you-docs" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {docs.slice(0, 10).map((d) => (
            <Pressable key={d.id} accessibilityRole="button" accessibilityLabel={t(`you.k_documents` as MessageKey)} onPress={() => openDocument(d.id)}>
              <Thumb uri={d.thumb!} size={72} />
            </Pressable>
          ))}
        </ScrollView>
      ) : null,
    },
    // About you: personal facts as chips, grouped.
    about: {
      title: t('care.aboutYou'),
      count: loose.length || undefined,
      action: loose.length ? seeAll('/you/loose') : undefined,
      body: (
        <GlassCard gap={10} testID="you-about">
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
      ),
    },
  };
}
