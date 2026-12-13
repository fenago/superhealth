import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { AIAnswer } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { Bullets, Field, Label, Links, langLine } from '@/components/tool-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { aiReady, runAI, useAI } from '@/lib/ai';
import { myMeds } from '@/lib/doses';
import { findClassRisks, findInteractions, foodWarnings, getLabel, hasSedating, type ClassHit, type Hit, type Label as FdaLabel } from '@/lib/fda-label';
import { useLang } from '@/lib/i18n';
import { parseMed, splitMeds } from '@/lib/rx';

type Result = { labels: FdaLabel[]; noLabel: string[]; offline: string[]; hits: Hit[]; risks: ClassHit[]; sedating: string[] };

/** Check medicines against each other: FDA label text plus a short list of known high-risk pairs. */
export default function Interactions() {
  const c = useTheme();
  const t = useT();
  const ai = useAI();
  const { lang } = useLang();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [res, setRes] = useState<Result | null>(null);
  const [plain, setPlain] = useState('');

  useFocusEffect(
    useCallback(() => {
      // The shared medicines list (health form + health memory).
      myMeds().then((m) => m.length && setText((cur) => cur || m.join(', ')));
    }, []),
  );

  const check = async () => {
    const names = splitMeds(text).slice(0, 12);
    setErr('');
    setPlain('');
    setRes(null);
    if (names.length < 2) return setErr(t('medicine.ixTypeOne'));
    setBusy(true);
    const got = await Promise.all(names.map((n) => getLabel(n).then((l) => ({ l, off: false }), () => ({ l: null, off: true }))));
    const labels = got.map((g) => g.l).filter(Boolean) as FdaLabel[];
    // Class checks use the ingredient when we have a label, or the typed name without its dose.
    const meds = names.map((n, i) => ({ name: n, ingredient: got[i].l?.ingredient ?? parseMed(n).name }));
    const risks = findClassRisks(meds);
    // Don't repeat a label hit for a pair we already explain as a known risk.
    const hits = findInteractions(labels).filter((h) => !risks.some((r) => (r.a === h.a && r.b === h.b) || (r.a === h.b && r.b === h.a)));
    setRes({
      labels,
      noLabel: names.filter((_, i) => !got[i].l && !got[i].off),
      offline: names.filter((_, i) => got[i].off),
      hits,
      risks,
      sedating: meds.filter((m) => hasSedating([m.ingredient])).map((m) => m.name),
    });
    setBusy(false);
  };

  const explain = async () => {
    if (!res) return;
    setPlain('…');
    const out = await runAI(
      [
        {
          type: 'text',
          text: `Explain these medicine warnings in very plain words for a patient, one short paragraph per pair, and what question to ask their pharmacist. Never tell them to stop a medicine.\n${[
            ...res.risks.map((r) => `${r.a} + ${r.b}: ${t(`medicine.pair_${r.id}` as MessageKey)}`),
            ...res.hits.map((h) => `${h.a} + ${h.b}: "${h.quote}"`),
          ].join('\n')}\n${langLine(lang)}`,
        },
      ],
      setPlain,
    ).catch((e) => e.message);
    setPlain(out);
  };

  const count = res ? res.risks.length + res.hits.length : 0;
  const compared = !!res && (res.labels.length >= 2 || res.risks.length > 0);

  return (
    <Screen noTopInset>
      <Muted>{t('medicine.ixIntro')}</Muted>
      <Card>
        <Label>{t('medicine.ixLabel')}</Label>
        <Field value={text} onChangeText={setText} multiline placeholder={t('medicine.ixPlaceholder')} autoCapitalize="none" autoCorrect={false} accessibilityLabel={t('medicine.ixLabel')} />
        <Button title={busy ? t('medicine.ixBusy') : t('medicine.ixGo')} onPress={check} testID="ix-go" />
        {err ? <Muted>{err}</Muted> : null}
      </Card>
      {res ? (
        <Card testID="ix-result">
          {compared ? (
            <Text style={{ color: c.text, fontWeight: '800', fontSize: 17 }} accessibilityRole="header">
              {count ? t('medicine.ixFound', { n: count }) : t('medicine.ixNone')}
            </Text>
          ) : res.labels.length === 1 ? (
            <Text style={{ color: c.text, fontWeight: '700', fontSize: 16 }}>{t('medicine.ixOneLabel', { x: res.labels[0].query })}</Text>
          ) : null}

          {res.risks.map((r) => (
            <View key={r.id + r.a + r.b} style={{ gap: 3, borderStartWidth: 3, borderStartColor: c.danger, paddingStart: 10 }}>
              <Text style={{ color: c.danger, fontWeight: '800', fontSize: 15.5 }}>
                {r.a} + {r.b}
              </Text>
              <Text style={{ color: c.textSecondary, fontSize: 13.5 }}>{t('medicine.ixKnownRisk')}</Text>
              <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t(`medicine.pair_${r.id}` as MessageKey)}</Text>
            </View>
          ))}
          {res.hits.map((h) => (
            <View key={h.a + h.b} style={{ gap: 3, borderStartWidth: 3, borderStartColor: h.serious ? c.danger : c.accent, paddingStart: 10 }}>
              <Text style={{ color: h.serious ? c.danger : c.text, fontWeight: '800', fontSize: 15.5 }}>
                {h.a} + {h.b}
              </Text>
              <Text style={{ color: c.textSecondary, fontSize: 13.5, lineHeight: 19 }}>{t('medicine.ixFromLabel', { x: h.a, q: h.quote })}</Text>
            </View>
          ))}
          {res.sedating.length ? <Text style={{ color: c.text, fontSize: 15, lineHeight: 21 }}>{t('medicine.ixAlcohol', { list: res.sedating.join(', ') })}</Text> : null}
          {res.labels.map((l) => {
            const f = foodWarnings(l);
            return f.length ? <Bullets key={l.query} title={t('toolsb.ixFoodDrink', { x: l.query })} items={f.map((x) => x.what)} /> : null;
          })}

          {res.labels.length ? <Muted>{t('medicine.ixChecked', { list: res.labels.map((l) => l.query).join(', ') })}</Muted> : null}
          <Muted>
            {t('medicine.ixNotChecked', {
              list: [...res.noLabel.map((x) => t('medicine.ixNoLabel', { x })), t('medicine.ixNotCheckedAlways')].join('; '),
            })}
          </Muted>
          {res.offline.length ? <Muted>{t('medicine.ixOffline', { list: res.offline.join(', ') })}</Muted> : null}
          {count && aiReady(ai) ? <Button title={t('medicine.ixExplain')} variant="ghost" onPress={explain} /> : null}
          <Text style={{ color: c.text, fontSize: 15, lineHeight: 21, fontWeight: '600' }}>{t('medicine.ixPharmacist')}</Text>
        </Card>
      ) : null}
      {plain ? <AIAnswer text={plain === '…' ? '' : plain} busy={ai.busy} /> : null}
      <Links links={[[t('toolsb.ixSrcFda'), 'https://open.fda.gov/apis/drug/label/'], [t('toolsb.ixSrcDailyMed'), 'https://dailymed.nlm.nih.gov']]} />
      <NextSteps id="interactions" />
    </Screen>
  );
}
