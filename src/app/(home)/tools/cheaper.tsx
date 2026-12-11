import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer } from '@/components/ai-ui';
import { openLink } from '@/components/rich-text';
import { Bullets, Field, Label, Links, langLine } from '@/components/tool-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { aiReady, runAI, useAI } from '@/lib/ai';
import { hasGeneric } from '@/lib/fda-label';
import { useLang } from '@/lib/i18n';
import { loadForm } from '@/lib/profile';

type Row = { name: string; generic?: string; available?: boolean };
const slug = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Ways to pay less for each medicine: generics, discount prices, 90-day fills, assistance programs. */
export default function Cheaper() {
  const c = useTheme();
  const ai = useAI();
  const { lang } = useLang();
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [tips, setTips] = useState('');

  useFocusEffect(
    useCallback(() => {
      loadForm().then((f) => f?.meds && setText((t) => t || f.meds));
    }, []),
  );

  const go = async () => {
    const names = [...new Set(text.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean))].slice(0, 10);
    setBusy(true);
    setTips('');
    const out = await Promise.all(names.map(async (n) => ({ name: n, ...((await hasGeneric(n).catch(() => null)) ?? {}) })));
    setRows(out);
    setBusy(false);
  };

  const askAI = async () => {
    setTips('…');
    const out = await runAI(
      [
        {
          type: 'text',
          text: `For each of these US prescription medicines, list (1) whether a cheaper generic or an older, cheaper medicine in the same class usually exists that a patient could ASK their doctor about, and (2) any well-known patient assistance program. Short, plain words, one short paragraph per medicine. Never tell them to switch on their own. Medicines: ${rows.map((r) => r.name).join(', ')}.\n${langLine(lang)}`,
        },
      ],
      setTips,
    ).catch((e) => e.message);
    setTips(out);
  };

  return (
    <Screen noTopInset>
      <Muted>The same medicine can cost $10 at one pharmacy and $90 at the next. Super Health checks the FDA database for a generic and links you to discount prices.</Muted>
      <Card>
        <Label>Your medicines</Label>
        <Field value={text} onChangeText={setText} multiline placeholder="e.g. Eliquis, atorvastatin 40 mg, metformin" autoCapitalize="none" autoCorrect={false} />
        <Button title={busy ? 'Checking…' : 'Find cheaper options'} onPress={go} testID="cheap-go" />
      </Card>
      {rows.map((r) => (
        <Card key={r.name}>
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 16.5 }}>{r.name}</Text>
          {r.available === true ? <Text style={{ color: c.text }}>✅ A generic ({r.generic}) is sold in the US. Ask for the generic; it’s usually much cheaper.</Text> : null}
          {r.available === false ? <Text style={{ color: c.text }}>No generic found for {r.generic}. Look at assistance programs below.</Text> : null}
          {r.available == null ? <Muted>Not found in the FDA database. Check the spelling.</Muted> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button title="GoodRx prices" variant="ghost" onPress={() => openLink(`https://www.goodrx.com/${slug(r.generic ?? r.name)}`)} />
            <Button title="Cost Plus Drugs" variant="ghost" onPress={() => openLink('https://costplusdrugs.com/medications/')} />
            <Button title="Assistance programs" variant="ghost" onPress={() => openLink('https://medicineassistancetool.org')} />
          </View>
        </Card>
      ))}
      {rows.length && aiReady(ai) ? <Button title="Ask AI what to ask my doctor about" variant="ghost" onPress={askAI} /> : null}
      {tips ? <AIAnswer text={tips === '…' ? '' : tips} busy={ai.busy} /> : null}
      <Card>
        <Bullets
          title="Ways to pay less"
          items={[
            'Ask for the generic. Same medicine, often 80–90% cheaper.',
            'Compare cash prices. Sometimes cash with a free discount card is less than your insurance copay.',
            'Ask for a 90-day supply. It’s often cheaper per pill.',
            'Big-box stores sell many common generics for about $4 for 30 days.',
            'Community health centers can sell medicines at deep discounts (the 340B program).',
            'Drug makers run free-medicine programs for people with low income and no insurance.',
            'Ask your doctor if an older medicine in the same group would work for you.',
          ]}
        />
      </Card>
      <Links
        links={[
          ['NeedyMeds: free and low-cost medicine programs', 'https://www.needymeds.org'],
          ['Medicine Assistance Tool (PhRMA)', 'https://medicineassistancetool.org'],
          ['Source: openFDA NDC directory', 'https://open.fda.gov/apis/drug/ndc/'],
        ]}
      />
      <NextSteps id="cheaper" />
    </Screen>
  );
}
