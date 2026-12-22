import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AIAnswer } from '@/components/ai-ui';
import { PriceCompare, type PriceItem } from '@/components/charts';
import { NextSteps } from '@/components/feature-ui';
import { CouponLinks, MakerPriceCard, RxPassNote, StoreListBadge, storePriceFor, useRetail } from '@/components/medicine-prices';
import { openLink } from '@/components/rich-text';
import { ShareButton } from '@/components/share-button';
import { Bullets, Field, Label, Links, langLine } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { BottomTabInset } from '@/constants/theme';
import { VaMedNote } from '@/components/va-note';
import { WebPrice } from '@/components/web-price';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { aiReady, runAI, useAI } from '@/lib/ai';
import { myMeds } from '@/lib/doses';
import { success } from '@/lib/haptics';
import { useFloatSpace } from '@/lib/float-buttons';
import { useLang } from '@/lib/i18n';
import { money, priceCard, setPriceStore, type PriceCard } from '@/lib/prices';
import { costPlusTotal, STORE_LIST } from '@/lib/retail-prices';
import { usePromise } from '@/lib/promises';
import { genericStatus, isNTI, normalize, splitMeds, type Generic, type Med, type Normalized, type Product } from '@/lib/rx';
import AsyncStorage from '@/lib/store';
import { addWin } from '@/lib/wins';
import { RememberPrices, type FoundPrice } from '@/lib/graph/write-back';

// NADAC prices are cached on the phone, with their date, for a week.
setPriceStore(AsyncStorage);

const cap = (s: string) => s.replace(/\b\w/g, (m) => m.toUpperCase());
const dollars = (s: string) => {
  const n = Number(s.replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Scrolls a view up so it sits clear of the tab bar and the floating buttons (the price bars after a pick). */
type ViewRef = React.ComponentRef<typeof View>;
const ShowCtx = createContext<(v: ViewRef | null) => void>(() => {});

/** One medicine: what it is, whether a generic exists (three states), and the Price Drop card. */
function MedResult({ raw }: { raw: string }) {
  const c = useTheme();
  const t = useT();
  const accent = usePromise('medicine').accent;
  const show = useContext(ShowCtx);
  const [pick, setPick] = useState<Product | undefined>();
  const [qty, setQty] = useState(30);
  // After they tap a strength or a count, the price bars move into view once they have laid out.
  const chart = useRef<ViewRef>(null);
  const wantShow = useRef(false);
  const choose = (f: () => void) => {
    wantShow.current = true;
    f();
    setTimeout(() => {
      if (!wantShow.current || !chart.current) return;
      wantShow.current = false;
      show(chart.current);
    }, 450);
  };
  const [payNow, setPayNow] = useState('');
  const [got, setGot] = useState('');
  const [win, setWin] = useState('');
  const [winErr, setWinErr] = useState('');
  const [attempt, setAttempt] = useState(0);

  // Results are tagged with the request they answer, so a new request simply shows "checking" until it lands.
  const lookKey = `${raw}#${attempt}`;
  const [look, setLook] = useState<{ key: string; norm: Normalized; gen?: Generic } | null>(null);
  useEffect(() => {
    let live = true;
    normalize(raw).then(async (n) => {
      if (!live) return;
      setLook({ key: lookKey, norm: n });
      if (!n.ok) return;
      setPick(n.med.chosen);
      const g = await genericStatus(n.med.allProducts);
      if (live) setLook({ key: lookKey, norm: n, gen: g });
    });
    return () => {
      live = false;
    };
  }, [raw, lookKey]);
  const norm = look?.key === lookKey ? look.norm : null;
  const gen = look?.key === lookKey ? (look.gen ?? null) : null;

  // The fair cash range they saw on their plan (first strength, 30 pills), shown before a strength is picked and
  // kept in view after, so picking a strength never hides the price they just read.
  const first = norm?.ok ? (norm.med.chosen ?? norm.med.products[0]) : undefined;
  const [preview, setPreview] = useState<{ id: string; low: number; high: number; qty: number } | null>(null);
  useEffect(() => {
    if (!first || !/tablet|capsule/i.test(first.form)) return;
    let live = true;
    priceCard(first, 30)
      .then((p) => {
        if (live && p.genericFair && !p.perVolume && !p.perPack) setPreview({ id: first.rxcui, ...p.genericFair, qty: p.qty });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [first]);

  const priceKey = pick ? `${pick.rxcui}#${qty}#${attempt}` : '';
  const [price, setPrice] = useState<{ key: string; card?: PriceCard; err?: boolean } | null>(null);
  useEffect(() => {
    if (!pick) return;
    let live = true;
    priceCard(pick, qty)
      .then((p) => live && setPrice({ key: priceKey, card: p }))
      .catch(() => live && setPrice({ key: priceKey, err: true }));
    return () => {
      live = false;
    };
  }, [pick, qty, priceKey]);
  const card = price?.key === priceKey ? (price.card ?? null) : null;
  const priceErr = price?.key === priceKey && !!price.err;
  // Their strength's own range once it has loaded; until then (and for a strength with none) the one they saw.
  const fair =
    card?.genericFair && !card.perVolume && !card.perPack && /tablet|capsule/i.test(card.product.form)
      ? { ...card.genericFair, qty: card.qty }
      : first && preview?.id === first.rxcui
        ? preview
        : null;
  // Real prices: Cost Plus (their official price list, live) and the bundled store list.
  const retail = useRetail(norm?.ok ? norm.med.ingredient : undefined, pick);

  if (!norm) return <Card><Text style={{ color: c.text, fontWeight: '800', fontSize: 16.5 }}>{raw}</Text><Muted>{t('medicine.checking')}</Muted></Card>;

  const title = <Text style={{ color: c.text, fontWeight: '800', fontSize: 16.5 }} accessibilityRole="header">{raw}</Text>;
  const outside = (med?: Med) => (
    <View style={{ gap: 10 }} testID="compare-prices">
      <CouponLinks ingredient={med?.ingredient ?? raw} product={med ? pick : undefined} qty={card?.qty ?? qty} costPlus={med ? retail.costPlus : null} />
      <RxPassNote />
      <Button title={t('medicine.assist')} variant="ghost" onPress={() => openLink('https://medicineassistancetool.org')} />
      <Muted style={{ fontSize: 12.5 }}>{t('medicine.outside')}</Muted>
    </View>
  );

  if (!norm.ok)
    return (
      <Card>
        {title}
        {norm.reason === 'offline' ? (
          <>
            <Muted>{t('medicine.offline')}</Muted>
            <Button title={t('medicine.tryAgain')} variant="ghost" onPress={() => setAttempt((a) => a + 1)} />
          </>
        ) : (
          <>
            <Muted>{t('medicine.notFound')}</Muted>
            {norm.suggestions.length ? <Muted>{t('medicine.didYouMean')} {norm.suggestions.join(', ')}</Muted> : null}
          </>
        )}
        {outside()}
      </Card>
    );

  const med = norm.med;
  const ing = cap(med.ingredient);
  const genericLine =
    gen == null
      ? t('medicine.checking')
      : gen.biologic
        ? t('medicine.genericBiologic', { g: ing })
        : gen.status === 'yes'
          ? med.typedBrand
            ? t('medicine.genericYes', { g: ing })
            : t('medicine.genericIsName', { g: ing })
          : gen.status === 'no'
            ? t('medicine.genericNo', { x: raw })
            : t('medicine.genericUnknown');

  const pill = !!pick && /tablet|capsule/i.test(pick.form);
  const item = pick && /pen|inject/i.test(pick.form) ? t('medicine.itemPen') : pick && /inhaler/i.test(pick.form) ? t('medicine.itemInhaler') : t('medicine.item');
  const what = card?.perPack ? `1 ${item}` : t('medicine.pills', { n: card?.qty ?? qty });
  const before = dollars(payNow);
  const items: PriceItem[] = [];
  // Once they tell us what they pay, compare that with the fair price (the brand bar would overstate the saving).
  if (card?.brandFair && pick?.brand && !before) items.push({ label: t('medicine.brandFair', { brand: pick.brand.brand }), low: card.brandFair.low, high: card.brandFair.high, estimate: true });
  if (card?.genericFair) items.push({ label: t('medicine.genericFair'), low: card.genericFair.low, high: card.genericFair.high, estimate: true });
  // When real prices exist (Cost Plus, the store list), the chart shows only those, so "lowest" and
  // "save about" never compare a guess with a real price. The NADAC fair range stays in the text below.
  const n = card?.qty ?? qty;
  const cpTotal = retail.costPlus && pill ? costPlusTotal(retail.costPlus, n) : null;
  const storePrice = storePriceFor(retail.store, n, pill);
  const real: PriceItem[] = [];
  if (cpTotal != null) real.push({ label: t('medicine.costPlusLabel'), low: cpTotal });
  if (storePrice != null) real.push({ label: t('medicine.storeLabel', { store: STORE_LIST.store }), low: storePrice });
  if (real.length) items.splice(0, items.length, ...real);
  if (before && items.length) items.unshift({ label: t('medicine.youPayNow'), low: before });

  // Remember real prices on their own medicine (a dated price point the super brain answers from).
  const qtyText = card?.perPack ? `1 ${item}` : t('medicine.pills', { n });
  const found: FoundPrice[] = [];
  if (pick && cpTotal != null) found.push({ seller: 'Mark Cuban Cost Plus Drugs', kind: 'mail_order', dollars: cpTotal, quantity: qtyText, url: retail.costPlus?.url, source: 'cost_plus' });
  if (pick && storePrice != null) found.push({ seller: STORE_LIST.store, kind: 'cash', dollars: storePrice, quantity: qtyText, source: 'store_list' });
  if (pick && before) found.push({ seller: 'What they pay now', kind: 'other', dollars: before, quantity: qtyText, source: 'person' });

  const saveWin = async () => {
    const paid = dollars(got);
    if (!paid) return setWinErr(t('medicine.winTypePrice'));
    setWinErr('');
    const saved = before > paid ? before - paid : 0;
    const name = pick ? `${ing} ${pick.short}` : ing;
    await addWin(t('medicine.winText', { name, price: money(paid) }), { saved, emoji: '💊', quiet: true });
    success();
    const line = saved ? t('medicine.winSaved', { amount: money(saved) }) : t('medicine.winNoSaving');
    setWin(line);
    AccessibilityInfo.announceForAccessibility(line);
  };

  return (
    <Card>
      {title}
      <RememberPrices ingredient={ing} found={found} />
      {med.typedBrand || !med.typedGeneric ? <Muted>{t('medicine.isGenericOf', { g: ing })}</Muted> : null}
      <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{genericLine}</Text>
      {gen?.status === 'yes' && med.typedBrand ? <Muted>{t('medicine.genericWhat')}</Muted> : null}
      {gen?.status === 'yes' && isNTI(med.ingredient) ? <Muted>{t('medicine.nti')}</Muted> : null}
      {/* Asked for a brand like Ozempic: that brand's own cash price comes first. */}
      <MakerPriceCard name={raw} />
      {fair ? (
        <Text testID="fair-top" style={{ color: c.text, fontSize: 16, lineHeight: 22, fontWeight: '700' }}>
          {t('medicine.fairTop', { low: money(fair.low), high: money(fair.high), qty: fair.qty })}
        </Text>
      ) : null}

      {med.products.length > 1 ? (
        <View style={{ gap: 6 }}>
          <Label>{t('medicine.pickStrength')}</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {med.products.slice(0, 10).map((p) => (
              <Chip key={p.rxcui} label={p.short} selected={pick?.rxcui === p.rxcui} onPress={() => choose(() => setPick(p))} />
            ))}
          </View>
        </View>
      ) : null}

      {pick && pill ? (
        <View style={{ gap: 6 }}>
          <Label>{t('medicine.howMany')}</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {[30, 60, 90].map((n) => (
              <Chip key={n} label={t('medicine.pills', { n })} selected={qty === n} onPress={() => choose(() => setQty(n))} />
            ))}
          </View>
        </View>
      ) : null}

      {pick && !card && !priceErr ? <Muted>{t('medicine.loadingPrice')}</Muted> : null}
      {priceErr ? (
        <>
          <Muted>{t('medicine.priceOffline')}</Muted>
          <Button title={t('medicine.tryAgain')} variant="ghost" onPress={() => setAttempt((a) => a + 1)} />
        </>
      ) : null}

      {pick && items.length ? (
        <View
          ref={chart}
          collapsable={false}
          onLayout={() => {
            if (!wantShow.current) return;
            wantShow.current = false;
            setTimeout(() => show(chart.current), 50);
          }}>
          <PriceCompare
            title={!pill ? t('medicine.priceTitleOne', { name: `${ing} ${pick.short}`, item }) : t('medicine.priceTitle', { name: `${ing} ${pick.short}`, qty: n })}
            items={items}
            accent={accent}
            testID="price-compare"
          />
        </View>
      ) : null}
      {pick && items.length ? (
        <ShareButton
          kind="prices"
          title={!pill ? t('medicine.priceTitleOne', { name: `${ing} ${pick.short}`, item }) : t('medicine.priceTitle', { name: `${ing} ${pick.short}`, qty: n })}
          items={items}
          testID="share-prices"
        />
      ) : null}
      {retail.costPlus && cpTotal != null ? (
        <Muted style={{ fontSize: 13 }}>
          {t('medicine.costPlusLine', { total: money(cpTotal), what, drug: money(retail.costPlus.perUnit! * n), fee: money(retail.costPlus.fee), ship: money(retail.costPlus.shipping) })}
          {retail.costPlus.inStock ? '' : ` ${t('medicine.costPlusOut')}`}
        </Muted>
      ) : retail.costPlus ? (
        <Muted style={{ fontSize: 13 }}>{t('medicine.costPlusNoPrice')}</Muted>
      ) : null}
      {pick ? <StoreListBadge m={retail.store} /> : null}

      {/* The places to compare come right after our prices, not at the bottom. */}
      {outside(med)}

      {card ? (
        <View style={{ gap: 10 }} testID="price-drop">
          {card.genericFair && card.genericCost != null ? (
            <Text style={{ color: c.text, fontSize: 15, lineHeight: 21, fontWeight: '600' }}>
              {t('medicine.payLine', { cost: money(card.genericCost), low: money(card.genericFair.low), high: money(card.genericFair.high) })}
            </Text>
          ) : card.perVolume && card.generic ? (
            <Muted>{t('medicine.perVolume', { cost: money(card.generic.perUnit), unit: card.generic.unit === 'ML' ? 'mL' : card.generic.unit === 'GM' ? 'gram' : card.generic.unit })}</Muted>
          ) : !card.generic ? (
            <Muted>{t('medicine.noPrice')}</Muted>
          ) : null}
          {/* No price in our lists: a web range with their own Firecrawl key (only the medicine name is searched). */}
          {!card.generic && cpTotal == null && storePrice == null ? <WebPrice medicine={ing} /> : null}
          {card.genericFair ? <Muted style={{ fontSize: 13 }}>{t('medicine.rule')}</Muted> : null}
          {card.asOf && (card.generic || card.brand) ? <Muted style={{ fontSize: 13 }}>{t('medicine.source', { date: card.asOf })}</Muted> : null}

          {card.genericFair ? (
            <View style={{ gap: 6 }}>
              <Label>{t('medicine.payNowLabel', { what })}</Label>
              <Field value={payNow} onChangeText={setPayNow} keyboardType="decimal-pad" placeholder="$" accessibilityLabel={t('medicine.payNowLabel', { what })} style={{ maxWidth: 160 }} testID="pay-now" />
            </View>
          ) : null}
        </View>
      ) : null}

      {pick ? (
        <View style={{ gap: 6 }}>
          <Label>{t('medicine.gotItLabel')}</Label>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Field value={got} onChangeText={setGot} keyboardType="decimal-pad" placeholder="$" accessibilityLabel={t('medicine.gotItLabel')} style={{ minWidth: 110 }} testID="got-it-price" />
            <Button title={t('medicine.saveWin')} onPress={saveWin} testID="got-it-save" />
          </View>
          {winErr ? <Muted style={{ color: c.danger }}>{winErr}</Muted> : null}
          {win ? (
            <Text accessibilityLiveRegion="polite" style={{ color: accent, fontSize: 17, fontWeight: '800', lineHeight: 23 }}>
              {win}
            </Text>
          ) : null}
        </View>
      ) : null}

      {pick ? (
        <Text testID="cheaper-receipt" accessibilityRole="link" onPress={() => router.push('/tools/receipt' as never)} style={{ color: c.link, fontSize: 15, fontWeight: '600', paddingVertical: 8 }}>
          {t('receipt.fromCheaper')} ›
        </Text>
      ) : null}

    </Card>
  );
}

/** Pay less for medicines: understand each one, see a fair price, and record the saving. */
export default function Cheaper() {
  const t = useT();
  const ai = useAI();
  const { lang } = useLang();
  const params = useLocalSearchParams<{ q?: string }>();
  const [text, setText] = useState('');
  const textRef = useRef('');
  useEffect(() => {
    textRef.current = text;
  }, [text]);
  const [prefilled, setPrefilled] = useState(false);
  const [names, setNames] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [tips, setTips] = useState('');

  // Keep the price bars clear of the tab bar and the floating chat button (they sit at the bottom right).
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const y = useRef(0);
  const headerH = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const fab = useFloatSpace();
  const { height } = useWindowDimensions();
  const show = useCallback(
    (v: ViewRef | null) => {
      v?.measureInWindow((_x, top, _w, h) => {
        const floor = height - (insets.bottom + BottomTabInset + fab + 16);
        const ceiling = headerH + 8;
        if (!h || top + h <= floor) return;
        // Bring its bottom above the buttons, but never push its top under the header.
        const by = Math.min(top + h - floor, top - ceiling);
        if (by > 0) scroll.current?.scrollTo({ y: y.current + by, animated: true });
      });
    },
    [height, insets.bottom, fab, headerH],
  );

  useFocusEffect(
    useCallback(() => {
      if (params.q) {
        // Opened with a name (Medicine hub search box): search right away.
        const q = String(params.q);
        setText(q);
        setNames(splitMeds(q).slice(0, 10));
        return;
      }
      // The shared medicines list (health form + health memory), not the short form field alone.
      myMeds().then((m) => {
        if (!m.length || textRef.current) return;
        setText(m.join(', '));
        setPrefilled(true);
      });
    }, [params.q]),
  );

  const go = () => {
    Keyboard.dismiss(); // close the keyboard so the prices show
    const list = splitMeds(text).slice(0, 10);
    setTips('');
    if (!list.length) return setErr(t('medicine.typeOne'));
    setErr('');
    setNames(list);
  };

  const askAI = async () => {
    setTips('…');
    const out = await runAI(
      [
        {
          type: 'text',
          text: `For each of these US medicines, in short plain words, one short paragraph each: (1) whether a cheaper generic usually exists that the patient could ASK their doctor or pharmacist about, and (2) where to look for help paying: only NeedyMeds (needymeds.org) or the Medicine Assistance Tool (medicineassistancetool.org); never invent a program name. Never tell them to switch on their own. Never suggest a switch for blood thinners, seizure, heart rhythm, transplant or psychiatric medicines; for those say only "ask your doctor". Medicines: ${names.join(', ')}.\n${langLine(lang)}`,
        },
      ],
      setTips,
    ).catch((e) => e.message);
    setTips(out);
  };

  return (
    <ShowCtx.Provider value={show}>
    <Screen
      noTopInset
      scrollRef={scroll}
      onScroll={(e) => {
        y.current = e.nativeEvent.contentOffset.y;
      }}>
      <Muted>{t('medicine.intro')}</Muted>
      <VaMedNote />
      <Card>
        <Label>{t('medicine.yourMeds')}</Label>
        <Field value={text} onChangeText={(v) => (setText(v), setPrefilled(false))} multiline placeholder={t('medicine.placeholder')} autoCapitalize="none" autoCorrect={false} accessibilityLabel={t('medicine.yourMeds')} />
        {prefilled ? <Muted style={{ fontSize: 13 }}>{t('medicine.fromList')}</Muted> : null}
        <Button title={t('medicine.find')} onPress={go} testID="cheap-go" />
        {err ? <Muted>{err}</Muted> : null}
      </Card>
      {names.map((n) => (
        <MedResult key={n} raw={n} />
      ))}
      {names.length && aiReady(ai) ? <Button title={t('medicine.askDoctor')} variant="ghost" onPress={askAI} /> : null}
      {tips ? (
        <>
          <Muted style={{ fontSize: 13 }}>{t('medicine.aiLabel')}</Muted>
          <AIAnswer text={tips === '…' ? '' : tips} busy={ai.busy} />
        </>
      ) : null}
      <Card>
        <Bullets
          title={t('medicine.waysTitle')}
          items={[t('medicine.way1'), t('medicine.way2'), t('medicine.way3'), t('medicine.way4'), t('medicine.way5'), t('medicine.way6'), t('medicine.way7')]}
        />
      </Card>
      <Links
        links={[
          ['NeedyMeds', 'https://www.needymeds.org'],
          ['Medicine Assistance Tool (PhRMA)', 'https://medicineassistancetool.org'],
          ['NADAC (data.medicaid.gov)', 'https://data.medicaid.gov/dataset/fbb83258-11c7-47f5-8b18-5f8e79f7e704'],
          ['RxNorm (NLM)', 'https://lhncbc.nlm.nih.gov/RxNav/'],
        ]}
      />
      <NextSteps id="cheaper" />
    </Screen>
    </ShowCtx.Provider>
  );
}
