import { useState } from 'react';
import { Text, View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { listContext, parseJSON, runAI, useAI } from '@/lib/ai';
import { success } from '@/lib/haptics';

type Food = { name: string; fit: 'good' | 'ok' | 'limit'; why: string };
type Plate = { foods?: Food[]; summary?: string; swaps?: string[]; tip?: string };

const FIT = { good: ['🟢', 'Good fit'], ok: ['🟡', 'Okay in small amounts'], limit: ['🔴', 'Go easy'] } as const;

/** Meal photo → what's on it, and how it fits the person's own conditions. */
export default function PlateScreen() {
  const c = useTheme();
  const ai = useAI();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [raw, setRaw] = useState('');
  const [plate, setPlate] = useState<Plate | null>(null);
  const [err, setErr] = useState('');

  const read = async (p: Photo) => {
    setPhoto(p);
    setPlate(null);
    setRaw('');
    setErr('');
    try {
      const ctx = await listContext();
      const prompt = `This is a photo of a meal. About the person:\n${ctx || 'No health details given.'}
Name each food you can see, then judge how it fits THIS person's conditions (for example salt for high blood pressure, carbs and sugar for diabetes, saturated fat for cholesterol, potassium for kidney disease, lactose if lactose intolerant).
Reply with ONLY a JSON object:
{"foods":[{"name":..., "fit":"good"|"ok"|"limit", "why": one short plain sentence}],
 "summary": two plain sentences about the whole plate for this person,
 "swaps": [up to 3 cheap, easy swaps found at any grocery store],
 "tip": one practical tip}
Do not count exact calories. Be kind, never shaming.`;
      const out = await runAI([{ type: 'image', path: p.uri, base64: p.base64 }, { type: 'text', text: prompt }], setRaw);
      const j = parseJSON<Plate>(out);
      if (j?.foods?.length) {
        setPlate(j);
        success();
      } else setErr('Couldn’t make out the food. Try again from above, in good light, with the whole plate in the photo.');
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong.');
    }
  };

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>Take a photo of your plate. Super Health names the foods and tells you how they fit the conditions on My list.</Muted>
        <PhotoButtons onPhoto={read} label="Photograph my plate" />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy && !plate ? <AIAnswer text={raw ? 'Looking at your plate…' : ''} busy /> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
        {plate ? (
          <Card testID="plate-result">
            {plate.summary ? <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{plate.summary}</Text> : null}
            {plate.foods?.map((f) => {
              const [dot, label] = FIT[f.fit] ?? FIT.ok;
              return (
                <View key={f.name} style={{ gap: 2 }}>
                  <Text style={{ color: c.text, fontWeight: '700', fontSize: 15.5 }}>
                    {dot} {f.name} <Text style={{ color: c.textSecondary, fontWeight: '400', fontSize: 13 }}>· {label}</Text>
                  </Text>
                  <Text style={{ color: c.textSecondary, fontSize: 14 }}>{f.why}</Text>
                </View>
              );
            })}
            {plate.swaps?.length ? (
              <View style={{ gap: 2 }}>
                <Text style={{ color: c.text, fontWeight: '800' }}>Easy swaps</Text>
                {plate.swaps.map((s) => (
                  <Text key={s} style={{ color: c.text, fontSize: 14.5 }}>
                    • {s}
                  </Text>
                ))}
              </View>
            ) : null}
            {plate.tip ? <Muted>Tip: {plate.tip}</Muted> : null}
            <Text style={{ color: c.textSecondary, fontSize: 12 }}>✨ AI guess from a photo. Education, not a meal plan. Ask your doctor or a dietitian about your own diet.</Text>
          </Card>
        ) : null}
      </AIGate>
      <NextSteps id="plate" />
    </Screen>
  );
}
