import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer } from '@/components/ai-ui';
import { Bullets, Field, Label, Links, langLine } from '@/components/tool-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { aiReady, runAI, useAI } from '@/lib/ai';
import { findInteractions, foodWarnings, getLabel, type Hit, type Label as FdaLabel } from '@/lib/fda-label';
import { useLang } from '@/lib/i18n';
import { loadForm } from '@/lib/profile';

/** Check medicines against each other using the official FDA labels. */
export default function Interactions() {
  const c = useTheme();
  const ai = useAI();
  const { lang } = useLang();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [labels, setLabels] = useState<FdaLabel[] | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [hits, setHits] = useState<Hit[]>([]);
  const [plain, setPlain] = useState('');

  useFocusEffect(
    useCallback(() => {
      loadForm().then((f) => f?.meds && setText((t) => t || f.meds));
    }, []),
  );

  const check = async () => {
    const names = [...new Set(text.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean))].slice(0, 10);
    setErr('');
    setPlain('');
    setLabels(null);
    if (names.length < 1) return setErr('Type at least one medicine.');
    setBusy(true);
    try {
      const got = await Promise.all(names.map((n) => getLabel(n).catch(() => null)));
      const ok = got.filter(Boolean) as FdaLabel[];
      setMissing(names.filter((_, i) => !got[i]));
      setLabels(ok);
      setHits(findInteractions(ok));
    } catch (e: any) {
      setErr(e?.message ?? 'Couldn’t reach the FDA database.');
    } finally {
      setBusy(false);
    }
  };

  const explain = async () => {
    setPlain('…');
    const out = await runAI(
      [
        {
          type: 'text',
          text: `Explain these FDA label warnings in very plain words for a patient, one short paragraph per pair, and what question to ask their pharmacist. Never tell them to stop a medicine.\n${hits
            .map((h) => `${h.a} + ${h.b}: "${h.quote}"`)
            .join('\n')}\n${langLine(lang)}`,
        },
      ],
      setPlain,
    ).catch((e) => e.message);
    setPlain(out);
  };

  return (
    <Screen noTopInset>
      <Muted>Type your medicines, separated by commas. Super Health reads each one’s official FDA label and shows where one label warns about another.</Muted>
      <Card>
        <Label>Medicines</Label>
        <Field value={text} onChangeText={setText} multiline placeholder="e.g. atorvastatin, clarithromycin, lisinopril, ibuprofen" autoCapitalize="none" autoCorrect={false} />
        <Button title={busy ? 'Checking FDA labels…' : 'Check interactions'} onPress={check} testID="ix-go" />
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
      </Card>
      {labels ? (
        <Card testID="ix-result">
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 17 }}>
            {hits.length ? `${hits.length} possible interaction${hits.length > 1 ? 's' : ''} found` : 'No warnings found between these labels'}
          </Text>
          {hits.map((h) => (
            <View key={h.a + h.b} style={{ gap: 3, borderLeftWidth: 3, borderLeftColor: h.serious ? c.danger : c.accent, paddingLeft: 10 }}>
              <Text style={{ color: h.serious ? c.danger : c.text, fontWeight: '800', fontSize: 15.5 }}>
                {h.serious ? '⚠️ ' : ''}
                {h.a} + {h.b}
              </Text>
              <Text style={{ color: c.textSecondary, fontSize: 13.5, lineHeight: 19 }}>From the {h.a} label: “{h.quote}”</Text>
            </View>
          ))}
          {labels.map((l) => {
            const f = foodWarnings(l);
            return f.length ? <Bullets key={l.query} title={`${l.query}: food and drink`} items={f.map((x) => x.what)} /> : null;
          })}
          {missing.length ? <Muted>Not found in FDA labels: {missing.join(', ')}. Check the spelling, or use the generic name. Vitamins and supplements don’t have FDA drug labels.</Muted> : null}
          {hits.length && aiReady(ai) ? <Button title="Explain in plain words" variant="ghost" onPress={explain} /> : null}
          <Muted>A label mention doesn’t always mean you can’t take them together. Many are fine with a dose change or monitoring. Ask your pharmacist (it’s free) and never stop a prescription on your own.</Muted>
        </Card>
      ) : null}
      {plain ? <AIAnswer text={plain === '…' ? '' : plain} busy={ai.busy} /> : null}
      <Links links={[['Source: openFDA drug labels', 'https://open.fda.gov/apis/drug/label/'], ['DailyMed (full labels, NIH)', 'https://dailymed.nlm.nih.gov']]} />
      <NextSteps id="interactions" />
    </Screen>
  );
}
