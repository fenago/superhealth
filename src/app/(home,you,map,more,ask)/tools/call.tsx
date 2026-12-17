import { useState } from 'react';
import { View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { Bullets, Field, Label, LetterCard } from '@/components/tool-ui';
import { Card, Chip, Muted, Screen } from '@/components/ui';
import { useT, type MessageKey, type TFn } from '@/i18n';

type Script = { id: string; label: MessageKey; make: (x: { name: string; what: string }, tr: TFn) => string; tips: MessageKey[] };

const SCRIPTS: Script[] = [
  {
    id: 'new',
    label: 'toolsa.callNewLabel',
    make: ({ name }, tr) => tr('toolsa.callNewScript', { name: name || tr('toolsa.callYourNamePh') }),
    tips: ['toolsa.callNewTip1', 'toolsa.callNewTip2'],
  },
  {
    id: 'price',
    label: 'toolsa.callPriceLabel',
    make: ({ name, what }, tr) => tr('toolsa.callPriceScript', { name: name || tr('toolsa.callYourNamePh'), what: what || tr('toolsa.callPriceWhatPh') }),
    tips: ['toolsa.callPriceTip1', 'toolsa.callPriceTip2', 'toolsa.callPriceTip3'],
  },
  {
    id: 'aid',
    label: 'toolsa.callAidLabel',
    make: ({ name }, tr) => tr('toolsa.callAidScript', { name: name || tr('toolsa.callYourNamePh') }),
    tips: ['toolsa.callAidTip1', 'toolsa.callAidTip2'],
  },
  {
    id: 'plan',
    label: 'toolsa.callPlanLabel',
    make: ({ name }, tr) => tr('toolsa.callPlanScript', { name: name || tr('toolsa.callYourNamePh') }),
    tips: ['toolsa.callPlanTip1', 'toolsa.callPlanTip2'],
  },
  {
    id: 'rx',
    label: 'toolsa.callRxLabel',
    make: ({ name, what }, tr) => tr('toolsa.callRxScript', { name: name || tr('toolsa.callYourNamePh'), what: what || tr('toolsa.callRxWhatPh') }),
    tips: ['toolsa.callRxTip1', 'toolsa.callRxTip2'],
  },
  {
    id: 'sooner',
    label: 'toolsa.callSoonerLabel',
    make: ({ name }, tr) => tr('toolsa.callSoonerScript', { name: name || tr('toolsa.callYourNamePh') }),
    tips: ['toolsa.callSoonerTip1'],
  },
];

/** Ready-to-read phone scripts for the calls people dread. Works without the AI. */
export default function CallScript() {
  const t = useT();
  const [id, setId] = useState('new');
  const [name, setName] = useState('');
  const [what, setWhat] = useState('');
  const s = SCRIPTS.find((x) => x.id === id)!;
  return (
    <Screen noTopInset>
      <Muted>{t('toolsa.callIntro')}</Muted>
      <Card>
        <Label>{t('toolsa.callAbout')}</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {SCRIPTS.map((x) => (
            <Chip key={x.id} label={t(x.label)} selected={id === x.id} onPress={() => setId(x.id)} />
          ))}
        </View>
        <Label>{t('toolsa.callFirstName')}</Label>
        <Field value={name} onChangeText={setName} placeholder={t('toolsa.callNamePlaceholder')} />
        {id === 'price' || id === 'rx' ? (
          <>
            <Label>{id === 'rx' ? t('toolsa.callWhichMedicine') : t('toolsa.callWhichTest')}</Label>
            <Field value={what} onChangeText={setWhat} placeholder={id === 'rx' ? t('toolsa.callMedicinePlaceholder') : t('toolsa.callTestPlaceholder')} />
          </>
        ) : null}
      </Card>
      <LetterCard title={t('toolsa.callScriptTitle', { label: t(s.label) })} text={s.make({ name, what }, t)} />
      <Card>
        <Bullets title={t('toolsa.tips')} items={s.tips.map((k) => t(k))} />
      </Card>
      <NextSteps id="call" />
    </Screen>
  );
}
