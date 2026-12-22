import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { TelehealthOptions } from '@/components/doctor-ui';
import { CostPlusLine, FamilyOptions, ShortageNote } from '@/components/rx-prices';
import { GlassButton, GlassCard } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Field } from '@/components/tool-ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { isNight } from '@/lib/care-costs';
import { localeOf } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { openMaps } from '@/lib/maps';
import { usePeople } from '@/lib/people';
import { loadPharmacy } from '@/lib/pharmacy';
import { money } from '@/lib/prices';
import { makerPriceFor } from '@/lib/price-lookup';
import {
  amazonPharmacyUrl,
  costPlusPrice,
  costcoUrl,
  costPlusSearchUrl,
  goodRxUrl,
  RXPASS,
  singleCareUrl,
  STORE_GENERICS,
  STORE_LIST,
  storeListMatch,
  type CostPlusPrice,
  type StoreMatch,
} from '@/lib/retail-prices';
import type { Product } from '@/lib/rx';
import { loadYou } from '@/lib/you';

/* ------------------------------ Medicine hub: the top card ------------------------------ */

const HOME: Record<string, string> = {
  goodrx: 'https://www.goodrx.com',
  singlecare: 'https://www.singlecare.com',
  amazon: 'https://pharmacy.amazon.com',
  costplus: 'https://www.costplusdrugs.com',
};

/**
 * The Medicine hub's first card: type a medicine and search, with the five places to compare
 * (GoodRx, SingleCare, Amazon Pharmacy, Cost Plus Drugs, Costco) one tap away on the first screen.
 * A typed name goes in the link only when a site is tapped; nothing is sent before that.
 */
export function MedicinePriceTop({ tint }: { tint?: string }) {
  const c = useTheme();
  const t = useT();
  const [name, setName] = useState('');
  const n = name.trim();
  const go = () => router.push((n ? `/tools/cheaper?q=${encodeURIComponent(n)}` : '/tools/cheaper') as never);
  const sites: [string, string, string][] = [
    ['goodrx', t('medicine.linkGoodRx'), n ? goodRxUrl(n) : HOME.goodrx],
    ['singlecare', t('medicine.linkSingleCare'), n ? singleCareUrl(n) : HOME.singlecare],
    ['amazon', t('medicine.linkAmazon'), n ? amazonPharmacyUrl(n) : HOME.amazon],
    ['costplus', t('medicine.linkCostPlus'), n ? costPlusSearchUrl(n) : HOME.costplus],
    ['costco', t('rxprices.linkCostco'), costcoUrl(n)],
  ];
  return (
    <GlassCard tint={tint as never} gap={12} testID="hub-price">
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
        {t('medicine.priceTop')}
      </Text>
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('medicine.priceTopSub')}</Text>
      <Field
        value={name}
        onChangeText={setName}
        placeholder={t('rxprices.topPh')}
        accessibilityLabel={t('rxprices.topPh')}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        onSubmitEditing={go}
        testID="hub-price-name"
      />
      <GlassButton testID="hub-price-start" title={t('medicine.priceTopBtn')} icon="pills.fill" size="lg" variant="primary" onPress={go} />
      <Text accessibilityRole="header" style={{ color: c.text, fontSize: 16, fontWeight: '700', marginTop: 4 }}>
        {t('rxprices.topCompare')}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {sites.map(([id, label, url]) => (
          <GlassButton key={id} testID={`hub-site-${id}`} title={label} variant="glass" icon="arrow.up.right.square" onPress={() => openLink(url)} />
        ))}
      </View>
      <Text style={{ color: c.textSecondary, fontSize: 13, lineHeight: 18 }}>{t('rxprices.topCompareNote')}</Text>
    </GlassCard>
  );
}

/** A brand's own cash price from its maker (Ozempic, Wegovy, Zepbound), for that exact brand. */
export function MakerPriceCard({ name }: { name: string }) {
  const c = useTheme();
  const t = useT();
  const m = makerPriceFor(name);
  if (!m) return null;
  return (
    <View style={{ gap: 6 }} testID="maker-price">
      <Text accessibilityRole="header" style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>
        {t('rxprices.makerH', { brand: m.brand })}
      </Text>
      <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t('rxprices.makerLine', { low: money(m.low), high: money(m.high) })}</Text>
      <GlassButton title={t('rxprices.makerBtn')} variant="glass" icon="arrow.up.right.square" onPress={() => openLink(m.url)} testID="maker-price-link" />
      <Text style={{ color: c.textSecondary, fontSize: 13 }}>{t('rxprices.makerNote', { maker: m.maker, date: m.checked })}</Text>
    </View>
  );
}

/* ------------------------------ data hook ------------------------------ */

/** Cost Plus (live, from their official API) and the bundled store list, for one product. */
export function useRetail(ingredient: string | undefined, product: Product | undefined) {
  const key = ingredient ? `${ingredient}#${product?.rxcui ?? ''}` : '';
  const [cp, setCp] = useState<{ key: string; v: CostPlusPrice | null; err?: boolean } | null>(null);
  useEffect(() => {
    if (!ingredient) return;
    let live = true;
    costPlusPrice(ingredient, product)
      .then((v) => live && setCp({ key, v }))
      .catch(() => live && setCp({ key, v: null, err: true }));
    return () => {
      live = false;
    };
  }, [ingredient, product, key]);
  const store = ingredient ? storeListMatch(ingredient, product) : null;
  const here = cp?.key === key ? cp : null;
  return { costPlus: here?.v ?? null, costPlusLoading: !!ingredient && !here, costPlusErr: !!here?.err, store };
}

/** The store-list price for exactly this many pills, or null when the list doesn't price that amount. */
export function storePriceFor(m: StoreMatch | null, qty: number, pill: boolean): number | null {
  if (!m || !m.strengthListed) return null;
  if (m.perInhaler) return pill ? null : m.price30;
  if (!pill) return null;
  const q30 = m.qty30 ?? 30;
  if (qty === q30) return m.price30;
  if (qty === q30 * 3 && m.price90) return m.price90;
  return null;
}

/* ------------------------------ badge and links ------------------------------ */

/** "On a store $4 list": shown only when the medicine is on the bundled list. */
export function StoreListBadge({ m }: { m: StoreMatch | null }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  if (!m) return null;
  // Said plainly ("Walmart's price list from March 2025"), not as a bare date code.
  const listed = { store: STORE_LIST.store, date: new Date(`${STORE_LIST.effective}T12:00:00`).toLocaleDateString(localeOf(lang), { month: 'long', year: 'numeric' }) };
  const line = m.perInhaler
    ? t('medicine.listInhaler', { store: STORE_LIST.store, price: money(m.price30) })
    : t(m.price30 <= 4 ? 'medicine.list4' : 'medicine.listLow', {
        store: STORE_LIST.store,
        price: money(m.price30),
        price90: m.price90 ? money(m.price90) : '',
      });
  return (
    <View
      testID="store-list-badge"
      accessible
      accessibilityLabel={`${line}. ${m.strengthListed ? '' : t('medicine.listStrength')} ${t('medicine.listCheck', listed)}`}
      style={{ gap: 3, padding: 10, borderRadius: 12, backgroundColor: c.goodBg }}>
      <Text style={{ color: c.good, fontWeight: '800', fontSize: 15 }}>{line}</Text>
      {!m.strengthListed ? <Text style={{ color: c.text, fontSize: 13.5, lineHeight: 19 }}>{t('medicine.listStrength')}</Text> : null}
      <Text style={{ color: c.text, fontSize: 13, lineHeight: 18 }}>{t('medicine.listCheck', listed)}</Text>
    </View>
  );
}

/** One-tap links to coupon sites and Cost Plus, pre-filled with the medicine. */
export function CouponLinks({ ingredient, product, qty, costPlus }: { ingredient: string; product?: Product; qty?: number; costPlus?: CostPlusPrice | null }) {
  const c = useTheme();
  const t = useT();
  const links: [string, string, string][] = [
    ['goodrx', t('medicine.linkGoodRx'), goodRxUrl(ingredient, product, qty)],
    ['singlecare', t('medicine.linkSingleCare'), singleCareUrl(ingredient)],
    ['amazon', t('medicine.linkAmazon'), amazonPharmacyUrl(ingredient, product)],
    ['costplus', t('medicine.linkCostPlus'), costPlus?.url ?? costPlusSearchUrl(ingredient)],
    ['costco', t('rxprices.linkCostco'), costcoUrl(ingredient)],
  ];
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={{ color: c.text, fontSize: 16, lineHeight: 22, fontWeight: '700' }}>
        {t('rxprices.compareMore')}
      </Text>
      <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t('medicine.couponLine')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {links.map(([id, label, url]) => (
          <GlassButton key={id} testID={`compare-${id}`} title={label} variant="glass" icon="arrow.up.right.square" onPress={() => openLink(url)} />
        ))}
      </View>
      <Text style={{ color: c.textSecondary, fontSize: 13, lineHeight: 18 }}>
        {t('medicine.couponHow')} {t('rxprices.compareMoreNote')} {t('rxprices.costcoNote')}
      </Text>
      <CouponCallSteps />
    </View>
  );
}

/**
 * The step that trips people up: a coupon price is only real once the pharmacy says yes. Call first,
 * say you have the coupon, and confirm the price; if they won't honor it, try the next pharmacy. Then
 * have the doctor (or telehealth) send the prescription there.
 */
export function CouponCallSteps() {
  const c = useTheme();
  const t = useT();
  const steps = [t('medicine.couponCall1'), t('medicine.couponCall2'), t('medicine.couponCall3'), t('medicine.couponCall4')];
  return (
    <View testID="coupon-call-steps" style={{ gap: 8, marginTop: 6, padding: 12, borderRadius: Radius.control, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
      <Text accessibilityRole="header" style={{ color: c.text, fontSize: 16, lineHeight: 22, fontWeight: '700' }}>
        {t('medicine.couponCallTitle')}
      </Text>
      {steps.map((x, n) => (
        <Text key={n} style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>
          {n + 1}. {x}
        </Text>
      ))}
      <Text style={{ color: c.textSecondary, fontSize: 14, lineHeight: 20, fontStyle: 'italic' }}>{t('medicine.couponCallSay')}</Text>
    </View>
  );
}

/* ------------------------------ Medicine hub: each of my medicines ------------------------------ */

/** Ingredient guess from a typed name ("Metformin 500 mg twice a day" → "metformin"). Used only for links and the list badge. */
function nameOf(raw: string) {
  const s = raw.toLowerCase().trim();
  const listed = Object.keys(STORE_GENERICS).find((k) => s === k || s.startsWith(`${k} `));
  return listed ?? s.replace(/\s+\d.*$/, '').replace(/[^a-z\s-]/g, '').trim();
}

/** "Compare prices" for each medicine on the person's list: the store-list badge and one-tap coupon links. */
export function HubMedPrices() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const [meds, setMeds] = useState<{ id: string; title: string; raw: string }[]>([]);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      loadYou(active)
        .then((y) => live && setMeds(y.meds.slice(0, 5).map((m) => ({ id: m.id, title: m.title, raw: m.values.raw_text || m.title }))))
        .catch(() => {});
      return () => {
        live = false;
      };
    }, [active]),
  );
  if (!meds.length) return null;
  return (
    <GlassCard tint="human" gap={14} testID="hub-compare">
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
        {t('medicine.compareTitle')}
      </Text>
      {meds.map((m) => {
        const ing = nameOf(m.raw);
        return (
          <View key={m.id} style={{ gap: 8, paddingTop: 10, borderTopWidth: 0.5, borderTopColor: c.line }}>
            <Text style={[Type.headline, { color: c.text }]}>{m.title}</Text>
            {/* Bundled lists on the phone: works offline and sends nothing. */}
            <ShortageNote name={m.raw} />
            <CostPlusLine name={m.raw} />
            {/* The list covers plain pills only, not extended-release versions. */}
            <StoreListBadge m={/\b(er|xl|sr|dr|xr)\b|extended|delayed/i.test(m.raw) ? null : storeListMatch(ing)} />
            <FamilyOptions name={ing} />
            <CouponLinks ingredient={ing} />
          </View>
        );
      })}
      <Text style={{ color: c.textSecondary, fontSize: 13, lineHeight: 18 }}>{t('medicine.compareHubNote')}</Text>
    </GlassCard>
  );
}

/* ------------------------------ Medicine hub: "I ran out" (B-024) ------------------------------ */


function Step({ n, title, children }: { n: number; title: string; children?: React.ReactNode }) {
  const c = useTheme();
  return (
    <View style={{ gap: 6, paddingTop: 10, borderTopWidth: 0.5, borderTopColor: c.line }}>
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {n}. {title}
      </Text>
      {children}
    </View>
  );
}

/** Top of the Medicine hub: what to do tonight when a medicine runs out. */
export function RanOutCard() {
  const c = useTheme();
  const t = useT();
  const [open, setOpen] = useState(false);
  const [tele, setTele] = useState(false);
  const [pharmacy, setPharmacy] = useState('');
  useEffect(() => {
    if (open) loadPharmacy().then((p) => setPharmacy(p?.name ?? '')).catch(() => {});
  }, [open]);
  const body = { color: c.text, fontSize: 15.5, lineHeight: 22 } as const;
  return (
    <GlassCard tint="human" gap={10} testID="hub-ran-out">
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
        {t('medicine.ranOutTitle')}
      </Text>
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('medicine.ranOutSub')}</Text>
      <GlassButton testID="ran-out-open" title={open ? t('medicine.ranOutHide') : t('medicine.ranOutBtn')} variant={open ? 'glass' : 'human'} size="lg" onPress={() => setOpen((v) => !v)} />
      {open ? (
        <View style={{ gap: 4 }}>
          <Step n={1} title={t('medicine.ranOut1')}>
            <Text style={body}>{t('medicine.ranOut1Body')}</Text>
            <Text style={{ color: c.textSecondary, fontSize: 13.5, lineHeight: 19 }}>{t('medicine.ranOut1Rules')}</Text>
            {pharmacy ? <GlassButton title={t('medicine.ranOutMyPharmacy', { name: pharmacy })} variant="glass" icon="map" onPress={() => openMaps(pharmacy)} /> : null}
          </Step>
          <Step n={2} title={t('medicine.ranOut2')}>
            <GlassButton testID="ran-out-24h" title={t('medicine.ranOut2Btn')} variant="glass" icon="map" onPress={() => openMaps(t('medicine.ranOut2Query'))} />
          </Step>
          <Step n={3} title={t('medicine.ranOut3')}>
            <Text style={body}>{t('medicine.ranOut3Body')}</Text>
            <GlassButton testID="ran-out-video" title={tele ? t('medicine.ranOut3Hide') : t('medicine.ranOut3Btn')} variant="glass" icon="video.fill" onPress={() => setTele((v) => !v)} />
            {tele ? <TelehealthOptions night={isNight()} /> : null}
          </Step>
          <Step n={4} title={t('medicine.ranOut4')}>
            <Text style={body}>{t('medicine.ranOut4Inhaler')}</Text>
            <Text style={body}>{t('medicine.ranOut4Insulin')}</Text>
            <GlassButton testID="ran-out-911" title={t('safety.call911')} variant="danger" icon="phone.fill" onPress={() => openLink('tel:911')} />
          </Step>
        </View>
      ) : null}
    </GlassCard>
  );
}

/** RxPass: a flat fee, shown as a fact with its limits (not a price for this medicine). */
export function RxPassNote() {
  const c = useTheme();
  const t = useT();
  return (
    <Text accessibilityRole="link" onPress={() => openLink(RXPASS.url)} style={{ color: c.textSecondary, fontSize: 13, lineHeight: 18 }}>
      {t('medicine.rxpass', { price: money(RXPASS.perMonth) })} <Text style={{ color: c.link }}>{t('medicine.rxpassLink')} ›</Text>
    </Text>
  );
}
