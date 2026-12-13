import { useState } from 'react';
import { Text, View } from 'react-native';

import { PriceCompare, type PriceItem } from '@/components/charts';
import { GlassButton } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { costPlusTable, fairPrice, shortageFor, shortageTable } from '@/lib/drug-data';
import { lookupPrice } from '@/lib/price-lookup';
import { fmtDate } from '@/lib/format';
import { money } from '@/lib/prices';
import { familyPrices, type FamilyOption } from '@/lib/rxclass';

/**
 * Medicine price pieces read from the bundled lists on the phone (drug-data.ts): no network, nothing sent.
 * Used on the Medicine hub's medicine list and on receipt snap.
 */

/** "Dec 13, 2026" in the person's language, from YYYY-MM-DD (noon, so no time zone shifts the day). */
const day = (iso: string) => (iso ? fmtDate(`${iso}T12:00:00`) : '');

/** Cost Plus price for a typed medicine ("metformin 500 mg"), from the bundled list. */
export function CostPlusLine({ name, strength, qty = 30 }: { name: string; strength?: string; qty?: number }) {
  const c = useTheme();
  const t = useT();
  const r = lookupPrice(name, strength, qty);
  const cp = r.costPlus;
  const from = !cp && r.costPlusStrengths.length ? Math.min(...r.costPlusStrengths.map((s) => s.total)) : null;
  if (!cp && from == null) return null;
  const line = cp
    ? cp.qty
      ? t('rxprices.costPlusLine', { price: money(cp.total), qty: cp.qty })
      : t('rxprices.costPlusPack', { price: money(cp.total), pack: cp.item.packLabel })
    : t('rxprices.costPlusFrom', { price: money(from!), qty });
  const fee = cp?.item.fee ?? 5;
  const ship = cp?.item.shipping ?? 5.25;
  const checked = t('rxprices.costPlusChecked', { fee: money(fee), ship: money(ship), date: day(costPlusTable().asOf) });
  return (
    <View testID="costplus-line" accessible accessibilityLabel={`${line}. ${cp && !cp.item.inStock ? t('rxprices.costPlusOut') : ''} ${checked}`} style={{ gap: 3 }}>
      <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '700', lineHeight: 21 }}>{line}</Text>
      {cp && !cp.item.inStock ? <Text style={{ color: c.modest, fontSize: 13.5 }}>{t('rxprices.costPlusOut')}</Text> : null}
      <Text style={{ color: c.textSecondary, fontSize: 13, lineHeight: 18 }}>{checked}</Text>
      {cp ? (
        <Text accessibilityRole="link" onPress={() => openLink(cp.item.url)} style={{ color: c.link, fontSize: 14, fontWeight: '600', paddingVertical: 4 }}>
          {t('rxprices.costPlusOpen')} ›
        </Text>
      ) : null}
    </View>
  );
}

/** FDA shortage warning for one medicine on the person's list. Renders nothing when it isn't listed. */
export function ShortageNote({ name }: { name: string }) {
  const c = useTheme();
  const t = useT();
  const hits = shortageFor(name);
  if (!hits.length) return null;
  const h = hits.find((x) => x.limited) ?? hits[0];
  const label = t('rxprices.shortageLabel', { name });
  return (
    <View
      testID="shortage-note"
      accessible
      accessibilityRole="alert"
      accessibilityLabel={`${label} ${t('rxprices.shortageBody', { name })} ${h.limited ? '' : t('rxprices.shortageSome')} ${t('rxprices.shortageSource', { date: day(h.updated || shortageTable().asOf) })}`}
      style={{ gap: 4, padding: 10, borderRadius: 12, backgroundColor: c.modestBg }}>
      <Text style={{ color: c.modest, fontWeight: '800', fontSize: 15 }}>{t('rxprices.shortageTitle')}</Text>
      <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 20 }}>{t('rxprices.shortageBody', { name })}</Text>
      {!h.limited ? <Text style={{ color: c.text, fontSize: 13.5, lineHeight: 19 }}>{t('rxprices.shortageSome')}</Text> : null}
      <Text style={{ color: c.textSecondary, fontSize: 12.5, lineHeight: 17 }}>{t('rxprices.shortageSource', { date: day(h.updated || shortageTable().asOf) })}</Text>
    </View>
  );
}

/**
 * The fair price bar: what was paid against what pharmacies pay (NADAC), the fair cash range and
 * Cost Plus. From bundled data, so it works offline. Renders nothing when we have no pharmacy cost
 * for this exact pill and strength.
 */
export function FairPriceBar({ name, strength, qty = 30, charged }: { name: string; strength?: string; qty?: number; charged?: number | null }) {
  const c = useTheme();
  const t = useT();
  const f = fairPrice(name, strength, qty, charged ?? undefined);
  if (!f) return null;
  const cp = lookupPrice(name, strength, qty).costPlus;
  const items: PriceItem[] = [];
  if (f.charged) items.push({ label: t('rxprices.fairCharged'), low: f.charged });
  items.push({ label: t('rxprices.fairRange'), low: f.fair.low, high: f.fair.high, estimate: true });
  // What pharmacies pay stays in the sentence above, not as a bar: the chart's "Lowest" tag must land on a price a person can buy at.
  if (cp?.qty === qty) items.push({ label: t('rxprices.fairCostPlus'), low: cp.total });
  const vars = { charged: money(f.charged ?? 0), pays: money(f.pharmacyPays), qty, low: money(f.fair.low), high: money(f.fair.high) };
  const line = !f.charged ? t('rxprices.fairInfo', vars) : f.verdict === 'high' || f.verdict === 'very_high' ? t('rxprices.fairHigh', vars) : t('rxprices.fairOk', vars);
  const high = f.verdict === 'high' || f.verdict === 'very_high';
  return (
    <View testID="fair-price" style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={{ color: c.text, fontSize: 17, fontWeight: '800' }}>
        {t('rxprices.fairTitle')}
      </Text>
      <Text accessibilityLiveRegion="polite" style={{ color: high ? c.skip : c.text, fontSize: 15.5, lineHeight: 22, fontWeight: high ? '700' : '400' }}>
        {line}
      </Text>
      <PriceCompare title={`${f.description}, ${qty}`} items={items} showSavings={false} testID="fair-price-chart" />
      <Text style={{ color: c.textSecondary, fontSize: 12.5, lineHeight: 17 }}>{t('rxprices.fairSource', { date: day(f.asOf) })}</Text>
    </View>
  );
}

/** "Cheaper medicines in the same family": RxClass family joined with Cost Plus. Always "ask your doctor". */
export function FamilyOptions({ name }: { name: string }) {
  const c = useTheme();
  const t = useT();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ family: string; options: FamilyOption[] } | 'none' | 'offline' | null>(null);
  const [loading, setLoading] = useState(false);
  const toggle = async () => {
    if (open) return setOpen(false);
    setOpen(true);
    if (state && state !== 'offline') return;
    setLoading(true);
    try {
      const r = await familyPrices(name);
      setState(r && r.options.length > 1 ? { family: r.family.className, options: r.options.slice(0, 6) } : 'none');
    } catch {
      setState('offline');
    } finally {
      setLoading(false);
    }
  };
  return (
    <View style={{ gap: 8 }}>
      <GlassButton testID="family-open" title={open ? t('rxprices.familyHide') : t('rxprices.familyBtn')} variant="glass" icon="person.2" loading={loading} onPress={toggle} />
      {open && state === 'none' ? <Text style={{ color: c.textSecondary, fontSize: 14 }}>{t('rxprices.familyNone')}</Text> : null}
      {open && state === 'offline' ? <Text style={{ color: c.textSecondary, fontSize: 14 }}>{t('rxprices.familyOffline')}</Text> : null}
      {open && state && typeof state === 'object' ? (
        <View testID="family-list" style={{ gap: 6 }}>
          <Text accessibilityRole="header" style={{ color: c.text, fontSize: 15.5, fontWeight: '700' }}>
            {t('rxprices.familyTitle', { family: state.family })}
          </Text>
          <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 20 }}>{t('rxprices.familyIntro')}</Text>
          {state.options.map((o) => {
            const tag = o.current ? t('rxprices.familyYours') : o.cheaper ? t('rxprices.familyLess') : '';
            const row = t('rxprices.familyRow', { name: o.name, price: money(o.total) });
            return (
              <Text key={o.name} accessible accessibilityLabel={`${row}${tag ? `, ${tag}` : ''}`} style={{ color: c.text, fontSize: 14.5, lineHeight: 20, fontWeight: o.current ? '700' : '400' }}>
                {row}
                {tag ? <Text style={{ color: o.cheaper ? c.strong : c.textSecondary, fontWeight: '700' }}>{`  ${tag}`}</Text> : null}
              </Text>
            );
          })}
          <Text style={{ color: c.textSecondary, fontSize: 12.5, lineHeight: 17 }}>{t('rxprices.familySource', { date: day(costPlusTable().asOf) })}</Text>
        </View>
      ) : null}
    </View>
  );
}
