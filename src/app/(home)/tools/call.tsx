import { useState } from 'react';
import { View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { Bullets, Field, Label, LetterCard } from '@/components/tool-ui';
import { Card, Chip, Muted, Screen } from '@/components/ui';

type Script = { id: string; label: string; make: (x: { name: string; what: string }) => string; tips: string[] };

const SCRIPTS: Script[] = [
  {
    id: 'new',
    label: 'New patient, no insurance',
    make: ({ name }) => `Hi, my name is ${name || '[your name]'}. I'm looking for a new doctor and I don't have insurance.

1. Are you taking new patients?
2. Do you have a self-pay or cash price for a visit? How much is a regular visit?
3. Do you have a sliding-scale fee based on income? What do I need to bring to prove my income?
4. If I need blood work, do you do it here, and what does it cost?
5. When is the soonest appointment?

Thank you. Can I get your name, in case I call back?`,
    tips: ['Community health centers must offer a sliding scale.', 'Write down the name of who you spoke with and the price they gave.'],
  },
  {
    id: 'price',
    label: 'Price of a test, scan or procedure',
    make: ({ name, what }) => `Hi, my name is ${name || '[your name]'}. My doctor ordered ${what || '[the test, e.g. an MRI of the knee]'} and I'll be paying myself.

1. What is your self-pay (cash) price for this? The code is [CPT code from your doctor's office].
2. Does that price include everything, like the doctor who reads it and any facility fee?
3. Is there a discount if I pay at the time of service?
4. Can you send me a written Good Faith Estimate? (Under federal law, uninsured patients have a right to one.)

Thank you.`,
    tips: ['Ask your doctor’s office for the CPT code first; it makes prices exact.', 'Prices for the same scan can vary 5–10 times between places. Call two or three.', 'If the final bill is $400 or more above the Good Faith Estimate, you can dispute it.'],
  },
  {
    id: 'aid',
    label: 'Ask a hospital for financial help',
    make: ({ name }) => `Hi, my name is ${name || '[your name]'}, and I have a bill for account [account number].

1. I'd like to apply for financial assistance or charity care. Can you send me the application?
2. Can you put my account on hold from collections while I apply?
3. What proof of income do you need?
4. If I don't qualify, do you have a self-pay discount or an interest-free payment plan?

Thank you. What is your name, and is there a reference number for this call?`,
    tips: ['You can apply up to 240 days after the first bill at nonprofit hospitals.', 'Ask for things in writing.'],
  },
  {
    id: 'plan',
    label: 'Set up a payment plan',
    make: ({ name }) => `Hi, my name is ${name || '[your name]'}, calling about account [account number].

I can't pay the full amount right now. I can pay $[amount] a month.
1. Can we set up a payment plan with no interest?
2. Will you keep the account out of collections as long as I pay on time?
3. Can you send me the agreement in writing?

Thank you.`,
    tips: ['Offer an amount you can really pay. Many hospitals accept $25–$50 a month.', 'Don’t put hospital bills on a credit card; that loses your protections.'],
  },
  {
    id: 'rx',
    label: 'Medicine price at a pharmacy',
    make: ({ name, what }) => `Hi, I'd like to check a price. The medicine is ${what || '[name, strength, how many]'}.

1. What is the cash price without insurance?
2. Is there a generic, and what does it cost?
3. Is it cheaper to get a 90-day supply?
4. Do you take discount cards like GoodRx, or have your own discount program?

Thank you.`,
    tips: ['Prices for the same medicine can be very different between pharmacies on the same street.', 'Sometimes the cash price is lower than your insurance copay. Ask both.'],
  },
  {
    id: 'sooner',
    label: 'Get a sooner appointment',
    make: ({ name }) => `Hi, my name is ${name || '[your name]'}. I have an appointment on [date], but my symptoms are [what's happening].

1. Is there anything sooner?
2. Can you put me on the cancellation list? I can come on short notice.
3. Is there a nurse I can talk to today?
4. Do you offer telehealth visits?

Thank you.`,
    tips: ['Call right when they open; that’s when cancellations show up.'],
  },
];

/** Ready-to-read phone scripts for the calls people dread. Works without the AI. */
export default function CallScript() {
  const [id, setId] = useState('new');
  const [name, setName] = useState('');
  const [what, setWhat] = useState('');
  const s = SCRIPTS.find((x) => x.id === id)!;
  return (
    <Screen noTopInset>
      <Muted>Calling a clinic, hospital or pharmacy is easier with a script. Pick a call, read it out, and write down what they say.</Muted>
      <Card>
        <Label>What’s the call about?</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {SCRIPTS.map((x) => (
            <Chip key={x.id} label={x.label} selected={id === x.id} onPress={() => setId(x.id)} />
          ))}
        </View>
        <Label>Your first name (optional)</Label>
        <Field value={name} onChangeText={setName} placeholder="e.g. Maria" />
        {id === 'price' || id === 'rx' ? (
          <>
            <Label>{id === 'rx' ? 'Which medicine?' : 'Which test or procedure?'}</Label>
            <Field value={what} onChangeText={setWhat} placeholder={id === 'rx' ? 'e.g. metformin 500 mg, 60 tablets' : 'e.g. an MRI of the knee'} />
          </>
        ) : null}
      </Card>
      <LetterCard title={`Call script: ${s.label}`} text={s.make({ name, what })} />
      <Card>
        <Bullets title="Tips" items={s.tips} />
      </Card>
      <NextSteps id="call" />
    </Screen>
  );
}
