import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { Button, Card, Muted, Pill, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { parseJSON, runAI, useAI } from '@/lib/ai';
import { addToMyMeds, listRows, niceName } from '@/lib/drug-lookup';
import Engine from '@/lib/engine';
import { success } from '@/lib/haptics';

type Label = {
  name?: string;
  strength?: string;
  form?: string;
  directions?: string;
  times_per_day?: number;
  purpose?: string;
  warnings?: string[];
  quantity?: string;
  days_supply?: string;
  refills?: string;
  plain?: string;
};

const PROMPT = `Read this photo of a medicine label, pharmacy bottle or box.
Reply with ONLY a JSON object, no other text:
{"name": generic or brand name, "strength": e.g. "20 mg", "form": e.g. "tablet",
 "directions": the directions exactly as written, "times_per_day": number or null,
 "purpose": what it is usually used for, in plain words, "warnings": [short warnings from the label],
 "quantity": e.g. "30 tablets" or null, "days_supply": e.g. "30" or null, "refills": e.g. "2" or null,
 "plain": the directions rewritten in very simple words for someone who reads at a 5th-grade level}
Use null for anything you cannot read. Do not guess a name you cannot read.`;

/** Photo of a medicine label → name, dose, directions in plain words, warnings. */
export default function LabelReader() {
  const c = useTheme();
  const ai = useAI();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [raw, setRaw] = useState('');
  const [label, setLabel] = useState<Label | null>(null);
  const [err, setErr] = useState('');
  const [added, setAdded] = useState(false);

  const read = async (p: Photo) => {
    setPhoto(p);
    setLabel(null);
    setRaw('');
    setErr('');
    setAdded(false);
    try {
      const out = await runAI([{ type: 'image', path: p.uri, base64: p.base64 }, { type: 'text', text: PROMPT }], setRaw);
      const j = parseJSON<Label>(out);
      if (j?.name) {
        setLabel(j);
        success();
      } else setErr('Couldn’t read the label clearly. Try again in good light, close up, with the words flat and in focus.');
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong.');
    }
  };

  const name = label?.name ? niceName(label.name) : '';
  const mm = name ? Engine.matchMeds(name) : null;
  const rows = name ? listRows(name) : [];
  const n = label?.times_per_day ?? 0;

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>Take a clear photo of the label on a pill bottle or medicine box. Super Health reads it and explains it in plain words.</Muted>
        <PhotoButtons onPhoto={read} label="Photograph a label" />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy && !label ? <AIAnswer text={raw ? 'Reading the label…' : ''} busy /> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}

        {label ? (
          <Card testID="label-result">
            <Text style={{ color: c.text, fontSize: 22, fontWeight: '800' }}>{name}</Text>
            <Muted>{[label.strength, label.form].filter(Boolean).join(' · ')}</Muted>
            {label.plain ? (
              <View style={{ backgroundColor: c.primarySoft, borderRadius: 10, padding: 12, gap: 4 }}>
                <Text style={{ color: c.text, fontWeight: '800' }}>How to take it</Text>
                <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{label.plain}</Text>
              </View>
            ) : null}
            {label.directions ? <Muted>Label says: “{label.directions}”</Muted> : null}
            {label.purpose ? (
              <Text style={{ color: c.text, fontSize: 15 }}>
                <Text style={{ fontWeight: '700' }}>Usually used for: </Text>
                {label.purpose}
              </Text>
            ) : null}
            {label.warnings?.length ? (
              <View style={{ gap: 2 }}>
                <Text style={{ color: c.danger, fontWeight: '800' }}>Warnings</Text>
                {label.warnings.map((w) => (
                  <Text key={w} style={{ color: c.text, fontSize: 14.5 }}>
                    • {w}
                  </Text>
                ))}
              </View>
            ) : null}
            {label.quantity || label.refills ? (
              <Muted>
                {[label.quantity && `Quantity: ${label.quantity}`, label.days_supply && `${label.days_supply}-day supply`, label.refills && `Refills: ${label.refills}`]
                  .filter(Boolean)
                  .join(' · ')}
              </Muted>
            ) : null}
            {mm?.found.length ? <Text style={{ color: c.text, fontWeight: '700' }}>In Super Health: {mm.found.map((x) => Engine.MEDS[x.k].label).join(', ')}</Text> : null}
            {rows.map((r) => (
              <View key={r[1]} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <Text style={{ color: c.text, fontSize: 14.5, flexShrink: 1 }}>{r[1]}</Text>
                <Pill kind={'r-' + r[3]} label={r[3]} />
              </View>
            ))}
            <Button
              title={added ? 'Added to My list ✓' : 'Add to my medicines'}
              onPress={async () => {
                await addToMyMeds(name);
                success();
                setAdded(true);
              }}
            />
            <Button
              title={n > 1 ? `Set ${n} daily reminders` : 'Set a daily reminder'}
              variant="ghost"
              onPress={() => router.push({ pathname: '/tools/reminders', params: { title: `Take ${name}${label.strength ? ' ' + label.strength : ''}`, repeat: 'daily' } })}
            />
            <Text style={{ color: c.textSecondary, fontSize: 12 }}>✨ Read by AI. Always follow the label and your pharmacist. Ask them if anything here doesn’t match.</Text>
          </Card>
        ) : null}
      </AIGate>
      <NextSteps id="label" />
    </Screen>
  );
}
