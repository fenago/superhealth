import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { Bullets, Links } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';

const RED = [
  'Chest pain, pressure or squeezing',
  'Trouble breathing or turning blue',
  'Face drooping, arm weakness or slurred speech',
  'Fainting, confusion or hard to wake',
  'Bleeding that won’t stop',
  'Severe allergic reaction (swelling of lips or throat)',
  'Seizure',
  'Bad head injury, or any injury from a serious crash or fall',
  'Pregnant with heavy bleeding, bad belly pain or no baby movement',
  'Baby under 3 months with a fever of 100.4°F (38°C) or more',
  'Sudden worst headache of your life',
  'Thoughts of hurting yourself or someone else',
];

type Place = { id: string; name: string; cost: string; good: string[] };
const PLACES: Record<string, Place> = {
  er: { id: 'er', name: 'Emergency room', cost: '$1,000 – $3,000+', good: ['Emergencies. By law (EMTALA) an ER must check and stabilize you even if you can’t pay.'] },
  urgent: { id: 'urgent', name: 'Urgent care clinic', cost: '$100 – $250', good: ['Same-day problems that aren’t emergencies', 'Stitches, sprains, possible simple breaks, X-rays'] },
  retail: { id: 'retail', name: 'Pharmacy clinic (inside a drugstore)', cost: '$80 – $150', good: ['Minor illness, vaccines, simple tests'] },
  tele: { id: 'tele', name: 'Telehealth (video or phone visit)', cost: '$30 – $90', good: ['Rashes, colds, urinary infections, refills, mental health'] },
  chc: { id: 'chc', name: 'Community health center', cost: 'Sliding scale, often $20 – $50', good: ['Your regular doctor if you’re uninsured', 'Checkups, ongoing problems, labs, dental in many'] },
  pharm: { id: 'pharm', name: 'Ask a pharmacist', cost: 'Free', good: ['Which over-the-counter medicine to use, side effects, interactions'] },
};

const PROBLEMS: [string, string[]][] = [
  ['Cold, cough, sore throat or flu', ['tele', 'retail', 'pharm']],
  ['Fever in an adult or child over 3 months', ['tele', 'urgent', 'chc']],
  ['Cut that may need stitches', ['urgent']],
  ['Sprain, twisted ankle or possible simple break', ['urgent']],
  ['Burning when peeing', ['tele', 'retail']],
  ['Rash or skin problem', ['tele', 'chc']],
  ['Ear or eye pain, pink eye', ['retail', 'urgent', 'tele']],
  ['Vomiting or diarrhea (can keep water down)', ['tele', 'urgent']],
  ['Back pain', ['tele', 'chc']],
  ['Medicine refill or I ran out', ['tele', 'chc', 'pharm']],
  ['Feeling very anxious or depressed', ['tele', 'chc']],
  ['Checkup or ongoing problem (diabetes, blood pressure)', ['chc']],
  ['Tooth pain', ['chc']],
];

/** Where should I go? Emergencies first, then the cheapest safe place, with typical self-pay prices. */
export default function Triage() {
  const c = useTheme();
  const [red, setRed] = useState<boolean | null>(null);
  const [prob, setProb] = useState<number | null>(null);

  return (
    <Screen noTopInset>
      <Muted>The ER is the most expensive place to get care. This helps you pick the right place, and shows typical prices if you pay yourself.</Muted>
      <Card style={{ borderColor: c.danger }}>
        <Text style={{ color: c.text, fontWeight: '800', fontSize: 17 }}>First: is any of this happening?</Text>
        <Bullets items={RED} />
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Button title="Yes, call 911" variant="danger" onPress={() => Linking.openURL('tel:911')} />
          <Button title="No" variant="ghost" onPress={() => setRed(false)} testID="triage-no" />
        </View>
        <Muted>Thinking about suicide or in crisis? Call or text 988, any time, free.</Muted>
      </Card>
      {red === false ? (
        <Card>
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 16 }}>What’s going on?</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {PROBLEMS.map(([p], i) => (
              <Chip key={p} label={p} selected={prob === i} onPress={() => setProb(i)} />
            ))}
          </View>
        </Card>
      ) : null}
      {prob != null
        ? PROBLEMS[prob][1].map((id, i) => {
            const pl = PLACES[id];
            return (
              <Card key={id} style={i === 0 ? { borderColor: c.primary } : undefined}>
                <Text style={{ color: c.text, fontWeight: '800', fontSize: 16.5 }}>
                  {i === 0 ? '👍 Best choice: ' : 'Also okay: '}
                  {pl.name}
                </Text>
                <Text style={{ color: c.text, fontSize: 15 }}>
                  Typical self-pay price: <Text style={{ fontWeight: '800' }}>{pl.cost}</Text>
                </Text>
                <Bullets items={pl.good} />
              </Card>
            );
          })
        : null}
      {prob != null ? (
        <Card>
          <Bullets
            title="Go to the ER instead if"
            color={c.danger}
            items={['It gets much worse fast', 'You can’t keep fluids down or stop peeing', 'A child is very sleepy, floppy or won’t drink', 'You are worried it’s serious. Trust that feeling.']}
          />
          <Button title="Find care near me" variant="ghost" onPress={() => router.push('/tools/nearby')} />
          <Button title="Get a call script to ask the price" variant="ghost" onPress={() => router.push('/tools/call')} />
          <Muted>Prices are rough US self-pay ranges and vary a lot by place. Always ask “What is the self-pay price?” before you’re seen. This is not medical advice.</Muted>
        </Card>
      ) : null}
      <Links links={[['988 Suicide & Crisis Lifeline', 'https://988lifeline.org'], ['Poison Control: 1-800-222-1222', 'tel:18002221222']]} />
      <NextSteps id="triage" />
    </Screen>
  );
}
