import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { openLink } from '@/components/rich-text';
import { Field, Label, Links } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { EMPTY_HOUSEHOLD as EMPTY, loadHousehold, saveHousehold, type Household } from '@/lib/household';
import { useT, type TFn } from '@/i18n';
import { FPL_LINK, FPL_YEAR, NON_EXPANSION, STATES, fplPercent } from '@/lib/fpl';

type Result = { title: string; body: string; tone: 'good' | 'maybe' | 'info'; link?: [string, string] };

function screen(h: Household, tr: TFn): Result[] {
  const inc = parseFloat(h.income.replace(/[^0-9.]/g, ''));
  if (isNaN(inc)) return [];
  const p = fplPercent(inc, h.size, h.state);
  const expanded = !NON_EXPANSION.includes(h.state);
  const out: Result[] = [];
  const medicaid: [string, string] = [tr('toolsa.covLinkMedicaid'), 'https://www.healthcare.gov/medicaid-chip/getting-medicaid-chip/'];
  const market: [string, string] = [tr('toolsa.covLinkMarket'), 'https://www.healthcare.gov/see-plans/'];
  const kidsLink: [string, string] = [tr('toolsa.covLinkKids'), 'https://www.insurekidsnow.gov'];

  if (h.over65) out.push({ title: tr('toolsa.covMedicareTitle'), body: tr('toolsa.covMedicareBody'), tone: 'good', link: ['Medicare.gov', 'https://www.medicare.gov'] });
  if (h.disabled) out.push({ title: tr('toolsa.covDisabilityTitle'), body: tr('toolsa.covDisabilityBody'), tone: 'maybe', link: [tr('toolsa.covLinkSsdi'), 'https://www.ssa.gov/disability'] });
  if (h.kids) {
    if (p <= 200) out.push({ title: tr('toolsa.covKids200Title'), body: tr('toolsa.covKids200Body', { p }), tone: 'good', link: kidsLink });
    else if (p <= 300) out.push({ title: tr('toolsa.covKids300Title'), body: tr('toolsa.covKids300Body', { p }), tone: 'maybe', link: kidsLink });
    else out.push({ title: tr('toolsa.covKidsCheckTitle'), body: tr('toolsa.covKidsCheckBody'), tone: 'info', link: kidsLink });
  }
  if (h.pregnant) out.push({ title: tr('toolsa.covPregTitle'), body: tr('toolsa.covPregBody', { p }), tone: p <= 200 ? 'good' : 'maybe', link: medicaid });

  if (!h.over65) {
    if (expanded && p <= 138) out.push({ title: tr('toolsa.covMedicaidTitle'), body: tr('toolsa.covMedicaidBody', { state: h.state, p }), tone: 'good', link: medicaid });
    else if (!expanded && h.state === 'WI' && p <= 100) out.push({ title: tr('toolsa.covBadgerTitle'), body: tr('toolsa.covBadgerBody', { p }), tone: 'good', link: medicaid });
    else if (!expanded && p < 100) out.push({ title: tr('toolsa.covGapTitle'), body: tr('toolsa.covGapBody', { state: h.state, p }), tone: 'info', link: [tr('toolsa.covLinkHealthCenter'), 'https://findahealthcenter.hrsa.gov'] });
    else if (p <= 400) out.push({ title: tr('toolsa.covMarketSavingsTitle'), body: p <= 250 ? tr('toolsa.covMarketSavingsBodyCsr', { p }) : tr('toolsa.covMarketSavingsBody', { p }), tone: 'good', link: market });
    else out.push({ title: tr('toolsa.covMarketTitle'), body: tr('toolsa.covMarketBody', { p }), tone: 'info', link: market });
  }
  out.push({ title: tr('toolsa.covHospitalTitle'), body: p <= 400 ? tr('toolsa.covHospitalBody', { p }) : tr('toolsa.covHospitalBodyHigh'), tone: p <= 300 ? 'good' : 'info' });
  return out;
}

/** Medicaid / CHIP / marketplace screener. Runs on the phone; nothing is sent anywhere. */
export default function Coverage() {
  const c = useTheme();
  const t = useT();
  const [h, setH] = useState<Household>(EMPTY);
  const [done, setDone] = useState(false);
  useEffect(() => {
    loadHousehold().then(setH);
  }, []);
  const up = (p: Partial<Household>) => {
    const n = { ...h, ...p };
    setH(n);
    setDone(false);
    saveHousehold(n);
  };
  const res = done ? screen(h, t) : [];
  const tone = { good: c.primary, maybe: c.accent, info: c.textSecondary };

  return (
    <Screen noTopInset>
      <Muted>{t('toolsa.covIntro')}</Muted>
      <Card>
        <Label>{t('toolsa.covState')}</Label>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {STATES.map((s) => (
            <Chip key={s} label={s} selected={h.state === s} onPress={() => up({ state: s })} />
          ))}
        </ScrollView>
        <Label>{t('toolsa.covHousehold')}</Label>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
            <Chip key={n} label={String(n)} selected={h.size === n} onPress={() => up({ size: n })} />
          ))}
        </View>
        <Label>{t('toolsa.covIncome')}</Label>
        <Field value={h.income} onChangeText={(v) => up({ income: v.replace(/[^0-9]/g, '') })} keyboardType="number-pad" placeholder={t('toolsa.covIncomePlaceholder')} />
        <Muted>{t('toolsa.covIncomeHelp')}</Muted>
        <Label>{t('toolsa.covAnythingElse')}</Label>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          <Chip label={t('toolsa.covKids')} selected={h.kids} onPress={() => up({ kids: !h.kids })} />
          <Chip label={t('toolsa.covPregnant')} selected={h.pregnant} onPress={() => up({ pregnant: !h.pregnant })} />
          <Chip label={t('toolsa.cov65')} selected={h.over65} onPress={() => up({ over65: !h.over65 })} />
          <Chip label={t('toolsa.covDisability')} selected={h.disabled} onPress={() => up({ disabled: !h.disabled })} />
        </View>
        <Button title={t('toolsa.covCheck')} onPress={() => setDone(true)} testID="coverage-go" />
      </Card>
      {res.map((r) => (
        <Card key={r.title} style={{ borderColor: tone[r.tone] }}>
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 16.5 }}>{r.title}</Text>
          <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{r.body}</Text>
          {r.link ? (
            <Text onPress={() => openLink(r.link![1])} style={{ color: c.accent, fontWeight: '700' }}>
              {r.link[0]} ›
            </Text>
          ) : null}
        </Card>
      ))}
      {done && res.length ? (
        <>
          <Button title={t('toolsa.covFindAid')} variant="ghost" onPress={() => router.push('/tools/aid')} />
          <Muted>{t('toolsa.covEstimateNote', { year: FPL_YEAR })}</Muted>
        </>
      ) : null}
      <Links
        links={[
          [t('toolsa.covLinkLocalHelp'), 'https://localhelp.healthcare.gov'],
          [t('toolsa.covLinkFpl'), FPL_LINK],
          [t('toolsa.covLinkFlorida'), 'https://www.myflorida.com/accessflorida/'],
        ]}
      />
      <NextSteps id="coverage" />
    </Screen>
  );
}
