import * as ImagePicker from 'expo-image-picker';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { CostBars, fmt } from '@/components/charts';
import { GlassButton, GlassCard } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { SavedToRecord } from '@/components/saved-to-record';
import { Field } from '@/components/tool-ui';
import { Chip, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { FREE_LINKS, HOME_TESTS, STORE_NAMES, STORES, getHomeTest, homePriceRange, storeSearch, type HomeTest, type ResultWord } from '@/data/home-tests';
import { testById } from '@/data/lab-catalog';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey, type TFn } from '@/i18n';
import { success } from '@/lib/haptics';
import { useLang, type Lang } from '@/lib/i18n';
import { PRODUCT_SUBSTANCES, ROW_LABEL, WATER_ITEMS, WATER_LEVELS, afterSave, deviceRow, rowsOf, testFromBoxText, wordsFor, type FactInput, type TempUnit, type ProductSubstance, type WaterItem, type WaterLevel } from '@/lib/home-test-results';
import { saveHomeBody, saveHomeFact, saveHomeReading } from '@/lib/home-test-save';
import { ocrAvailable, ocrImages } from '@/lib/ocr';
import { activeId } from '@/lib/people';
import { usePromise } from '@/lib/promises';

/**
 * Home tests from the drugstore (Labs promise). Pick an over-the-counter test → store price range,
 * what it tells you and what it can't, "Then what?" (when to see a doctor or call 911), store search
 * buttons (product name only) and a free option first where one exists. Every test's result saves into the
 * health graph (lib/home-test-save.ts): body results as lab results marked as a home test, one row per thing
 * measured (Invalid stays Invalid); tap water, radon, product checks, ancestry and paternity as fact records.
 * A photo of the box can pick the test (read on this phone); the person always taps the result.
 * Sensitive tests (HIV, STIs, pregnancy, ovulation, fertility, drug screens, paternity, product checks):
 * no reminders, no Home card, no cloud AI.
 */

const locale = (lang: Lang) => (lang === 'es' ? 'es-US' : lang === 'ht' ? 'fr-HT' : 'en-US');
const dateText = (iso: string, lang: Lang) => new Date(`${iso}T12:00:00`).toLocaleDateString(locale(lang), { month: 'short', day: 'numeric', year: 'numeric' });
const k = (key: string) => key as MessageKey;
const nameOf = (t: TFn, x: HomeTest) => t(k(`hometests.n_${x.id}`));
/** The box's word, in their language. */
const wordText = (t: TFn, w: ResultWord) => t(k(`hometests.${w.toLowerCase()}`));
const rowLabel = (t: TFn, id: string) => t(k(`hometests.r_${ROW_LABEL[id] ?? 'd_other'}`));

/** When the newest price was read (its own date, not the test's), and where: shelf photo, store page or listing. */
const priceSeen = (x: HomeTest) => x.prices.map((p) => p.on ?? x.checked).sort().at(-1) ?? x.checked;
function priceSource(t: TFn, x: HomeTest) {
  const all = x.prices.map((p) => p.source ?? x.source).join(' ');
  const kinds = [/shelf/i.test(all) ? t('hometests.src_shelf') : '', /store page/i.test(all) ? t('hometests.src_page') : '', /feed|listing/i.test(all) ? t('hometests.src_feed') : ''];
  return kinds.filter(Boolean).join(', ') || t('hometests.src_page');
}

/** Which lab-tests.tsx test to compare prices with. */
const LAB_OF: Partial<Record<HomeTest['id'], string>> = { a1c: 'a1c', cholesterol: 'lipid', uti: 'urine', pregnancy: 'pregnancy', hiv: 'sti', syphilis: 'sti', stipanel: 'sti' };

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

/** One row of choices: tap to pick, tap again to clear. */
function ChoiceRow<T extends string>({ label, options, value, onPick, text }: { label: string; options: readonly T[]; value: T | undefined; onPick: (v: T | undefined) => void; text: (v: T) => string }) {
  const c = useTheme();
  return (
    <View style={{ gap: 6 }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{label}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {options.map((v) => (
          <Chip key={v} label={text(v)} selected={value === v} onPress={() => onPick(value === v ? undefined : v)} />
        ))}
      </View>
    </View>
  );
}

type Msg = { ok: boolean; text: string } | null;

function SaveCard({ title, intro, children, busy, ready, onSave, msg, after, button }: { title: string; intro: string; children: ReactNode; busy: boolean; ready: boolean; onSave: () => void; msg: Msg; after?: ReactNode; button: string }) {
  const c = useTheme();
  const t = useT();
  return (
    <GlassCard gap={10} testID="hometests-save">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {title}
      </Text>
      <Muted>{intro}</Muted>
      {children}
      <Muted>{t('hometests.savePrivate')}</Muted>
      <GlassButton title={busy ? t('hometests.saving') : button} onPress={onSave} disabled={!ready || busy} icon="testtube.2" testID="hometests-save-btn" />
      {msg ? (
        <Text accessibilityLiveRegion="polite" testID="hometests-save-msg" style={[Type.body, { color: msg.ok ? c.text : c.danger, fontWeight: '600' }]}>
          {msg.text}
        </Text>
      ) : null}
      {msg?.ok ? after : null}
    </GlassCard>
  );
}

type After = { then: boolean; call: boolean } | null;
/** Right after a save: the test's "Then what?" again, and the 911 button when the saved result calls for it. */
function AfterSave({ test, after }: { test: HomeTest; after: After }) {
  const t = useT();
  if (!after || (!after.then && !after.call)) return null;
  return (
    <View style={{ gap: 8 }} testID="hometests-after">
      {after.then ? <Block title={t('hometests.afterH')} body={t(k(`hometests.then_${test.id}`))} /> : null}
      {after.call ? <GlassButton title={t('safety.call911')} variant="danger" icon="phone.fill" onPress={() => openLink('tel:911')} testID="hometests-after-911" /> : null}
    </View>
  );
}

/** A body result → lab results, one row per thing measured (home-test-save.ts). */
function SaveBody({ test }: { test: HomeTest }) {
  const c = useTheme();
  const t = useT();
  const [alt, setAlt] = useState<string | null>(null);
  const ids = rowsOf(test, alt);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [after, setAfter] = useState<After>(null);
  const words = wordsFor(test);
  const anyNumber = ids.some((id) => testById(id)?.resultType === 'numeric');
  const put = (id: string, v: string | undefined) => {
    setMsg(null);
    setVals((x) => {
      const n = { ...x };
      if (v) n[id] = v;
      else delete n[id];
      return n;
    });
  };
  const save = async () => {
    setMsg(null);
    setBusy(true);
    const r = await saveHomeBody(activeId(), test, vals, t('hometests.homeLab'), alt);
    setBusy(false);
    if (r.ok) {
      success();
      setAfter(afterSave(test, { picks: vals }));
      setVals({});
      return setMsg({ ok: true, text: t('hometests.saved') });
    }
    if (r.why === 'number') return setMsg({ ok: false, text: t('hometests.checkNumber') });
    if (r.why === 'failed') setMsg({ ok: false, text: t('hometests.saveFail') });
  };
  return (
    <SaveCard
      title={t('hometests.saveH')}
      intro={test.id === 'drugs' ? t('hometests.saveIntroDrugs') : anyNumber ? t('hometests.saveIntro') : t('hometests.saveIntroWords')}
      busy={busy}
      ready={ids.some((id) => (vals[id] ?? '').trim())}
      onSave={() => void save()}
      msg={msg}
      button={t('hometests.saveBtn')}
      after={
        <>
          <AfterSave test={test} after={after} />
          <GlassButton title={t('hometests.seeResults')} variant="glass" onPress={() => router.push('/tools/lab-results')} />
        </>
      }>
      {test.alt ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip label={t('hometests.spec_urine')} selected={!alt} onPress={() => (setAlt(null), setVals({}))} />
          <Chip label={t('hometests.spec_saliva')} selected={alt === test.alt.key} onPress={() => (setAlt(test.alt!.key), setVals({}))} />
        </View>
      ) : null}
      {ids.map((id) =>
        testById(id)?.resultType === 'numeric' ? (
          <View key={id} style={{ gap: 6 }}>
            <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{rowLabel(t, id)}</Text>
            <Field
              testID={`hometests-value-${id}`}
              value={vals[id] ?? ''}
              onChangeText={(v) => put(id, v)}
              keyboardType="decimal-pad"
              accessibilityLabel={rowLabel(t, id)}
              placeholder={id === 'br-breath-alcohol' ? '0.04' : undefined}
              returnKeyType="done"
            />
            {id === 'br-breath-alcohol' ? <Muted>{t('hometests.bacHint')}</Muted> : null}
          </View>
        ) : (
          <ChoiceRow key={id} label={rowLabel(t, id)} options={words} value={vals[id] as ResultWord | undefined} onPick={(v) => put(id, v)} text={(w) => wordText(t, w)} />
        ),
      )}
    </SaveCard>
  );
}

/** Water, radon, a product, ancestry, paternity → a fact record (never a body result). */
function SaveFact({ test }: { test: HomeTest }) {
  const t = useT();
  const kind = test.fact!;
  const [items, setItems] = useState<Partial<Record<WaterItem, WaterLevel>>>({});
  const [text, setText] = useState('');
  const [what, setWhat] = useState('');
  const [sub, setSub] = useState<ProductSubstance | undefined>();
  const [word, setWord] = useState<ResultWord | undefined>();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [after, setAfter] = useState<After>(null);
  const input: FactInput | null =
    kind === 'water'
      ? { kind, items }
      : kind === 'radon'
        ? { kind, value: text }
        : kind === 'product'
          ? sub && word
            ? { kind, substance: sub, word, what }
            : null
          : { kind, text };
  const ready = kind === 'water' ? Object.keys(items).length > 0 : kind === 'product' ? !!input : !!text.trim();
  const save = async () => {
    if (!input) return;
    setMsg(null);
    setBusy(true);
    const r = await saveHomeFact(activeId(), test, input);
    setBusy(false);
    if (r.ok) {
      success();
      setAfter(afterSave(test, { fact: input }));
      setItems({});
      setText('');
      setWhat('');
      setWord(undefined);
      return setMsg({ ok: true, text: t('hometests.savedRecord') });
    }
    if (r.why === 'number') return setMsg({ ok: false, text: t('hometests.checkNumber') });
    if (r.why === 'failed') setMsg({ ok: false, text: t('hometests.saveFail') });
  };
  return (
    <SaveCard
      title={t('hometests.saveH')}
      intro={t(k(`hometests.factIntro_${kind}`))}
      busy={busy}
      ready={ready}
      onSave={() => void save()}
      msg={msg}
      button={t('hometests.saveRecordBtn')}
      after={
        <>
          <AfterSave test={test} after={after} />
          <GlassButton title={t('hometests.seeRecord')} variant="glass" onPress={() => router.push('/you/loose' as never)} />
        </>
      }>
      {kind === 'water'
        ? WATER_ITEMS.map((i) => (
            <ChoiceRow
              key={i}
              label={t(k(`hometests.water_${i}`))}
              options={WATER_LEVELS[i]}
              value={items[i]}
              onPick={(v) => (setMsg(null), setItems((x) => ({ ...x, [i]: v })))}
              text={(v) => t(k(`hometests.w_${v}`))}
            />
          ))
        : null}
      {kind === 'product' ? (
        <>
          <ChoiceRow label={t('hometests.factIntro_product')} options={PRODUCT_SUBSTANCES} value={sub} onPick={setSub} text={(v) => t(k(`hometests.sub_${v}`))} />
          <ChoiceRow label={t('hometests.productShowed')} options={['Positive', 'Negative', 'Invalid'] as ResultWord[]} value={word} onPick={setWord} text={(w) => wordText(t, w)} />
          <Field testID="hometests-product-what" value={what} onChangeText={setWhat} placeholder={t('hometests.productWhat')} accessibilityLabel={t('hometests.productWhat')} />
        </>
      ) : null}
      {kind === 'radon' ? (
        <Field testID="hometests-radon" value={text} onChangeText={(v) => (setMsg(null), setText(v))} keyboardType="decimal-pad" accessibilityLabel={t('hometests.radonLabel')} placeholder={t('hometests.radonLabel')} />
      ) : null}
      {kind === 'ancestry' || kind === 'paternity' || kind === 'gender' ? (
        <Field testID="hometests-fact-text" value={text} onChangeText={(v) => (setMsg(null), setText(v))} multiline accessibilityLabel={t('hometests.factText')} placeholder={t('hometests.factText')} />
      ) : null}
    </SaveCard>
  );
}

/**
 * A home device's number → a reading in the record (vitals). Blood pressure opens the meter screen (two numbers,
 * the cuff photo or typed); oxygen, peak flow and temperature are typed here as plain numbers (°F/°C switch).
 */
function SaveDevice({ test }: { test: HomeTest }) {
  const t = useT();
  const kind = test.reading!;
  const [text, setText] = useState('');
  const [unit, setUnit] = useState<TempUnit>('F');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [after, setAfter] = useState<After>(null);
  if (kind === 'bp')
    return (
      <GlassCard gap={10} testID="hometests-save">
        <Muted>{t('hometests.readIntro_bp')}</Muted>
        <GlassButton title={t('hometests.readBtn')} icon="heart.text.square" onPress={() => router.push('/tools/meter' as never)} testID="hometests-reading-bp" />
      </GlassCard>
    );
  const save = async () => {
    setMsg(null);
    setBusy(true);
    const r = await saveHomeReading(activeId(), kind, text, unit);
    setBusy(false);
    if (r.ok) {
      success();
      const row = deviceRow(kind, text, unit);
      setSaved(row?.name ?? null);
      setAfter(afterSave(test, { reading: row }));
      setText('');
      return setMsg({ ok: true, text: t('hometests.readSaved') });
    }
    if (r.why === 'number') return setMsg({ ok: false, text: t('hometests.checkNumber') });
    if (r.why === 'failed') setMsg({ ok: false, text: t('hometests.saveFail') });
  };
  const label = t(k(`hometests.readLabel_${kind}`));
  return (
    <SaveCard
      title={t('hometests.readH')}
      intro={t(k(`hometests.readIntro_${kind}`))}
      busy={busy}
      ready={!!text.trim()}
      onSave={() => void save()}
      msg={msg}
      button={t('hometests.readBtn')}
      after={
        <>
          <AfterSave test={test} after={after} />
          {saved ? <SavedToRecord state="saved" about={[saved]} testID="hometests-reading-saved" /> : null}
        </>
      }>
      {kind === 'temp' ? (
        <View style={{ flexDirection: 'row', gap: 8 }} accessibilityRole="radiogroup">
          {(['F', 'C'] as const).map((u) => (
            <Chip key={u} label={`°${u}`} selected={unit === u} onPress={() => (setMsg(null), setUnit(u))} />
          ))}
        </View>
      ) : null}
      <Field
        testID={`hometests-reading-${kind}`}
        value={text}
        onChangeText={(v) => (setMsg(null), setText(v))}
        keyboardType={kind === 'temp' ? 'decimal-pad' : 'number-pad'}
        accessibilityLabel={kind === 'temp' ? `${label} (°${unit})` : label}
        placeholder={kind === 'temp' ? `${label} (°${unit})` : label}
      />
    </SaveCard>
  );
}

/** A photo of the box picks the test (text read on this phone). The result is always tapped by the person. */
function BoxPhoto({ onFound }: { onFound: (id: HomeTest['id']) => void }) {
  const t = useT();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (!ocrAvailable()) return null;
  const snap = async () => {
    setNote('');
    const p = await ImagePicker.requestCameraPermissionsAsync();
    if (!p.granted) return setNote(t('hometests.photoNoCamera'));
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.5, exif: false });
    if (r.canceled || !r.assets?.[0]) return;
    setBusy(true);
    setNote(t('hometests.photoReading'));
    const text = await ocrImages([r.assets[0].uri]).catch(() => null);
    setBusy(false);
    const id = text ? testFromBoxText(text) : null;
    const hit = getHomeTest(id);
    if (!hit) return setNote(t('hometests.photoNone'));
    onFound(hit.id);
    setNote(t('hometests.photoFound', { name: nameOf(t, hit) }));
  };
  return (
    <View style={{ gap: 6 }}>
      <GlassButton title={t('hometests.photoBtn')} variant="glass" icon="camera" onPress={() => void snap()} disabled={busy} testID="hometests-photo" />
      <Muted>{t('hometests.photoNote')}</Muted>
      {note ? (
        <Text accessibilityLiveRegion="polite" style={[Type.body, { fontWeight: '600' }]}>
          {note}
        </Text>
      ) : null}
    </View>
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
          {HOME_TESTS.filter((x) => !x.reading).map((x) => (
            <Chip key={x.id} label={nameOf(t, x)} selected={x.id === id} onPress={() => setId(x.id)} />
          ))}
        </View>
        <SectionLabel text={t('hometests.devicesH')} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} testID="hometests-device-chips">
          {HOME_TESTS.filter((x) => x.reading).map((x) => (
            <Chip key={x.id} label={nameOf(t, x)} selected={x.id === id} onPress={() => setId(x.id)} />
          ))}
        </View>
        <BoxPhoto onFound={setId} />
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
            <Muted key={`${p.store}-${p.low}`}>
              {p.count ? t('hometests.priceLineCount', { store: STORE_NAMES[p.store], price, count: p.count }) : t('hometests.priceLine', { store: STORE_NAMES[p.store], price })}
            </Muted>
          );
          })
        )}
        {range ? <Muted>{t('hometests.priceNote', { date: dateText(priceSeen(test), lang), source: priceSource(t, test) })}</Muted> : null}
        <Muted>{t(test.reading ? 'hometests.kinds' : 'hometests.brands', { brands: test.brands.join(', ') })}</Muted>

        <Block title={t('hometests.tellsH')} body={t(k(`hometests.tells_${test.id}`))} />
        <Block title={t('hometests.cantH')} body={t(k(`hometests.cant_${test.id}`))} />
        <Block title={t('hometests.thenH')} body={t(k(`hometests.then_${test.id}`))} />
        {test.notMedical ? <Muted>{t('hometests.notMedical')}</Muted> : null}
        {test.mailIn ? <Muted>{t('hometests.mailInNote')}</Muted> : null}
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

      {test.catalog?.length ? <SaveBody key={test.id} test={test} /> : null}
      {test.fact ? <SaveFact key={test.id} test={test} /> : null}
      {test.reading ? <SaveDevice key={test.id} test={test} /> : null}
      {test.id === 'stipanel' ? (
        <View style={{ gap: 8 }}>
          <Muted>{t('hometests.stiReport')}</Muted>
          <GlassButton title={t('hometests.stiReportBtn')} variant="glass" icon="doc.text.viewfinder" onPress={() => router.push('/tools/lab-photo' as never)} />
        </View>
      ) : null}

      {lab ? (
        <View style={{ gap: 8 }}>
          <Muted>{t('hometests.labCheaper')}</Muted>
          <GlassButton title={t('hometests.labBtn')} variant="glass" icon="testtube.2" onPress={() => router.push({ pathname: '/tools/lab-tests', params: { test: lab } })} />
        </View>
      ) : null}
      {test.catalog?.length && !test.sensitive ? (
        <View style={{ gap: 8 }}>
          <Muted>{t('hometests.labcorpNote')}</Muted>
          <GlassButton title={t('hometests.labcorpBtn')} variant="glass" icon="cross.vial" onPress={() => router.push('/tools/labcorp' as never)} testID="hometests-labcorp" />
        </View>
      ) : null}
    </Screen>
  );
}
