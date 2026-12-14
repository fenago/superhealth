import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';

import { GlassButton } from '@/components/glass';
import { Muted } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { money } from '@/lib/prices';
import { hasPremiumSearch, medicinePriceRange, SearchError, type PriceRange } from '@/lib/search';

/**
 * No price in our list for this medicine: with the person's own Firecrawl key, look up a cash price
 * range on the web. Only the medicine name is searched. Without a key, a small link to set one up.
 */
export function WebPrice({ medicine }: { medicine: string }) {
  const c = useTheme();
  const t = useT();
  const [premium, setPremium] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [range, setRange] = useState<PriceRange | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    hasPremiumSearch().then(setPremium);
  }, []);

  if (premium == null) return null;
  if (!premium)
    return (
      <Text testID="web-price-get-key" accessibilityRole="link" onPress={() => router.push('/you/premium-search' as never)} style={{ color: c.link, fontSize: 14, fontWeight: '600', paddingVertical: 8 }}>
        {t('care.webPriceGetKey')} ›
      </Text>
    );

  const look = async () => {
    if (busy) return;
    setBusy(true);
    setErr('');
    setRange(null);
    try {
      const r = await medicinePriceRange(medicine);
      if (r) {
        setRange(r);
        AccessibilityInfo.announceForAccessibility(t('care.webPriceRange', { low: money(r.low), high: money(r.high), n: r.count }));
      } else setErr(t('care.webPriceNone'));
    } catch (e) {
      setErr(t(`care.err_${e instanceof SearchError ? e.code : 'other'}` as MessageKey));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 6 }} testID="web-price">
      {!range ? <GlassButton title={busy ? t("care.webPriceBusy") : t("care.webPriceBtn")} variant="glass" loading={busy} disabled={busy} onPress={look} testID="web-price-go" /> : null}
      {range ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15, lineHeight: 21, fontWeight: '600' }}>
          {t('care.webPriceRange', { low: money(range.low), high: money(range.high), n: range.count })}
        </Text>
      ) : null}
      {range ? <Muted style={{ fontSize: 13 }}>{t('care.webPriceNote')}</Muted> : null}
      {err ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.textSecondary, fontSize: 13.5, lineHeight: 19 }}>
          {err}
        </Text>
      ) : null}
    </View>
  );
}
