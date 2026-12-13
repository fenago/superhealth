import { useMemo, useState } from 'react';
import { Switch, Text, View } from 'react-native';

import { CenterCard, Crisis988, HospitalCard, TreatmentCard } from '@/components/care-places';
import { openLink } from '@/components/rich-text';
import { Button, Card, Chip, H, Muted } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { useLang } from '@/lib/i18n';
import { intlLocale } from '@/lib/languages';
import { careSources, nearbyCenters, nearbyHospitals, shortDate, type Point } from '@/lib/care-finder';
import { FIND_TREATMENT_SITE, findTreatment, type TreatmentKind, type TreatmentResult } from '@/lib/find-treatment';

/**
 * The care finder sections of "Care nearby" (tools/nearby.tsx), build 30 rows 8, 9 and 11.
 * `at` is always rounded (0.1 degree) or a ZIP code's center.
 */
const MAX_MILES = 40;

function useDate() {
  const { lang } = useLang();
  return (iso: string) => shortDate(iso, intlLocale(lang));
}

/** HRSA health centers, searched on the phone. */
export function CentersSection({ at }: { at: Point }) {
  const t = useT();
  const date = useDate();
  const list = useMemo(() => nearbyCenters(at, { limit: 5, maxMiles: MAX_MILES }), [at]);
  const src = careSources().centers;
  return (
    <View style={{ gap: 8 }} testID="carefind-centers">
      <H level={3}>{t('carefind.centersH')}</H>
      <Muted>{t('carefind.centersSub')}</Muted>
      {list.length ? list.map((x, i) => <CenterCard key={`${x.name}-${x.street}`} x={x} testID={`carefind-center-${i}`} />) : <Muted>{t('carefind.centersNone', { miles: MAX_MILES })}</Muted>}
      <Muted style={{ fontSize: 12.5 }}>{`${t('carefind.srcHrsa', { date: date(src.asOf) })} ${t('carefind.approx')}`}</Muted>
    </View>
  );
}

/** Hospitals with Medicare star ratings, searched on the phone. */
export function HospitalsSection({ at }: { at: Point }) {
  const t = useT();
  const date = useDate();
  const list = useMemo(() => nearbyHospitals(at, { limit: 3, maxMiles: MAX_MILES }), [at]);
  const src = careSources().hospitals;
  return (
    <View style={{ gap: 8 }} testID="carefind-hospitals">
      <H level={3}>{t('carefind.hospitalsH')}</H>
      <Muted>{t('carefind.hospitalsSub')}</Muted>
      {list.length ? list.map((x, i) => <HospitalCard key={x.id} x={x} testID={`carefind-hospital-${i}`} />) : <Muted>{t('carefind.hospitalsNone', { miles: MAX_MILES })}</Muted>}
      <Muted style={{ fontSize: 12.5 }}>{t('carefind.srcCms', { date: date(src.asOf) })}</Muted>
    </View>
  );
}

/** FindTreatment.gov, live. 988 is always shown first and stays on screen whatever the results. */
export function TreatmentSection({ at }: { at: Point | null }) {
  const c = useTheme();
  const t = useT();
  const date = useDate();
  const [kind, setKind] = useState<TreatmentKind>('mh');
  const [sliding, setSliding] = useState(true);
  const [busy, setBusy] = useState(false);
  // Results and errors belong to one search (place, kind, filter); a new choice hides the old ones.
  const key = `${at?.lat},${at?.lon},${kind},${sliding}`;
  const [found, setFound] = useState<{ key: string; res?: TreatmentResult; err?: string } | null>(null);
  const res = found?.key === key ? (found.res ?? null) : null;
  const err = found?.key === key || found?.key === 'none' ? (found.err ?? '') : '';

  const search = async () => {
    if (!at) {
      setFound({ key: 'none', err: t('carefind.mhNeedPlace') });
      return;
    }
    setBusy(true);
    setFound(null);
    try {
      setFound({ key, res: await findTreatment(at, kind, { sliding, limit: 5 }) });
    } catch {
      setFound({ key, err: t('carefind.mhFail') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <H level={3}>{t('carefind.mhH')}</H>
      <Crisis988 />
      <Muted>{t('carefind.mhSub')}</Muted>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Chip label={t('carefind.mhKindMh')} selected={kind === 'mh'} onPress={() => setKind('mh')} />
        <Chip label={t('carefind.mhKindSa')} selected={kind === 'sa'} onPress={() => setKind('sa')} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
        <Switch
          testID="carefind-sliding"
          value={sliding}
          onValueChange={setSliding}
          accessibilityLabel={t('carefind.mhSliding')}
          trackColor={{ true: c.doctor, false: c.line }}
        />
        <Text style={{ color: c.text, fontSize: 15, flex: 1 }} onPress={() => setSliding((v) => !v)}>
          {t('carefind.mhSliding')}
        </Text>
      </View>
      <Button testID="carefind-mh-search" title={busy ? t('carefind.mhSearching') : t('carefind.mhSearch')} variant="ghost" onPress={search} />
      <Muted style={{ fontSize: 12.5 }}>{t('carefind.mhPrivacy')}</Muted>
      {err ? <Muted>{err}</Muted> : null}
      {res ? (
        <View style={{ gap: 8 }} testID="carefind-mh-results">
          {res.places.length ? res.places.map((x, i) => <TreatmentCard key={`${x.name}-${i}`} x={x} testID={`carefind-mh-${i}`} />) : <Muted>{t('carefind.mhNone')}</Muted>}
          <Muted style={{ fontSize: 12.5 }}>{t('carefind.srcSamhsa', { date: date(res.checked) })}</Muted>
          <Button title={t('carefind.more')} variant="ghost" onPress={() => openLink(FIND_TREATMENT_SITE)} />
        </View>
      ) : null}
    </Card>
  );
}
