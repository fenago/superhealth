import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { CostBars, fmt } from '@/components/charts';
import { GlassButton, GlassCard } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Field } from '@/components/tool-ui';
import { Chip, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { FREE_LINKS, HOME_TESTS, STORE_NAMES, STORES, getHomeTest, homePriceRange, storeSearch, type HomeTest } from '@/data/home-tests';
import { testById } from '@/data/lab-catalog';
import { looksWrong, type RangeKey } from '@/data/ranges';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey, type TFn } from '@/i18n';
import { success } from '@/lib/haptics';
import { useLang, type Lang } from '@/lib/i18n';
import { saveLabReport } from '@/lib/lab-store';
import { activeId } from '@/lib/people';
import { usePromise } from '@/lib/promises';

/**
 * Home tests from the drugstore (Labs promise). Pick an over-the-counter test → store price range,
 * what it tells you and what it can't, "Then what?" (when to see a doctor or call 911), store search
 * buttons (product name only) and a free option first where one exists. A1C, cholesterol, blood sugar
 * and pregnancy results can be saved to lab results, marked as a home test (lab-store saveLabReport).
 * Sensitive tests (HIV, pregnancy, ovulation, drug screens): no reminders, no Home card, no cloud AI.
 */

const locale = (lang: Lang) => (lang === 'es' ? 'es-US' : lang === 'ht' ? 'fr-HT' : 'en-US');
const dateText = (iso: string, lang: Lang) => new Date(`${iso}T12:00:00`).toLocaleDateString(locale(lang), { month: 'short', day: 'numeric', year: 'numeric' });
const k = (key: string) => key as MessageKey;
const nameOf = (t: TFn, x: HomeTest) => t(k(`hometests.n_${x.id}`));

/** Catalog id → the app's range key, to catch a mistyped number (ranges.ts looksWrong). */
const RANGE_OF: Record<string, RangeKey> = { 'hemoglobin-a1c': 'a1c', glucose: 'glu', 'total-cholesterol': 'chol', 'hdl-cholesterol': 'hdl', triglycerides: 'tg' };
const LABEL_OF: Record<string, string> = {
  'hemoglobin-a1c': 'hometests.r_a1c',
  glucose: 'hometests.r_glucose',
  'total-cholesterol': 'hometests.r_chol',
  'hdl-cholesterol': 'hometests.r_hdl',
  triglycerides: 'hometests.r_tg',
  'u-urine-pregnancy-test': 'hometests.r_preg',
};
/** The panel each saved result goes under, so the catalog matches the right specimen. */
const PANEL_OF: Record<string, string> = { glucose: 'Diabetes Panel' };
/** Which lab-tests.tsx test to compare prices with. */
const LAB_OF: Partial<Record<HomeTest['id'], string>> = { a1c: 'a1c', cholesterol: 'lipid', uti: 'urine', pregnancy: 'pregnancy', hiv: 'sti' };

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function SectionLabel({ text }: { text: string }) {
  const c = useTheme();
  return (
    <Text accessibilityRole="header" style={[Type.footnote, { color: c.textSecondary, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 }]}>
      {text}
    </Text>
  );
}

function Block({ title, body }: { title: string; body: string }) {
  const c = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {title}
      </Text>
      <Text style={[Type.body, { color: c.text }]}>{body}</Text>
    </View>
  );
}

/** Save a home result into lab results (only for tests the catalog knows). */
function SaveResult({ test }: { test: HomeTest }) {
  const c = useTheme();
  const t = useT();
  const ids = test.catalog ?? [];
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const qualitative = ids.length === 1 && testById(ids[0])?.resultType === 'qualitative';

  const save = async () => {
    setMsg(null);
    const rows = [];
    for (const id of ids) {
      const cat = testById(id);
      const raw = (vals[id] ?? '').trim();
      if (!cat || !raw) continue;
      if (cat.resultType === 'numeric') {
        const n = parseFloat(raw.replace(',', '.').replace(/[^\d.]/g, ''));
        const rk = RANGE_OF[id];
        if (!Number.isFinite(n) || (rk && looksWrong(rk, n))) return setMsg({ ok: false, text: t('hometests.checkNumber') });
        rows.push({ id: `home-${id}`, panel: PANEL_OF[id] ?? cat.panels[0] ?? '', name: cat.name, value: String(n), unit: cat.unit, range: '', flag: '' });
      } else rows.push({ id: `home-${id}`, panel: cat.panels[0] ?? '', name: cat.name, value: raw, unit: '', range: '', flag: '' });
    }
    if (!rows.length) return;
    setBusy(true);
    try {
      await saveLabReport(activeId(), { collected: today(), lab: t('hometests.homeLab'), doctor: '' }, rows, [], { homeTest: true });
      success();
      setMsg({ ok: true, text: t('hometests.saved') });
      setVals({});
    } catch {
      setMsg({ ok: false, text: t('hometests.saveFail') });
    } finally {
      setBusy(false);
    }
  };

  const ready = ids.some((id) => (vals[id] ?? '').trim());
  return (
    <GlassCard gap={10} testID="hometests-save">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t('hometests.saveH')}
      </Text>
      <Muted>{t('hometests.saveIntro')}</Muted>
      {qualitative ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{t(k(LABEL_OF[ids[0]]))}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(['Positive', 'Negative'] as const).map((v) => (
              <Chip key={v} label={t(v === 'Positive' ? 'hometests.positive' : 'hometests.negative')} selected={vals[ids[0]] === v} onPress={() => setVals({ [ids[0]]: v })} />
            ))}
          </View>
        </View>
      ) : (
        ids.map((id) => (
          <View key={id} style={{ gap: 6 }}>
            <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{t(k(LABEL_OF[id]))}</Text>
            <Field
              testID={`hometests-value-${id}`}
              value={vals[id] ?? ''}
              onChangeText={(s) => {
                setVals((v) => ({ ...v, [id]: s }));
                setMsg(null);
              }}
              keyboardType="decimal-pad"
              accessibilityLabel={t(k(LABEL_OF[id]))}
              returnKeyType="done"
            />
          </View>
        ))
      )}
      <Muted>{t('hometests.savePrivate')}</Muted>
      <GlassButton title={busy ? t('hometests.saving') : t('hometests.saveBtn')} onPress={save} disabled={!ready || busy} icon="testtube.2" testID="hometests-save-btn" />
      {msg ? (
        <Text accessibilityLiveRegion="polite" style={[Type.body, { color: msg.ok ? c.text : c.danger, fontWeight: '600' }]}>
          {msg.text}
        </Text>
      ) : null}
      {msg?.ok ? <GlassButton title={t('hometests.seeResults')} variant="glass" onPress={() => router.push('/tools/lab-results')} /> : null}
    </GlassCard>
  );
}

export default function HomeTests() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const labs = usePromise('labs');
  const params = useLocalSearchParams<{ test?: string }>();
  const [id, setId] = useState<HomeTest['id']>(getHomeTest(params.test)?.id ?? HOME_TESTS[0].id);
  const test = getHomeTest(id) ?? HOME_TESTS[0];
  const range = homePriceRange(test);
  const lab = LAB_OF[test.id];

  return (
    <Screen noTopInset>
      <Stack.Screen options={{ title: t('hometests.title') }} />
      <Text style={[Type.body, { color: c.text }]}>{t('hometests.intro')}</Text>

      <View style={{ gap: 8 }}>
        <SectionLabel text={t('hometests.pick')} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} testID="hometests-chips">
          {HOME_TESTS.map((x) => (
            <Chip key={x.id} label={nameOf(t, x)} selected={x.id === id} onPress={() => setId(x.id)} />
          ))}
        </View>
      </View>

      <GlassCard tint="accent" gap={12} testID={`hometests-card-${test.id}`}>
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          {nameOf(t, test)}
        </Text>
        {test.sensitive ? <Muted>🔒 {t('hometests.privateNote')}</Muted> : null}

        {/* Free first, where it exists. */}
        {test.free?.includes('takemehome') ? (
          <View style={{ gap: 8 }}>
            <Text style={[Type.headline, { color: labs.accent }]}>{t('hometests.freeH')}</Text>
            <Text style={[Type.body, { color: c.text }]}>{t('hometests.free_takemehome')}</Text>
            <GlassButton title={t('hometests.freeBtn_takemehome')} icon="gift.fill" onPress={() => openLink(FREE_LINKS.takemehome)} testID="hometests-free-takemehome" />
          </View>
        ) : null}

        <Text style={[Type.headline, { color: c.text }]}>
          {range ? (range[0] === range[1] ? t('hometests.priceOne', { price: fmt(range[0], '$') }) : t('hometests.priceRange', { range: `${fmt(range[0], '$')}–${fmt(range[1], '$')}` })) : t('hometests.priceNone')}
        </Text>
        {test.prices.length > 1 ? (
          <CostBars
            unit="$"
            best="low"
            testID="hometests-price-chart"
            bars={test.prices.map((p) => ({
              label: STORE_NAMES[p.store],
              value: p.low,
              note: [p.high && p.high !== p.low ? `${fmt(p.low, '$')}–${fmt(p.high, '$')}` : '', p.count ? `${p.item} · ${p.count}` : p.item].filter(Boolean).join(' · '),
            }))}
          />
        ) : (
          test.prices.map((p) => {
          const price = p.high && p.high !== p.low ? `${fmt(p.low, '$')}–${fmt(p.high, '$')}` : fmt(p.low, '$');
          return (
            <Muted key={p.store}>
              {p.count ? t('hometests.priceLineCount', { store: STORE_NAMES[p.store], price, count: p.count }) : t('hometests.priceLine', { store: STORE_NAMES[p.store], price })}
            </Muted>
          );
          })
        )}
        {range ? <Muted>{t('hometests.priceNote', { date: dateText(test.checked, lang) })}</Muted> : null}
        <Muted>{t('hometests.brands', { brands: test.brands.join(', ') })}</Muted>

        <Block title={t('hometests.tellsH')} body={t(k(`hometests.tells_${test.id}`))} />
        <Block title={t('hometests.cantH')} body={t(k(`hometests.cant_${test.id}`))} />
        <Block title={t('hometests.thenH')} body={t(k(`hometests.then_${test.id}`))} />
        {test.emergency ? <GlassButton title={t('safety.call911')} variant="danger" icon="phone.fill" onPress={() => openLink('tel:911')} /> : null}
      </GlassCard>

      <View style={{ gap: 8 }}>
        <SectionLabel text={t('hometests.storesH')} />
        <GlassCard gap={10}>
          {STORES.map((s) => (
            <GlassButton key={s} title={t('hometests.storeBtn', { store: STORE_NAMES[s] })} variant="glass" icon="cart" onPress={() => openLink(storeSearch(s, test.product))} testID={`hometests-store-${s}`} />
          ))}
          <Muted>{t('hometests.storePrivacy')}</Muted>
          <Muted>{t('hometests.fdaNote')}</Muted>
        </GlassCard>
      </View>

      {test.free?.some((f) => f !== 'takemehome') ? (
        <GlassCard gap={10}>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('hometests.freeH')}
          </Text>
          {test.free
            .filter((f) => f !== 'takemehome')
            .map((f) => (
              <View key={f} style={{ gap: 8 }}>
                <Muted>{t(k(`hometests.free_${f}`))}</Muted>
                <GlassButton title={t(k(`hometests.freeBtn_${f}`))} variant="glass" icon="mappin.and.ellipse" onPress={() => openLink(FREE_LINKS[f])} />
              </View>
            ))}
        </GlassCard>
      ) : null}

      {test.catalog?.length ? <SaveResult key={test.id} test={test} /> : null}

      {lab ? (
        <View style={{ gap: 8 }}>
          <Muted>{t('hometests.labCheaper')}</Muted>
          <GlassButton title={t('hometests.labBtn')} variant="glass" icon="testtube.2" onPress={() => router.push({ pathname: '/tools/lab-tests', params: { test: lab } })} />
        </View>
      ) : null}
    </Screen>
  );
}
