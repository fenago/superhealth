import { useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { openLink } from '@/components/rich-text';
import { Bullets, langLine, useAIJson } from '@/components/tool-ui';
import { Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useLang } from '@/lib/i18n';
import { ANY_INPUT_LANGUAGE } from '@/lib/ai-language';
import { useT, type MessageKey } from '@/i18n';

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

const TERMS: [MessageKey, MessageKey][] = [
  ['toolsa.cardTermPremium', 'toolsa.cardTermPremiumDef'],
  ['toolsa.cardTermDeductible', 'toolsa.cardTermDeductibleDef'],
  ['toolsa.cardTermCopay', 'toolsa.cardTermCopayDef'],
  ['toolsa.cardTermCoinsurance', 'toolsa.cardTermCoinsuranceDef'],
  ['toolsa.cardTermOop', 'toolsa.cardTermOopDef'],
  ['toolsa.cardTermInNetwork', 'toolsa.cardTermInNetworkDef'],
  ['toolsa.cardTermHmo', 'toolsa.cardTermHmoDef'],
  ['toolsa.cardTermPpo', 'toolsa.cardTermPpoDef'],
  ['toolsa.cardTermEpo', 'toolsa.cardTermEpoDef'],
  ['toolsa.cardTermPriorAuth', 'toolsa.cardTermPriorAuthDef'],
];

/** Insurance card photo → what kind of plan, what things cost, who to call. */
export default function CardScreen() {
  const c = useTheme();
  const { lang } = useLang();
  const tr = useT();
  const ai = useAIJson<Plan>();
  const [photo, setPhoto] = useState<Photo | null>(null);

  const read = (p: Photo) => {
    setPhoto(p);
    ai.run(
      [
        { type: 'image', path: p.uri, base64: p.base64 },
        {
          type: 'text',
          text: `This is a photo of a US health insurance card (front or back). ${ANY_INPUT_LANGUAGE} Reply with ONLY JSON:
{"insurer":..., "plan_type": e.g. HMO, PPO, EPO, POS, Medicaid, Medicare Advantage, "plan_type_plain": one sentence on what that type means for seeing doctors,
 "network": network name if shown, "copays":[{"what": e.g. "Doctor visit","amount":"$25"}], "deductible": if shown,
 "rx": pharmacy info (BIN/PCN/group) in one line if shown, "phones":[{"what": e.g. "Member services","number":...}], "website": if shown,
 "tips":[3 short tips for using this kind of plan]}
Do NOT include the member ID number or the person's name. ${langLine(lang)}`,
        },
      ],
      (d) => !!(d.insurer || d.plan_type || d.phones?.length),
      tr('toolsa.cardReadErr'),
    );
  };

  const d = ai.data;
  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>{tr('toolsa.cardIntro')}</Muted>
        <PhotoButtons onPhoto={read} label={tr('toolsa.cardPhoto')} />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy ? <AIAnswer text={tr('toolsa.cardReading')} busy /> : null}
        {ai.err ? <Muted style={{ color: c.danger }}>{ai.err}</Muted> : null}
        {d ? (
          <Card testID="card-result">
            <Text style={{ color: c.text, fontSize: 18, fontWeight: '800' }}>{[d.insurer, d.plan_type].filter(Boolean).join(' · ')}</Text>
            {d.plan_type_plain ? <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>{d.plan_type_plain}</Text> : null}
            {d.network ? <Muted>{tr('toolsa.cardNetwork', { network: d.network })}</Muted> : null}
            {d.copays?.map((x) => (
              <View key={x.what} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ color: c.text, fontSize: 15 }}>{x.what}</Text>
                <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>{x.amount}</Text>
              </View>
            ))}
            {d.deductible ? <Text style={{ color: c.text }}>{tr('toolsa.cardDeductible', { amount: d.deductible })}</Text> : null}
            {d.rx ? <Muted>{tr('toolsa.cardPharmacy', { rx: d.rx })}</Muted> : null}
            {d.phones?.map((p) => (
              <Text key={p.number} onPress={() => openLink('tel:' + p.number.replace(/[^0-9+]/g, ''))} style={{ color: c.accent, fontWeight: '700', fontSize: 15 }}>
                📞 {p.what}: {p.number}
              </Text>
            ))}
            <Bullets title={tr('toolsa.tips')} items={d.tips} />
          </Card>
        ) : null}
      </AIGate>
      <Card>
        <Text style={{ color: c.text, fontWeight: '800', fontSize: 16 }}>{tr('toolsa.cardWordsTitle')}</Text>
        {TERMS.map(([t, m]) => (
          <Text key={t} style={{ color: c.text, fontSize: 14.5, lineHeight: 20 }}>
            <Text style={{ fontWeight: '800' }}>{tr('toolsa.cardTermLabel', { term: tr(t) })}</Text>
            {tr(m)}
          </Text>
        ))}
      </Card>
      <NextSteps id="card" />
    </Screen>
  );
}
