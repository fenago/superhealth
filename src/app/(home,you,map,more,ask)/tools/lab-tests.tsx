import * as Location from 'expo-location';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';

import { PriceCompare, RangeGauge, StepFlow, fmt } from '@/components/charts';
import { GlassButton, GlassCard } from '@/components/glass';
import { LabPicksTop } from '@/components/lab-picks';
import { TooSoonNote } from '@/components/model-notes';
import { openLink } from '@/components/rich-text';
import { Field } from '@/components/tool-ui';
import { Chip, Disclosure, Muted, Screen } from '@/components/ui';
import { VaLabNote } from '@/components/va-note';
import { Type } from '@/constants/theme';
import { LAB_MAP_QUERY, LAB_NAMES, LAB_TESTS, CDC_GET_TESTED, HRSA_FINDER, getLabTest, priceRange, type LabId, type LabTest } from '@/data/lab-tests';
import {
  RANGES,
  RANGE_KEYS,
  addLabEntries,
  loadLabHistory,
  looksWrong,
  positionOf,
  roundTo,
  toCanonical,
  unitsFor,
  urgentFor,
  type LabEntry,
  type RangeKey,
} from '@/data/ranges';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey, type TFn } from '@/i18n';
import { success } from '@/lib/haptics';
import { useLang, type Lang } from '@/lib/i18n';
import { activeId } from '@/lib/people';
import { EMPTY_FORM, loadForm, saveForm } from '@/lib/profile';
import { usePromise } from '@/lib/promises';
import { addWin } from '@/lib/wins';
import { localeOf } from '@/lib/format';
import { MedlineExplain } from '@/components/lab-words-ui';
import { ORDERABLE_LOINC } from '@/lib/lab-words-core';

/**
 * Labs promise, step 1 and 2 (imagineer.md L1 "Lab Price Card" and L2 "Your value sits here").
 * Pick a common test → dated cash prices by lab, a deep link to that test's page, the nearest lab and
 * 4 steps. Then type a result (no AI) → range gauge, a plain sentence, urgent wording for dangerous
 * values, and the trend since last time.
 */

const locale = (lang: Lang) => localeOf(lang);
const dateText = (iso: string | number, lang: Lang) => {
  const d = typeof iso === 'number' ? new Date(iso) : new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString(locale(lang), { month: 'short', day: 'numeric', year: 'numeric' });
};

// A test added by the weekly price file may have no translated name in this build: use its English name.
const testName = (t: TFn, id: LabTest['id']) => t(`labs.t_${id}` as MessageKey) || getLabTest(id)?.name || id;
const resultName = (t: TFn, k: RangeKey) => t(`labs.r_${k}` as MessageKey);

function mapsUrl(q: string, at?: { latitude: number; longitude: number }) {
  const e = encodeURIComponent(q);
  if (Platform.OS === 'android') return at ? `geo:${at.latitude},${at.longitude}?q=${e}` : `geo:0,0?q=${e}`;
  return at ? `https://maps.apple.com/?q=${e}&sll=${at.latitude},${at.longitude}` : `https://maps.apple.com/?q=${e}`;
}

/** How far a value is from the usual range (0 inside it, or above it for "higher is better" tests). */
function distance(k: RangeKey, v: number) {
  const r = RANGES[k];
  if (v < r.usual[0]) return r.usual[0] - v;
  if (v > r.usual[1]) return r.higherIsBetter ? 0 : v - r.usual[1];
  return 0;
}

function SectionLabel({ text }: { text: string }) {
  const c = useTheme();
  return (
    <Text accessibilityRole="header" style={[Type.footnote, { color: c.textSecondary, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 }]}>
      {text}
    </Text>
  );
}

export default function LabTests() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const labs = usePromise('labs');
  const params = useLocalSearchParams<{ test?: string; result?: string }>();
  const [testId, setTestId] = useState<LabTest['id']>(getLabTest(params.test ?? '')?.id ?? 'a1c');
  const test = getLabTest(testId) ?? LAB_TESTS[0];

  /* ------------------------------ nearest lab ------------------------------ */
  const [at, setAt] = useState<{ latitude: number; longitude: number }>();
  const [locBusy, setLocBusy] = useState(false);
  const [locMsg, setLocMsg] = useState('');
  const locate = async () => {
    setLocBusy(true);
    setLocMsg('');
    try {
      const p = await Location.requestForegroundPermissionsAsync();
      if (!p.granted) return setLocMsg(t('labs.locationOff'));
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setAt(pos.coords);
    } catch {
      setLocMsg(t('labs.locationOff'));
    } finally {
      setLocBusy(false);
    }
  };
  const openMaps = (lab: LabId) => Linking.openURL(mapsUrl(LAB_MAP_QUERY[lab], at)).catch(() => openLink(mapsUrl(LAB_MAP_QUERY[lab])));

  /* ---------------------------- your value sits here ---------------------------- */
  const firstResult = (RANGE_KEYS as string[]).includes(params.result ?? '') ? (params.result as RangeKey) : (test.results[0] ?? 'a1c');
  const [rk, setRk] = useState<RangeKey>(firstResult);
  const [typed, setTyped] = useState('');
  const [unit, setUnit] = useState(RANGES[firstResult].unit);
  const [shown, setShown] = useState<{ key: RangeKey; value: number; typed: number; unit: string; at: number } | null>(null);
  const [bad, setBad] = useState('');
  const [history, setHistory] = useState<LabEntry[]>([]);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    loadLabHistory(activeId()).then(setHistory);
  }, []);

  const pickTest = (id: LabTest['id']) => {
    setTestId(id);
    const first = getLabTest(id)?.results[0];
    if (first) pickResult(first);
  };
  const pickResult = (k: RangeKey) => {
    setRk(k);
    setUnit(RANGES[k].unit);
    setShown(null);
    setBad('');
    setSaved(false);
  };

  const show = () => {
    setSaved(false);
    const n = parseFloat(typed.replace(',', '.').replace(/[^\d.]/g, ''));
    const v = toCanonical(rk, n, unit);
    if (v === null || !Number.isFinite(n) || looksWrong(rk, v)) {
      setShown(null);
      setBad(t('labs.checkNumber', { unit }));
      return;
    }
    setBad('');
    setShown({ key: rk, value: roundTo(v, RANGES[rk].dp), typed: n, unit, at: Date.now() });
  };

  const last = useMemo(() => (shown ? history.find((e) => e.key === shown.key && e.t < shown.at) : undefined), [history, shown]);

  const save = async () => {
    if (!shown) return;
    const id = activeId();
    const all = await addLabEntries(id, [{ key: shown.key, value: shown.value }]);
    const fk = RANGES[shown.key].formKey;
    if (fk) {
      const f = (await loadForm(id)) ?? EMPTY_FORM;
      await saveForm({ ...f, labs: { ...f.labs, [fk]: String(shown.value) } }, id);
    }
    if (last && distance(shown.key, shown.value) < distance(shown.key, last.value)) {
      const r = RANGES[shown.key];
      addWin(t('labs.winCloser', { test: resultName(t, shown.key), last: fmt(last.value, r.unit), value: fmt(shown.value, r.unit) }), { emoji: '🧪' });
    } else success();
    setHistory(all);
    setSaved(true);
  };

  const [lo, hi] = priceRange(test);
  const r = shown ? RANGES[shown.key] : null;
  const pos = shown ? positionOf(shown.key, shown.value) : 'in';
  const urgent = shown ? urgentFor(shown.key, shown.value) : null;
  const valueText = shown && r ? fmt(shown.value, r.unit) : '';
  const rangeText = r ? `${fmt(r.usual[0], r.unit)}–${fmt(r.usual[1], r.unit)}` : '';
  const sentence = !shown || !r ? '' : pos === 'in' ? t('labs.sIn', { value: valueText, range: rangeText }) : pos === 'below' ? t('labs.sBelow', { value: valueText, range: rangeText }) : r.higherIsBetter ? t('labs.sAboveGood', { value: valueText }) : t('labs.sAbove', { value: valueText, range: rangeText });

  let trend = '';
  if (shown && r && last) {
    const diff = roundTo(shown.value - last.value, r.dp);
    const lastText = fmt(last.value, r.unit);
    const date = dateText(last.t, lang);
    trend = diff === 0 ? t('labs.trendSame', { date }) : t(diff < 0 ? 'labs.trendDown' : 'labs.trendUp', { last: lastText, date, diff: fmt(Math.abs(diff), r.unit) });
  }
  const closer = !!(shown && last && distance(shown.key, shown.value) < distance(shown.key, last.value));

  return (
    <Screen noTopInset>
      <Stack.Screen options={{ title: t('labs.screenTitle') }} />

      {/* ------------------------------ 1. Which test? ------------------------------ */}
      {/* Buttons first; looking up a single test comes after. */}
      {params.test ? null : <LabPicksTop />}
      <VaLabNote />
      <GlassButton title={t('labs.notSure')} variant="glass" icon="sparkles" onPress={() => router.push('/tools/insights')} testID="labs-not-sure" />
      <GlassButton title={t('tools.n_hometests')} variant="glass" icon="storefront" onPress={() => router.push('/tools/home-tests' as never)} testID="labs-home-tests" />
      <GlassButton title={t('tools.n_labcorp')} variant="glass" icon="cross.vial" onPress={() => router.push('/tools/labcorp' as never)} testID="labs-labcorp" />

      <View style={{ gap: 8 }}>
        <SectionLabel text={t('labs.whichTest')} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} testID="labs-test-chips">
          {LAB_TESTS.map((x) => (
            <Chip key={x.id} label={testName(t, x.id)} selected={x.id === testId} onPress={() => pickTest(x.id)} />
          ))}
        </View>
      </View>

      <TooSoonNote test={testId} />

      {/* ------------------------------ 2. Lab price card ------------------------------ */}
      <GlassCard tint="accent" gap={12} testID="labs-price-card">
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          {lo === hi ? t('labs.priceOne', { test: testName(t, test.id), price: fmt(lo, '$') }) : t('labs.priceHeadline', { test: testName(t, test.id), range: `${fmt(lo, '$')}–${fmt(hi, '$')}` })}
        </Text>
        <Muted>{t(`labs.w_${test.id}` as MessageKey)}</Muted>
        {test.noDoctorOrder ? (
          <View style={{ alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: labs.accentSoft }}>
            <Text style={{ color: labs.accent, fontWeight: '800', fontSize: 13.5 }}>✓ {t('labs.noOrder')}</Text>
          </View>
        ) : null}
        <PriceCompare
          title={t('labs.pricesTitle')}
          accent={labs.accent}
          showSavings={test.id !== 'sti'}
          items={
            lo === hi
              ? // Same price everywhere: one bar, so no lab is marked "lowest" on a tie.
                [{ label: test.offers.map((o) => LAB_NAMES[o.lab]).join(' · '), low: lo, note: test.offers.map((o) => `${LAB_NAMES[o.lab]}: ${o.name}`).join('. ') }]
              : test.offers.map((o) => ({ label: LAB_NAMES[o.lab], low: o.price, note: o.name }))
          }
          note={t('labs.priceNote', { date: dateText(test.checked, lang) })}
        />
        {test.id === 'sti' ? <Muted>{t('labs.stiDiffer')}</Muted> : null}
        {test.id === 'pregnancy' ? <Muted>{t('labs.pregnancyNote')}</Muted> : null}
        <View style={{ gap: 8 }}>
          {test.offers.map((o) => (
            <GlassButton
              key={o.lab}
              testID={`labs-order-${o.lab}`}
              title={`${t('labs.orderAt', { lab: LAB_NAMES[o.lab] })} · ${fmt(o.price, '$')}`}
              variant={o === test.offers.find((x) => x.price === lo) ? 'primary' : 'glass'}
              icon="arrow.up.right.square"
              onPress={() => openLink(o.url)}
            />
          ))}
        </View>
        <Muted>{t('labs.notEveryState')}</Muted>
        {test.id === 'sti' ? (
          <>
            <Muted>{t('labs.stiFree')}</Muted>
            <GlassButton title={t('labs.stiFreeBtn')} variant="glass" onPress={() => openLink(CDC_GET_TESTED)} />
          </>
        ) : (
          <>
            <Muted>{t('labs.chcNote')}</Muted>
            <GlassButton title={t('labs.findChc')} variant="glass" onPress={() => openLink(HRSA_FINDER)} />
          </>
        )}
      </GlassCard>

      {/* What the test is, in plain words from MedlinePlus (only the test's code is sent). */}
      {ORDERABLE_LOINC[test.id] ? (
        <GlassCard gap={8} testID="labs-medline">
          <MedlineExplain code={{ system: 'loinc', code: ORDERABLE_LOINC[test.id] }} sensitive={test.id === 'pregnancy' || test.id === 'sti'} />
        </GlassCard>
      ) : null}

      {/* ------------------------------ 3. Nearest lab ------------------------------ */}
      <View style={{ gap: 8 }}>
        <SectionLabel text={t('labs.nearestTitle')} />
        <GlassCard gap={10}>
          {!at ? <GlassButton title={locBusy ? t('labs.finding') : t('labs.useLocation')} variant="glass" icon="location" onPress={locate} testID="labs-locate" /> : null}
          {locMsg ? <Muted>{locMsg}</Muted> : null}
          {/* Jason Health draws blood at Quest labs, so its "nearest lab" is the Quest button. */}
          {test.offers.filter((o) => o.lab !== 'jason').map((o) => (
            <GlassButton key={o.lab} title={t('labs.nearLab', { lab: LAB_NAMES[o.lab] })} variant="glass" icon="mappin.and.ellipse" onPress={() => openMaps(o.lab)} />
          ))}
          <Muted>{t('labs.locationPrivacy')}</Muted>
        </GlassCard>
      </View>

      {/* ------------------------------ 4. How it works ------------------------------ */}
      <StepFlow title={t('labs.stepsTitle')} accent={labs.accent} steps={[t('labs.step1'), t('labs.step2'), t('labs.step3'), t('labs.step4')]} testID="labs-steps" />

      {/* ------------------------------ 5. Your value sits here ------------------------------ */}
      <Disclosure title={t('labpick.typeIn')} testID="labs-type-in">
        <GlassCard gap={12} testID="labs-value-card">
          <Muted>{t('labs.valueIntro')}</Muted>
          <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{t('labs.whichResult')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {RANGE_KEYS.map((k) => (
              <Chip key={k} label={resultName(t, k)} selected={k === rk} onPress={() => pickResult(k)} />
            ))}
          </View>
          <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{t('labs.yourNumber')}</Text>
          <Field
            testID="labs-value-input"
            value={typed}
            onChangeText={(s) => {
              setTyped(s);
              setShown(null);
              setSaved(false);
            }}
            keyboardType="decimal-pad"
            accessibilityLabel={`${t('labs.yourNumber')}, ${resultName(t, rk)}, ${unit}`}
            returnKeyType="done"
            onSubmitEditing={show}
          />
          {unitsFor(rk).length > 1 ? (
            <>
              <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{t('labs.unitLabel')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {unitsFor(rk).map((u) => (
                  <Chip
                    key={u}
                    label={u}
                    selected={u === unit}
                    onPress={() => {
                      setUnit(u);
                      setShown(null);
                    }}
                  />
                ))}
              </View>
            </>
          ) : (
            <Muted>{t('labs.unitLabel')}: {RANGES[rk].unit}</Muted>
          )}
          <GlassButton title={t('labs.show')} onPress={show} disabled={!typed.trim()} testID="labs-show" />
          {bad ? <Text style={{ color: c.danger, fontSize: 15 }}>{bad}</Text> : null}
        </GlassCard>
      </Disclosure>

      {shown && r ? (
        <View style={{ gap: 12 }} testID="labs-result">
          {urgent ? (
            <GlassCard tint="danger" gap={10} testID="labs-urgent">
              <Text accessibilityRole="header" style={[Type.title3, { color: c.danger }]}>
                {t(urgent.level === 'now' ? 'labs.urgentNow' : 'labs.urgentToday')}
              </Text>
              <Text style={[Type.body, { color: c.text }]}>{t(`labs.u_${urgent.msg}` as MessageKey)}</Text>
              {urgent.level === 'now' ? <GlassButton title={t('safety.call911')} variant="danger" icon="phone.fill" onPress={() => openLink('tel:911')} /> : null}
              <Muted>{t('labs.labCalled')}</Muted>
            </GlassCard>
          ) : null}
          {shown.unit !== r.unit ? <Muted>{t('labs.converted', { typed: fmt(shown.typed, shown.unit), value: valueText })}</Muted> : null}
          <RangeGauge title={t('labs.gaugeTitle', { test: resultName(t, shown.key) })} value={shown.value} unit={r.unit} usual={r.usual} min={r.min} max={r.max} source={r.source} />
          {/* With an urgent value, the urgent card is the message: no "bring this to your next visit". */}
          {!urgent ? (
            <Text style={[Type.body, { color: c.text }]} testID="labs-sentence">
              {sentence}
            </Text>
          ) : null}
          {r.varies ? <Muted>{t(r.varies === 'sex' ? 'labs.variesSex' : 'labs.variesAge')}</Muted> : null}
          {trend ? <Text style={[Type.body, { color: c.text, fontWeight: '600' }]}>{trend}</Text> : null}
          {closer ? <Text style={[Type.body, { color: labs.accent, fontWeight: '700' }]}>{t('labs.trendCloser')}</Text> : null}
          <Muted>{t('labs.oneResult')}</Muted>
          <GlassButton title={saved ? t('labs.saved') : t('labs.save')} variant="glass" onPress={save} disabled={saved} testID="labs-save" />
          {saved ? <Muted>{t('labs.savedNote')}</Muted> : null}
        </View>
      ) : null}

      <GlassButton title={t('labs.snap')} variant="glass" icon="camera" onPress={() => router.push('/tools/lab-photo')} />
    </Screen>
  );
}
