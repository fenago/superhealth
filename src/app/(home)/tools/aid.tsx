import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { openLink } from '@/components/rich-text';
import { Bullets, Field, Label, LetterCard, Links } from '@/components/tool-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { FPL_YEAR, fplPercent, povertyLine } from '@/lib/fpl';
import { loadHousehold, type Household } from '@/lib/household';

function tier(p: number) {
  if (p <= 200) return 'Many nonprofit hospitals give free care at your income. Ask for a 100% discount.';
  if (p <= 300) return 'Many hospitals give a large discount at your income, often 50% to 90% off.';
  if (p <= 400) return 'Some hospitals give a discount at your income. Ask, and also ask for the self-pay price.';
  return 'Your income is above most hospitals’ limits, but some count big medical bills as hardship (“medically indigent”). Ask anyway, and ask for a payment plan with no interest.';
}

/** Hospital financial assistance (charity care): estimate, steps and a request letter. */
export default function Aid() {
  const c = useTheme();
  const [h, setH] = useState<Household | null>(null);
  const [hospital, setHospital] = useState('');
  useEffect(() => {
    loadHousehold().then(setH);
  }, []);
  const inc = h ? parseFloat(h.income) : NaN;
  const p = h && !isNaN(inc) ? fplPercent(inc, h.size, h.state) : null;

  const letter = `[Your name]
[Address]
[Phone]
[Date]

${hospital || '[Hospital name]'} — Patient Financial Services

Re: Request for financial assistance
Patient account number: [Account number]
Date(s) of service: [Dates]

To whom it may concern,

I am writing to apply for financial assistance (charity care) under your hospital’s Financial Assistance Policy for the bill on the account above. My household has ${h?.size ?? '[number]'} people and our yearly income is about $${h?.income || '[amount]'}${p ? `, which is about ${p}% of the federal poverty guidelines` : ''}.

Please:
1. Send me your financial assistance application and plain-language summary, or confirm the application I have enclosed was received.
2. Place my account on hold and do not send it to collections or report it to credit bureaus while my application is reviewed.
3. Apply any discount to all related bills, including doctors who bill separately, if your policy covers them.
4. Refund any amount I have already paid above what I owe after the discount.

I understand that nonprofit hospitals must accept applications for at least 240 days after the first bill. Please reply in writing.

Thank you,
[Your name]`;

  return (
    <Screen noTopInset>
      <Muted>Most US hospitals are nonprofits and must, by law, offer financial assistance (“charity care”) to people who can’t pay. Many people qualify and never ask. You can apply even after you get the bill, and even if it went to collections.</Muted>
      {p != null ? (
        <Card style={{ borderColor: c.primary }}>
          <Text style={{ color: c.text, fontSize: 17, fontWeight: '800' }}>You’re at about {p}% of the poverty line</Text>
          <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{tier(p)}</Text>
          <Muted>
            For {h!.size} {h!.size === 1 ? 'person' : 'people'}, 200% is ${Math.round(povertyLine(h!.size, h!.state) * 2).toLocaleString()} a year ({FPL_YEAR} guidelines). Each hospital sets its own limits.
          </Muted>
        </Card>
      ) : (
        <Card>
          <Muted>Add your household size and income in the coverage screener to see an estimate here.</Muted>
          <Button title="Open the coverage screener" variant="ghost" onPress={() => router.push('/tools/coverage')} />
        </Card>
      )}
      <Card>
        <Label>Which hospital?</Label>
        <Field value={hospital} onChangeText={setHospital} placeholder="e.g. Memorial Regional Hospital" />
        <Button
          title="Find its financial assistance policy"
          variant="ghost"
          onPress={() => openLink('https://www.google.com/search?q=' + encodeURIComponent(`${hospital || 'hospital'} financial assistance policy application`))}
        />
        <Bullets
          title="How to apply"
          items={[
            'Get the application from the hospital website, the billing office or by phone. Ask for it in your language.',
            'Gather proof of income: recent pay stubs, a tax return, an unemployment or benefits letter, or a letter from whoever supports you.',
            'Fill it out, keep a copy, and send it with the letter below. Write down who you spoke with and when.',
            'Ask that the account be put on hold from collections while they decide.',
            'If you are turned down, ask why in writing and ask to appeal.',
          ]}
        />
      </Card>
      <LetterCard title="Financial assistance request" text={letter} note="Send this with the hospital’s application. Keep a copy." />
      <Button title="Decode a bill first" variant="ghost" onPress={() => router.push('/tools/bill')} />
      <Links
        links={[
          ['Dollar For: free help applying', 'https://dollarfor.org'],
          ['Find a community health center (sliding scale)', 'https://findahealthcenter.hrsa.gov'],
          ['Nonprofit hospital rules (IRS 501(r))', 'https://www.irs.gov/charities-non-profits/financial-assistance-policy-and-emergency-medical-care-policy-section-501r4'],
        ]}
      />
      <NextSteps id="aid" />
    </Screen>
  );
}
