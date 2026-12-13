import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { PriceCompare, type PriceItem } from '@/components/charts';
import { FairPriceBar } from '@/components/rx-prices';
import { NextSteps } from '@/components/feature-ui';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Field, Label } from '@/components/tool-ui';
import { Chip, Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { parseJSON, runAI } from '@/lib/ai';
import { noticeFromPill } from '@/lib/ai-learn';
import { cheapestFor, STORE_NAME, type Cheapest } from '@/lib/cheapest';
import { announce, success } from '@/lib/haptics';
import { usePeople } from '@/lib/people';
import { money } from '@/lib/prices';
import { track } from '@/lib/progress';
import { normalizeReceipt, parseMoney, yearlySaving, type ReceiptItem } from '@/lib/snap-parse';
import { keepPhoto, putSnap, nowMs } from '@/lib/snap-store';
import { addWin } from '@/lib/wins';

/**
 * Receipt and price-tag snap (Medicine promise). A photo of a pharmacy receipt or a shelf tag: the AI
 * on the phone reads the drug, strength, quantity and price paid; the person can fix any of it. Then
 * the same amount is compared with Cost Plus Drugs and the store $4 list (lib/cheapest.ts, the same
 * exact-match rules as tools/cheaper.tsx), as price bars, with the saving for a year. "I switched"
 * records the saving for one fill in Wins (lib/wins.ts), which feeds money saved, the wins screen and
 * the weekly review. The medicine is offered to the profile through the "I noticed" inbox.
 */
const PROMPT = `Read this photo of a pharmacy receipt or a store shelf price tag for a medicine.
Reply with ONLY a JSON object, no other text:
{"items":[{"drug": medicine name as printed, "strength": like "20 mg", "quantity": number of pills or items,
 "price": the amount the customer paid or the shelf price, as a number, "days_supply": days supply if printed}],
 "text": every word on the receipt or tag, line by line}
Never use "retail price", "you saved" or "insurance savings" as the price. Use null for anything you cannot read.`;

type Row = { drug: string; strength: string; qty: string; price: string; days: number };
const toRow = (r: ReceiptItem): Row => ({ drug: r.drug, strength: r.strength ?? '', qty: r.quantity ? String(r.quantity) : '30', price: r.price != null ? r.price.toFixed(2) : '', days: r.daysSupply && [30, 60, 90].includes(r.daysSupply) ? r.daysSupply : 30 });

export default function ReceiptSnap() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [raw, setRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);

  const read = async (p: Photo) => {
    setPhoto(p);
    setRows(null);
    setErr('');
    setBusy(true);
    try {
      const out = await runAI([{ type: 'image', path: p.uri, base64: p.base64 }, { type: 'text', text: PROMPT }], setRaw);
      const items = normalizeReceipt(parseJSON(out));
      if (!items.length) setErr(t('receipt.noneFound'));
      else {
        setRows(items.map(toRow));
        success();
        // The medicine itself is worth knowing: offered in "I noticed", never saved without a yes.
        for (const it of items.slice(0, 3)) noticeFromPill(active, { name: it.drug, strength: it.strength }).catch(() => {});
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : t('receipt.failed'));
    }
    setBusy(false);
  };

  const typeOne = () => setRows([{ drug: '', strength: '', qty: '30', price: '', days: 30 }]);

  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('receipt.title')}
        </Text>
        <Muted style={{ fontSize: 16 }}>{t('receipt.intro')}</Muted>
      </FadeIn>
      <AIGate>
        <PhotoButtons onPhoto={read} label={t('receipt.snap')} />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {busy ? <AIAnswer text={raw ? t('receipt.reading') : ''} busy /> : null}
        {err ? <Text style={{ color: c.danger, fontSize: 15 }}>{err}</Text> : null}
      </AIGate>
      {!rows ? <GlassButton title={t('receipt.typeIt')} variant="glass" onPress={typeOne} /> : null}
      {rows?.map((r, i) => (
        <ItemCard key={i} row={r} photo={i === 0 ? photo : null} onChange={(next) => setRows((xs) => xs!.map((x, j) => (j === i ? next : x)))} />
      ))}
      <Text accessibilityRole="link" onPress={() => router.push('/tools/cheaper' as never)} style={{ color: c.link, fontSize: 16, fontWeight: '600', paddingVertical: 8 }}>
        {t('receipt.toCheaper')} ›
      </Text>
      <NextSteps id="receipt" />
    </Screen>
  );
}

function ItemCard({ row, photo, onChange }: { row: Row; photo: Photo | null; onChange: (r: Row) => void }) {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const [res, setRes] = useState<Cheapest | null | undefined>(undefined);
  const [checking, setChecking] = useState(false);
  const [done, setDone] = useState('');
  const paid = parseMoney(row.price);
  const qty = Math.max(1, Math.min(1000, Number(row.qty) || 30));

  const compare = async () => {
    if (!row.drug.trim()) return;
    setChecking(true);
    setDone('');
    const r = await cheapestFor(row.drug.trim(), row.strength.trim() || undefined, qty).catch(() => null);
    setRes(r);
    setChecking(false);
    if (r?.best && paid && r.best.price < paid) {
      success();
      announce(t('receipt.yearSave', { amount: money(yearlySaving(paid, r.best.price, row.days)) }));
    }
  };

  const best = res?.best ?? null;
  const perFill = paid && best && best.price < paid ? Math.round((paid - best.price) * 100) / 100 : 0;
  const year = paid && best ? yearlySaving(paid, best.price, row.days) : 0;
  const name = [row.drug, row.strength].filter(Boolean).join(' ');
  const items: PriceItem[] = [];
  if (paid) items.push({ label: t('receipt.youPaid'), low: paid });
  if (res?.costPlus != null) items.push({ label: 'Cost Plus Drugs', low: res.costPlus });
  if (res?.store != null) items.push({ label: STORE_NAME, low: res.store });

  const switched = async () => {
    const where = best?.where === 'costplus' ? 'Cost Plus Drugs' : STORE_NAME;
    await addWin(t('receipt.winText', { name, where, price: money(best!.price) }), { saved: perFill, emoji: '💊' });
    if (photo) await keepPhoto(active, photo.uri, 'bill', name, false, 'receipt').catch(() => null);
    await putSnap(active, 'price_snap', { at: nowMs(), drug: row.drug, strength: row.strength, qty, paid, best, perFill, year, switched: true }).catch(() => {});
    track('snap');
    setDone(t('receipt.switchedLine', { amount: money(perFill), year: money(year) }));
    announce(t('receipt.switchedLine', { amount: money(perFill), year: money(year) }));
  };

  return (
    <GlassCard gap={10} testID="receipt-item">
      <View style={{ gap: 6 }}>
        <Label>{t('receipt.drug')}</Label>
        <Field value={row.drug} onChangeText={(v) => onChange({ ...row, drug: v })} accessibilityLabel={t('receipt.drug')} testID="receipt-drug" />
      </View>
      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
        <View style={{ gap: 6, flexGrow: 1, minWidth: 120 }}>
          <Label>{t('receipt.strength')}</Label>
          <Field value={row.strength} onChangeText={(v) => onChange({ ...row, strength: v })} accessibilityLabel={t('receipt.strength')} placeholder="20 mg" />
        </View>
        <View style={{ gap: 6, flexGrow: 1, minWidth: 90 }}>
          <Label>{t('receipt.qty')}</Label>
          <Field value={row.qty} onChangeText={(v) => onChange({ ...row, qty: v })} keyboardType="number-pad" accessibilityLabel={t('receipt.qty')} />
        </View>
        <View style={{ gap: 6, flexGrow: 1, minWidth: 110 }}>
          <Label>{t('receipt.paid')}</Label>
          <Field value={row.price} onChangeText={(v) => onChange({ ...row, price: v })} keyboardType="decimal-pad" placeholder="$" accessibilityLabel={t('receipt.paid')} testID="receipt-paid" />
        </View>
      </View>
      <Label>{t('receipt.lasts')}</Label>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {[30, 60, 90].map((d) => (
          <Chip key={d} label={t('receipt.days', { n: d })} selected={row.days === d} onPress={() => onChange({ ...row, days: d })} />
        ))}
      </View>
      <GlassButton testID="receipt-compare" title={t('receipt.compare')} icon="chart.bar.fill" size="lg" loading={checking} disabled={checking || !row.drug.trim()} onPress={compare} />

      {res === null ? <Muted>{t('receipt.notFound')}</Muted> : null}
      {res && !best ? <Muted>{t('receipt.noPrice')}</Muted> : null}
      {items.length > 1 ? <PriceCompare title={t('receipt.chartTitle', { name, qty })} items={items} showSavings={false} testID="receipt-chart" /> : null}
      {best && paid ? (
        perFill > 0 ? (
          <View accessible accessibilityLabel={`${t('receipt.yearSave', { amount: money(year) })}. ${t('receipt.perFill', { amount: money(perFill) })}`} style={{ alignItems: 'center', gap: 2, paddingVertical: 6 }}>
            <Text style={{ color: c.good, fontSize: 44, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{money(year)}</Text>
            <Text style={[Type.headline, { color: c.text, textAlign: 'center' }]}>{t('receipt.aYear')}</Text>
            <Muted>{t('receipt.perFill', { amount: money(perFill) })}</Muted>
          </View>
        ) : (
          <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('receipt.goodPrice')}</Text>
        )
      ) : null}
      {best && !paid ? <Muted>{t('receipt.addPaid')}</Muted> : null}
      {/* Fair price check from the bundled NADAC table: works offline, even when the lookup above can't. */}
      {res !== undefined ? <FairPriceBar name={row.drug} strength={row.strength.trim() || undefined} qty={qty} charged={paid || undefined} /> : null}
      {res ? <Muted style={{ fontSize: 13 }}>{t('receipt.sourceNote')}</Muted> : null}
      {res?.costPlusUrl ? <GlassButton title={t('receipt.openCostPlus')} icon="arrow.up.right.square" variant="glass" onPress={() => openLink(res.costPlusUrl)} /> : null}
      {perFill > 0 && !done ? <GlassButton testID="receipt-switched" title={t('receipt.switched')} icon="checkmark.circle.fill" onPress={switched} /> : null}
      {done ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.good, fontSize: 17, fontWeight: '800', lineHeight: 23 }}>
          {done}
        </Text>
      ) : null}
    </GlassCard>
  );
}
