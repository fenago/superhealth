import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { openLink } from '@/components/rich-text';
import { Field, Label, Links } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { EMPTY_HOUSEHOLD as EMPTY, loadHousehold, saveHousehold, type Household } from '@/lib/household';
import { FPL_LINK, FPL_YEAR, NON_EXPANSION, STATES, fplPercent } from '@/lib/fpl';

type Result = { title: string; body: string; tone: 'good' | 'maybe' | 'info'; link?: [string, string] };

function screen(h: Household): Result[] {
  const inc = parseFloat(h.income.replace(/[^0-9.]/g, ''));
  if (isNaN(inc)) return [];
  const p = fplPercent(inc, h.size, h.state);
  const expanded = !NON_EXPANSION.includes(h.state);
  const out: Result[] = [];
  const medicaid: [string, string] = ['Apply for Medicaid in your state', 'https://www.healthcare.gov/medicaid-chip/getting-medicaid-chip/'];
  const market: [string, string] = ['See plans and savings on HealthCare.gov', 'https://www.healthcare.gov/see-plans/'];

  if (h.over65) out.push({ title: 'Medicare', body: 'At 65 or older you can usually get Medicare. If your income is low, Medicaid and “Extra Help” can pay Medicare costs and drug costs too.', tone: 'good', link: ['Medicare.gov', 'https://www.medicare.gov'] });
  if (h.disabled) out.push({ title: 'Disability coverage', body: 'With a disability you may qualify for Medicaid at higher incomes, or Medicare after 24 months of Social Security disability (SSDI).', tone: 'maybe', link: ['Social Security disability', 'https://www.ssa.gov/disability'] });
  if (h.kids) {
    if (p <= 200) out.push({ title: 'Your children: Medicaid or CHIP, very likely', body: `At about ${p}% of the poverty line, children qualify in every state. Coverage is free or very low cost and includes checkups, dental and vision.`, tone: 'good', link: ['Insure Kids Now', 'https://www.insurekidsnow.gov'] });
    else if (p <= 300) out.push({ title: 'Your children: CHIP, likely', body: `At about ${p}% of the poverty line, children qualify for CHIP in most states, often for a small monthly premium.`, tone: 'maybe', link: ['Insure Kids Now', 'https://www.insurekidsnow.gov'] });
    else out.push({ title: 'Your children: check CHIP', body: 'Some states cover children at higher incomes. It only takes a few minutes to check.', tone: 'info', link: ['Insure Kids Now', 'https://www.insurekidsnow.gov'] });
  }
  if (h.pregnant) out.push({ title: 'Pregnancy: Medicaid, likely', body: `Every state covers pregnancy through Medicaid at higher incomes than for other adults, often up to about 200% of the poverty line or more, and for 12 months after birth in most states. You’re at about ${p}%. Apply now; coverage can start right away.`, tone: p <= 200 ? 'good' : 'maybe', link: medicaid });

  if (!h.over65) {
    if (expanded && p <= 138) out.push({ title: 'You: Medicaid, very likely', body: `${h.state} expanded Medicaid. Adults up to 138% of the poverty line qualify, and you’re at about ${p}%. Medicaid is free or nearly free and you can apply any time of year.`, tone: 'good', link: medicaid });
    else if (!expanded && h.state === 'WI' && p <= 100) out.push({ title: 'You: BadgerCare, likely', body: `Wisconsin covers adults up to 100% of the poverty line. You’re at about ${p}%.`, tone: 'good', link: medicaid });
    else if (!expanded && p < 100) out.push({ title: 'You: the “coverage gap”', body: `${h.state} did not expand Medicaid, and at about ${p}% of the poverty line adults without children usually don’t qualify for Medicaid or for marketplace savings. You can still get care at community health centers on a sliding scale, and hospital financial assistance. Parents and people with disabilities may still qualify for Medicaid. Apply anyway to get an official answer.`, tone: 'info', link: ['Find a community health center', 'https://findahealthcenter.hrsa.gov'] });
    else if (p <= 400) out.push({ title: 'You: marketplace plan with savings, likely', body: `At about ${p}% of the poverty line you likely qualify for a tax credit that lowers the monthly cost of a HealthCare.gov plan.${p <= 250 ? ' Below 250% you can also get “cost-sharing reductions” that lower deductibles. Choose a Silver plan to get them.' : ''} Open enrollment is usually Nov 1 to Jan 15. Losing a job, moving, a new baby or marriage lets you sign up any time within 60 days.`, tone: 'good', link: market });
    else out.push({ title: 'You: marketplace plans', body: `At about ${p}% of the poverty line, savings depend on this year’s rules and your age. Compare plans on HealthCare.gov. Short-term plans are cheaper but often don’t cover pre-existing conditions.`, tone: 'info', link: market });
  }
  out.push({ title: 'Help paying hospital bills', body: p <= 400 ? `Nonprofit hospitals must have financial assistance. Many give free care below about 200% of the poverty line and discounts up to 300–400%. You’re at about ${p}%.` : 'Ask any hospital for its financial assistance policy and self-pay discount.', tone: p <= 300 ? 'good' : 'info' });
  return out;
}

/** Medicaid / CHIP / marketplace screener. Runs on the phone; nothing is sent anywhere. */
export default function Coverage() {
  const c = useTheme();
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
  const res = done ? screen(h) : [];
  const tone = { good: c.primary, maybe: c.accent, info: c.textSecondary };

  return (
    <Screen noTopInset>
      <Muted>Answer five questions to see which free or low-cost coverage you may qualify for. This stays on your phone. Only the program can say for sure, so always apply.</Muted>
      <Card>
        <Label>Your state</Label>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {STATES.map((s) => (
            <Chip key={s} label={s} selected={h.state === s} onPress={() => up({ state: s })} />
          ))}
        </ScrollView>
        <Label>People in your household (you, spouse, children you claim)</Label>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
            <Chip key={n} label={String(n)} selected={h.size === n} onPress={() => up({ size: n })} />
          ))}
        </View>
        <Label>Household income for the year, before taxes</Label>
        <Field value={h.income} onChangeText={(v) => up({ income: v.replace(/[^0-9]/g, '') })} keyboardType="number-pad" placeholder="e.g. 28000" />
        <Muted>Monthly? Multiply by 12. Count wages, tips, self-employment and unemployment. Don’t count child support or SSI.</Muted>
        <Label>Anything else? (tap all that apply)</Label>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          <Chip label="Children under 19" selected={h.kids} onPress={() => up({ kids: !h.kids })} />
          <Chip label="Pregnant" selected={h.pregnant} onPress={() => up({ pregnant: !h.pregnant })} />
          <Chip label="65 or older" selected={h.over65} onPress={() => up({ over65: !h.over65 })} />
          <Chip label="Disability" selected={h.disabled} onPress={() => up({ disabled: !h.disabled })} />
        </View>
        <Button title="Check what I may qualify for" onPress={() => setDone(true)} testID="coverage-go" />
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
          <Button title="Find financial help at a hospital" variant="ghost" onPress={() => router.push('/tools/aid')} />
          <Muted>Rough estimate using the {FPL_YEAR} federal poverty guidelines. Immigration status, assets and state rules can change the answer.</Muted>
        </>
      ) : null}
      <Links
        links={[
          ['HealthCare.gov: free help in your language', 'https://localhelp.healthcare.gov'],
          ['Poverty guidelines (HHS)', FPL_LINK],
          ['Florida: apply for Medicaid (ACCESS Florida)', 'https://www.myflorida.com/accessflorida/'],
        ]}
      />
      <NextSteps id="coverage" />
    </Screen>
  );
}
