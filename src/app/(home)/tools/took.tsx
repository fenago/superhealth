import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { EmptyState } from '@/components/empty-state';
import { NextSteps } from '@/components/feature-ui';
import { Button, Card, H, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { parseJSON, runAI, useAI } from '@/lib/ai';
import { dosesOn, logDose, myMeds, type Dose } from '@/lib/doses';
import { success } from '@/lib/haptics';

type Look = { color?: string; shape?: string; imprint?: string | null; match?: string | null; sure?: 'high' | 'medium' | 'low'; why?: string };

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Snap the pill in your hand: the AI matches its look to your medicines and you log the dose. */
export default function TookScreen() {
  const c = useTheme();
  const ai = useAI();
  const [meds, setMeds] = useState<string[]>([]);
  const [today, setToday] = useState<Dose[]>([]);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [raw, setRaw] = useState('');
  const [look, setLook] = useState<Look | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    myMeds().then(setMeds);
    dosesOn().then(setToday);
  }, []);

  const read = async (p: Photo) => {
    setPhoto(p);
    setLook(null);
    setRaw('');
    setErr('');
    try {
      const prompt = `This photo shows a pill, usually in someone's hand.
Their medicines: ${meds.length ? meds.join(', ') : 'none listed'}.
Describe the pill (color, shape, any letters or numbers printed on it). Then say which of THEIR medicines it most likely is, using what you know about how those medicines usually look. If you are not sure, say so: never guess with high confidence.
Reply with ONLY a JSON object:
{"color":..., "shape":..., "imprint": the printed text or null, "match": one medicine from their list exactly as written, or null,
 "sure": "high"|"medium"|"low", "why": one short plain sentence}`;
      const out = await runAI([{ type: 'image', path: p.uri, base64: p.base64 }, { type: 'text', text: prompt }], setRaw);
      const j = parseJSON<Look>(out);
      if (j?.color || j?.shape) setLook(j);
      else setErr('Couldn’t see the pill. Try again with the pill on your open palm, close up, in good light.');
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong.');
    }
  };

  const log = async (med: string) => {
    setToday(await logDose(med, photo ? 'photo' : 'tap'));
    success();
    setLook(null);
    setPhoto(null);
  };

  return (
    <Screen noTopInset>
      <Card testID="took-today">
        <H level={3}>Today</H>
        {today.length ? (
          today.map((d) => (
            <Text key={d.t} style={{ color: c.text, fontSize: 15 }}>
              ✓ {d.med} at {time(d.t)}
            </Text>
          ))
        ) : (
          <EmptyState sf="pills" emoji="💊" title="Nothing logged yet today" body="Snap the pill in your hand or tap the medicine you took." />
        )}
      </Card>
      <AIGate>
        <Muted>Hold the pill in your open hand and take a photo before you swallow it. Super Health matches its color and markings to your medicines and logs the dose, so later you can check “Did I take it?”</Muted>
        {!meds.length ? <Muted>Add your medicines to My list first, so there is something to match.</Muted> : null}
        <PhotoButtons onPhoto={read} label="Photograph the pill" />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy && !look ? <AIAnswer text={raw ? 'Looking at the pill…' : ''} busy /> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}
        {look ? (
          <Card testID="took-result">
            <Text style={{ color: c.text, fontSize: 15 }}>
              {[look.color, look.shape].filter(Boolean).join(', ')}
              {look.imprint ? `, marked “${look.imprint}”` : ''}
            </Text>
            {look.match ? (
              <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>
                Looks like {look.match}
                <Text style={{ color: c.textSecondary, fontSize: 13, fontWeight: '400' }}> · {look.sure === 'high' ? 'good match' : look.sure === 'medium' ? 'likely' : 'not sure'}</Text>
              </Text>
            ) : (
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>It doesn’t clearly match one of your medicines.</Text>
            )}
            {look.why ? <Muted>{look.why}</Muted> : null}
            {look.match ? <Button title={`Log ${look.match} as taken`} onPress={() => log(look.match!)} testID="took-log" /> : null}
            {meds.filter((m) => m !== look.match).length ? (
              <View style={{ gap: 6 }}>
                <Muted>Or pick the right one:</Muted>
                {meds
                  .filter((m) => m !== look.match)
                  .map((m) => (
                    <Button key={m} title={m} variant="ghost" onPress={() => log(m)} />
                  ))}
              </View>
            ) : null}
            <Text style={{ color: c.textSecondary, fontSize: 12 }}>✨ AI guess from a photo. If a pill looks different from usual, ask your pharmacist before you take it.</Text>
          </Card>
        ) : null}
      </AIGate>
      {meds.length ? (
        <Card>
          <Muted>No photo? Tap what you just took.</Muted>
          {meds.map((m) => (
            <Button key={m} title={`I took ${m}`} variant="ghost" onPress={() => log(m)} />
          ))}
        </Card>
      ) : null}
      <NextSteps id="took" />
    </Screen>
  );
}
