import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';

import { ActionPill, ContactActions, CopyButton, roleLabel, useFmtDate } from '@/components/care-ui';
import { DoctorLookup } from '@/components/doctor-lookup';
import { DoctorProfileView } from '@/components/doctor-profile';
import { GlassButton, GlassCard } from '@/components/glass';
import { Screen } from '@/components/ui';
import { FactEditor } from '@/components/fact-editor';
import { FromSource, noteDeleted } from '@/components/you-ui';
import type { FactValue } from '@/lib/fact-edit';
import { noticedValue, saveFactEdit } from '@/lib/noticed';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { doctorHistory, doctorLinks, fromRow, isStaff, nameWithCredential, setPrimary, splitAddress, updateDoctor, type DoctorHistory } from '@/lib/care-team';
import { usePeople } from '@/lib/people';
import { DOCTOR_CHECK_LINKS, enrichDoctor, hasPremiumSearch, SearchError, type DoctorExtra } from '@/lib/search';
import { useCare } from '@/lib/use-care';
import { removeRow } from '@/lib/you';
import { officeLine, type Office } from '@/lib/care-parse';

/**
 * One doctor (or pharmacy) on the care team: how to reach them, "my primary doctor", the free NPI
 * Registry check ("Is this your doctor?" runs by itself for a doctor not looked up yet), Premium
 * search with the person's own Firecrawl key, links to maps and reviews, and their history (visits
 * and the lab reports they ordered).
 */
export default function DoctorScreen() {
  const c = useTheme();
  const t = useT();
  const fmt = useFmtDate();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { active } = usePeople();
  const { data } = useCare(active);
  const row = data?.contacts.find((r) => r.id === id || r.ids.includes(id));
  const m = row ? fromRow(row) : null;
  const [history, setHistory] = useState<DoctorHistory | null>(null);
  const [premium, setPremium] = useState(false);
  const [extra, setExtra] = useState<DoctorExtra | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState('');
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [savedMsg, setSavedMsg] = useState('');
  const [skipLookup, setSkipLookup] = useState(false);
  const [editing, setEditing] = useState<FactValue | null>(null);

  useEffect(() => {
    hasPremiumSearch().then(setPremium);
  }, []);
  // With a Firecrawl key, look up a doctor or pharmacy once, the first time it's opened. Results still
  // wait for "Save" before they change the record.
  const autoLooked = useRef(false);
  useEffect(() => {
    if (!premium || !m || autoLooked.current || m.lookedUpAt || isStaff(m)) return;
    autoLooked.current = true;
    setTimeout(() => findMoreRef.current?.(), 0);
  }, [premium, m]);
  const findMoreRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (m && data) doctorHistory(active, m, data).then(setHistory).catch(() => setHistory(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, id]);

  if (!data) return <Screen noTopInset>{[<ActivityIndicator key="l" />]}</Screen>;
  if (!m)
    return (
      <Screen noTopInset>
        <Text key="none" style={[Type.body, { color: c.textSecondary }]}>
          {t('care.notFound')}
        </Text>
      </Screen>
    );

  const staff = isStaff(m);
  const isDoctor = m.kind !== 'pharmacy' && !staff;
  const role = roleLabel(t, m);
  const where = splitAddress(m.address);
  const isPharm = m.kind === 'pharmacy' && !staff;
  const needsLookup = (isDoctor || isPharm) && !m.lookedUpAt && !m.npi && !skipLookup;
  const links = doctorLinks(m);

  const findMore = async () => {
    setSearching(true);
    setSearchErr('');
    setSavedMsg('');
    try {
      setExtra(await enrichDoctor(m, (done, total) => setProgress({ done, total })));
    } catch (e) {
      setSearchErr(t(`care.err_${e instanceof SearchError ? e.code : 'other'}` as MessageKey));
    } finally {
      setSearching(false);
    }
  };
  // eslint-disable-next-line react-hooks/immutability, react-hooks/refs -- latest lookup for the one-time auto run above
  findMoreRef.current = findMore;
  const saveExtra = async () => {
    if (!extra) return;
    await updateDoctor(active, m.id, {
      email: m.email || extra.email,
      url: m.url || extra.website,
      hours: m.hours || extra.hours,
      phone: m.phone || extra.phone,
      reviewsSummary:
        [extra.concerns?.length ? t('care.concernsSaved', { n: String(extra.concerns.length), list: extra.concerns.map((k) => k.title).slice(0, 3).join('; ') }) : '', extra.rating ? t('care.premiumRating', { rating: extra.rating }) : '', extra.reviewsSummary ?? ''].filter(Boolean).join('. ') || undefined,
      reviewsUrl: extra.reviewsUrl,
      profile: extra.profile ?? undefined,
      lookedUp: true,
    });
    setExtra(null);
    setSavedMsg(t('care.foundSaved'));
  };
  // The person says which of the offices found is theirs: it becomes the saved address and phone.
  const pickOffice = async (o: Office) => {
    await updateDoctor(active, m.id, { address: officeLine(o), phone: o.phone || m.phone, ...(extra?.profile ? { profile: extra.profile } : {}) });
    setSavedMsg(t('care.officePicked'));
  };

  const detail = (label: string, value: string, opts: { copy?: boolean; url?: string } = {}) =>
    value ? (
      <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
        <View style={{ flex: 1 }}>
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{label}</Text>
          {opts.url ? (
            <Text accessibilityRole="link" onPress={() => Linking.openURL(opts.url!).catch(() => {})} style={[Type.body, { color: c.link }]}>
              {value}
            </Text>
          ) : (
            <Text selectable style={[Type.body, { color: c.text }]}>
              {value}
            </Text>
          )}
        </View>
        {opts.copy ? <CopyButton text={value} label={t('care.copy')} /> : null}
      </View>
    ) : null;

  return (
    <Screen noTopInset>
      <Stack.Screen key="opts" options={{ title: m.name }} />
      <GlassCard key="head" gap={10} testID="doctor-head">
        {m.isPrimary ? <Text style={{ color: c.primary, fontWeight: '800', fontSize: 13, textTransform: 'uppercase' }}>{isDoctor ? t('care.isPrimary') : t('care.myPharmacy')}</Text> : null}
        <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
          {nameWithCredential(m)}
        </Text>
        {role || m.practice ? <Text style={[Type.body, { color: c.textSecondary }]}>{[role, m.specialty !== role ? m.specialty : '', m.practice].filter(Boolean).join(' · ')}</Text> : null}
        <ContactActions m={m} primary />
        {!m.isPrimary && !staff ? (
          <View style={{ flexDirection: 'row' }}>
            <ActionPill testID="make-primary" label={isDoctor ? t('care.makePrimary') : t('care.makePrimaryPharmacy')} onPress={() => setPrimary(active, m.id)} />
          </View>
        ) : null}
      </GlassCard>

      {needsLookup ? (
        <GlassCard key="lookup" gap={10} tint="primary">
          <DoctorLookup
            pharmacy={isPharm}
            name={m.name}
            city={where.city}
            state={where.state}
            auto
            onPick={(x) =>
              updateDoctor(active, m.id, {
                specialty: x.specialty,
                credential: m.credential || x.credential || undefined,
                role: m.role ?? x.role,
                practice: m.practice || x.practice,
                address: x.address,
                phone: m.phone || x.phone,
                fax: m.fax || x.fax,
                npi: x.npi,
                lookedUp: true,
              })
            }
            onNone={() => {
              setSkipLookup(true);
              updateDoctor(active, m.id, { lookedUp: true });
            }}
          />
        </GlassCard>
      ) : null}

      <GlassCard key="details" gap={2}>
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('care.details')}
        </Text>
        {detail(t('care.organization'), [m.organization, m.department].filter(Boolean).join(' · '))}
        {detail(t('you.f_phone'), m.phoneExt ? `${m.phone} ext. ${m.phoneExt}` : m.phone, { copy: true })}
        {detail(t('you.f_fax'), m.fax, { copy: true })}
        {detail(t('you.f_email'), m.email, { url: m.email ? `mailto:${m.email}` : undefined })}
        {detail(t('you.f_address'), m.address, { copy: true })}
        {detail(t('you.f_url'), m.url, { url: m.url ? (/^https?:/i.test(m.url) ? m.url : `https://${m.url}`) : undefined })}
        {detail(t('care.hours'), m.hours)}
        {detail(t('care.premiumReviews'), m.reviewsSummary, { url: m.reviewsUrl || undefined })}
        {detail('NPI', m.npi, { copy: true })}
        {m.profile && !extra ? <DoctorProfileView profile={m.profile} savedAddress={m.address} onPickOffice={pickOffice} /> : null}
        <FromSource sourceRef={m.relatedRef || m.sourceRef} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          <ActionPill label={t('care.edit')} onPress={() => noticedValue({ table: 'care_contacts', id: m.id, kind: 'doctor', text: m.name }).then(setEditing)} />
          {(isDoctor || isPharm) && !needsLookup && !m.npi ? <ActionPill label={t('care.findDetails')} onPress={() => updateDoctor(active, m.id, { lookedUp: false }).then(() => setSkipLookup(false))} /> : null}
        </View>
      </GlassCard>

      {!staff ? <GlassCard key="premium" gap={10}>
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('care.premium')}
        </Text>
        {premium ? (
          <>
            <GlassButton testID="premium-find" title={searching ? t('care.premiumBusy') : t('care.premiumFind')} icon="sparkles" variant="glass" loading={searching} onPress={findMore} />
            {searching && progress.total ? (
              <Text accessibilityLiveRegion="polite" style={[Type.subheadline, { color: c.text }]}>
                {t('care.searchingSources', { n: String(progress.total), done: String(progress.done) })}
              </Text>
            ) : null}
            <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.premiumPrivacy')}</Text>
          </>
        ) : (
          <>
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.premiumOff')}</Text>
            <View style={{ flexDirection: 'row' }}>
              <ActionPill label={t('care.premiumSetUp')} onPress={() => router.push('/you/premium-search' as never)} />
            </View>
          </>
        )}
        {isDoctor ? (
          <View style={{ gap: 2 }}>
            <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.officialChecks')}</Text>
            <Text accessibilityRole="link" onPress={() => Linking.openURL(DOCTOR_CHECK_LINKS.license).catch(() => {})} style={[Type.subheadline, { color: c.link }]}>{t('care.checkLicense')}</Text>
            <Text accessibilityRole="link" onPress={() => Linking.openURL(DOCTOR_CHECK_LINKS.excluded).catch(() => {})} style={[Type.subheadline, { color: c.link }]}>{t('care.checkExcluded')}</Text>
          </View>
        ) : null}
        {searchErr ? <Text style={[Type.subheadline, { color: c.danger }]}>{searchErr}</Text> : null}
        {savedMsg ? <Text accessibilityLiveRegion="polite" style={[Type.subheadline, { color: c.primary, fontWeight: '700' }]}>{savedMsg}</Text> : null}
        {extra?.failed ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.partialFail', { failed: String(extra.failed), n: String(extra.asked ?? extra.failed) })}</Text> : null}
        {extra ? (
          <View style={{ gap: 6 }} testID="premium-found">
            {!extra.website && !extra.email && !extra.hours && !extra.reviewsSummary && !extra.concerns?.length && !extra.more?.length && !extra.profile?.locations.length && !extra.profile?.affiliations.length ? (
              <Text style={[Type.body, { color: c.textSecondary }]}>{t('care.premiumNone')}</Text>
            ) : (
              <>
                <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t('care.premiumFound')}</Text>
                {detail(t('you.f_url'), extra.website ?? '', { url: extra.website })}
                {detail(t('you.f_email'), extra.email ?? '')}
                {detail(t('you.f_phone'), extra.phone ?? '')}
                {detail(t('care.hours'), extra.hours ?? '')}
                {extra.rating ? detail(t('care.premiumReviews'), t('care.premiumRating', { rating: extra.rating })) : null}
                {detail(t('care.premiumReviews'), extra.reviewsSummary ?? '', { url: extra.reviewsUrl })}
                {extra.profile ? <DoctorProfileView profile={extra.profile} savedAddress={m.address} onPickOffice={pickOffice} /> : null}
                <GlassButton title={t('care.premiumSaveFound')} onPress={saveExtra} />
              </>
            )}
            {extra.concerns?.length ? (
              <View style={{ gap: 6, marginTop: 6 }} testID="doctor-concerns">
                <Text style={[Type.subheadline, { color: c.danger, fontWeight: '700' }]}>{t('care.concernsTitle', { n: String(extra.concerns.length) })}</Text>
                <Text style={[Type.footnote, { color: c.textSecondary }]}>{t('care.concernsNote')}</Text>
                {extra.concerns.map((k) => (
                  <Pressable key={k.url} accessibilityRole="link" onPress={() => Linking.openURL(k.url).catch(() => {})} style={{ paddingVertical: 6 }}>
                    <Text style={[Type.footnote, { color: c.danger, fontWeight: '600' }]}>{t(`care.concern_${k.kind}` as MessageKey)}</Text>
                    <Text style={[Type.body, { color: c.link }]}>{k.title || k.url}</Text>
                    {k.text ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{k.text}</Text> : null}
                  </Pressable>
                ))}
              </View>
            ) : extra ? (
              <Text style={[Type.footnote, { color: c.textSecondary, marginTop: 6 }]}>{t('care.concernsNone')}</Text>
            ) : null}
            {extra.more?.length ? (
              <View style={{ gap: 4, marginTop: 6 }}>
                <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t('care.moreAbout')}</Text>
                {extra.more.map((k) => (
                  <Pressable key={k.url} accessibilityRole="link" onPress={() => Linking.openURL(k.url).catch(() => {})} style={{ paddingVertical: 4 }}>
                    <Text style={[Type.body, { color: c.link }]}>{k.title || k.url}</Text>
                    {k.text ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{k.text}</Text> : null}
                  </Pressable>
                ))}
              </View>
            ) : null}
            {extra.sources.length ? <Text style={[Type.caption1, { color: c.textSecondary }]}>{`${t('care.premiumSources')}: ${extra.sources.map((u) => u.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]).join(', ')}`}</Text> : null}
          </View>
        ) : null}
      </GlassCard> : null}

      {isDoctor ? (
        <GlassCard key="history" gap={8} testID="doctor-history">
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('care.history')}
          </Text>
          {history?.firstSeen ? (
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>
              {[t('care.firstSeen', { date: fmt(history.firstSeen) }), history.lastSeen ? t('care.lastSeen', { date: fmt(history.lastSeen) }) : ''].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
          {history?.items.length ? (
            history.items.slice(0, 8).map((h) => (
              <Pressable
                key={`${h.kind}:${h.id}`}
                accessibilityRole="button"
                onPress={() => router.push((h.kind === 'visit' ? '/you/visits' : '/tools/lab-history') as never)}
                style={{ paddingVertical: 8, borderTopWidth: 0.5, borderTopColor: c.line, minHeight: 44 }}>
                <Text style={[Type.footnote, { color: c.textSecondary }]}>
                  {fmt(h.date)} · {h.kind === 'visit' ? t('care.histVisit') : t('care.histLabs')}
                </Text>
                {h.text ? (
                  <Text numberOfLines={2} style={[Type.body, { color: c.text }]}>
                    {h.text}
                  </Text>
                ) : null}
              </Pressable>
            ))
          ) : (
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('care.noHistory')}</Text>
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <ActionPill label={t('care.tellVisit')} onPress={() => router.push('/you/visit' as never)} />
            <ActionPill label={t('care.requestLabsHere')} onPress={() => router.push(`/you/request-labs?doctor=${m.id}` as never)} />
          </View>
        </GlassCard>
      ) : null}

      {!staff ? <GlassCard key="links" gap={4}>
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('care.links')}
        </Text>
        {links.map((l) => (
          <Pressable
            key={l.id}
            accessibilityRole="link"
            accessibilityLabel={t(`care.link_${l.id}` as MessageKey)}
            onPress={() => Linking.openURL(l.url).catch(() => {})}
            style={{ minHeight: 44, justifyContent: 'center', borderTopWidth: 0.5, borderTopColor: c.line }}>
            <Text style={[Type.body, { color: c.link }]}>{t(`care.link_${l.id}` as MessageKey)} ›</Text>
          </Pressable>
        ))}
      </GlassCard> : null}

      <View key="remove" style={{ alignItems: 'center' }}>
        <ActionPill
          label={t('care.remove')}
          onPress={async () => {
            await removeRow('contacts', m.id);
            // Soft delete: the care team list offers Undo.
            noteDeleted({ kind: 'contacts', ids: [m.id], title: m.name });
            router.back();
          }}
        />
      </View>
      {editing ? (
        <FactEditor
          key="editor"
          kind="contact"
          value={editing}
          onCancel={() => setEditing(null)}
          onSave={async (v) => {
            await saveFactEdit({ table: 'care_contacts', id: m.id, kind: 'doctor' }, v);
            setEditing(null);
          }}
        />
      ) : null}
    </Screen>
  );
}
