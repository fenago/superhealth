import { useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { openLink } from '@/components/rich-text';
import { Bullets, langLine, useAIJson } from '@/components/tool-ui';
import { Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useLang } from '@/lib/i18n';

type Plan = {
  insurer?: string;
  plan_type?: string;
  plan_type_plain?: string;
  network?: string;
  copays?: { what: string; amount: string }[];
  deductible?: string;
  rx?: string;
  phones?: { what: string; number: string }[];
  website?: string;
  tips?: string[];
};

const TERMS: [string, string][] = [
  ['Premium', 'What you pay every month to have the plan, even if you never use it.'],
  ['Deductible', 'What you pay for care each year before the plan starts paying its share. Checkups are often free before the deductible.'],
  ['Copay', 'A set price for a visit or medicine, like $30 for a doctor visit.'],
  ['Coinsurance', 'Your share as a percent, like 20% of the bill, after the deductible.'],
  ['Out-of-pocket maximum', 'The most you pay in a year. After that, the plan pays 100% for covered care.'],
  ['In-network', 'Doctors and hospitals that agreed to your plan’s prices. Out-of-network costs much more, or isn’t covered.'],
  ['HMO', 'You must use in-network doctors and usually need a referral from your main doctor to see a specialist.'],
  ['PPO', 'You can see out-of-network doctors for more money, and usually don’t need referrals.'],
  ['EPO', 'Like an HMO without referrals: in-network only.'],
  ['Prior authorization', 'The plan must approve some care or medicines first, or it won’t pay.'],
];

/** Insurance card photo → what kind of plan, what things cost, who to call. */
export default function CardScreen() {
  const c = useTheme();
  const { lang } = useLang();
  const ai = useAIJson<Plan>();
  const [photo, setPhoto] = useState<Photo | null>(null);

  const read = (p: Photo) => {
    setPhoto(p);
    ai.run(
      [
        { type: 'image', path: p.uri, base64: p.base64 },
        {
          type: 'text',
          text: `This is a photo of a US health insurance card (front or back). Reply with ONLY JSON:
{"insurer":..., "plan_type": e.g. HMO, PPO, EPO, POS, Medicaid, Medicare Advantage, "plan_type_plain": one sentence on what that type means for seeing doctors,
 "network": network name if shown, "copays":[{"what": e.g. "Doctor visit","amount":"$25"}], "deductible": if shown,
 "rx": pharmacy info (BIN/PCN/group) in one line if shown, "phones":[{"what": e.g. "Member services","number":...}], "website": if shown,
 "tips":[3 short tips for using this kind of plan]}
Do NOT include the member ID number or the person's name. ${langLine(lang)}`,
        },
      ],
      (d) => !!(d.insurer || d.plan_type || d.phones?.length),
      'Couldn’t read the card. Try the front and the back separately, close up and in good light.',
    );
  };

  const d = ai.data;
  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>Photograph your insurance card. Super Health tells you what kind of plan it is, what visits cost and who to call. Your member number is not saved.</Muted>
        <PhotoButtons onPhoto={read} label="Photograph my insurance card" />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy ? <AIAnswer text="Reading your card…" busy /> : null}
        {ai.err ? <Muted style={{ color: c.danger }}>{ai.err}</Muted> : null}
        {d ? (
          <Card testID="card-result">
            <Text style={{ color: c.text, fontSize: 18, fontWeight: '800' }}>{[d.insurer, d.plan_type].filter(Boolean).join(' · ')}</Text>
            {d.plan_type_plain ? <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>{d.plan_type_plain}</Text> : null}
            {d.network ? <Muted>Network: {d.network}</Muted> : null}
            {d.copays?.map((x) => (
              <View key={x.what} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ color: c.text, fontSize: 15 }}>{x.what}</Text>
                <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>{x.amount}</Text>
              </View>
            ))}
            {d.deductible ? <Text style={{ color: c.text }}>Deductible: {d.deductible}</Text> : null}
            {d.rx ? <Muted>Pharmacy: {d.rx}</Muted> : null}
            {d.phones?.map((p) => (
              <Text key={p.number} onPress={() => openLink('tel:' + p.number.replace(/[^0-9+]/g, ''))} style={{ color: c.accent, fontWeight: '700', fontSize: 15 }}>
                📞 {p.what}: {p.number}
              </Text>
            ))}
            <Bullets title="Tips" items={d.tips} />
          </Card>
        ) : null}
      </AIGate>
      <Card>
        <Text style={{ color: c.text, fontWeight: '800', fontSize: 16 }}>Insurance words, in plain English</Text>
        {TERMS.map(([t, m]) => (
          <Text key={t} style={{ color: c.text, fontSize: 14.5, lineHeight: 20 }}>
            <Text style={{ fontWeight: '800' }}>{t}: </Text>
            {m}
          </Text>
        ))}
      </Card>
      <NextSteps id="card" />
    </Screen>
  );
}
