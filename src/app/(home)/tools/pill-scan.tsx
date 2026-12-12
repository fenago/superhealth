import AsyncStorage from '@react-native-async-storage/async-storage';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { parseJSON, runAI, useAI } from '@/lib/ai';
import { addToMyMeds, niceName } from '@/lib/drug-lookup';
import { findInteractions, getLabel, type Hit } from '@/lib/fda-label';
import { success } from '@/lib/haptics';
import { drugRecalls, rxNormalize, type Recall } from '@/lib/health-apis';
import { addFacts } from '@/lib/memory';
import { loadForm } from '@/lib/profile';
import { addReminder, askPermission, supported } from '@/lib/reminders';

type Bottle = {
  name?: string;
  strength?: string;
  directions?: string;
  times_per_day?: number | null;
  hours?: number[] | null;
  quantity?: number | null;
  filled?: string | null;
  refills?: string | null;
  pharmacy?: string | null;
  plain?: string;
};

const PROMPT = `Read this photo of a pharmacy pill bottle label.
Reply with ONLY a JSON object, no other text:
{"name": medicine name as printed, "strength": e.g. "500 mg", "directions": the directions exactly as written,
 "times_per_day": number or null, "hours": suggested hours of the day to take it, 24-hour numbers like [8, 20], or null,
 "quantity": number of pills in the bottle or null, "filled": fill date as YYYY-MM-DD or null,
 "refills": refills left as written or null, "pharmacy": pharmacy name or null,
 "plain": the directions in very simple words}
Use null for anything you cannot read. Do not guess a name you cannot read.`;

const DAY = 86_400_000;

/** One photo of a pill bottle: medicine, dose, reminders, refill date, recalls and interactions. */
export default function PillScan() {
  const c = useTheme();
  const ai = useAI();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [raw, setRaw] = useState('');
  const [b, setB] = useState<Bottle | null>(null);
  const [official, setOfficial] = useState('');
  const [recalls, setRecalls] = useState<Recall[] | null>(null);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  const [saving, setSaving] = useState(false);
  const [now0] = useState(() => Date.now());

  const read = async (p: Photo) => {
    setPhoto(p);
    setB(null);
    setRaw('');
    setErr('');
    setDone('');
    setRecalls(null);
    setHits(null);
    setOfficial('');
    try {
      const out = await runAI([{ type: 'image', path: p.uri, base64: p.base64 }, { type: 'text', text: PROMPT }], setRaw);
      const j = parseJSON<Bottle>(out);
      if (!j?.name) {
        setErr('Couldn’t read the bottle clearly. Turn it so the label faces you, in good light, and try again.');
        return;
      }
      setB(j);
      success();
      check(niceName(j.name));
    } catch (e: any) {
      setErr(e?.message ?? 'Something went wrong.');
    }
  };

  /** Official name, FDA recalls and label interactions with the medicines already on file. */
  const check = async (name: string) => {
    const rx = await rxNormalize(name).catch(() => null);
    const generic = rx?.ingredients[0] ?? name;
    if (rx) setOfficial(rx.name);
    drugRecalls(generic, 3)
      .then(setRecalls)
      .catch(() => setRecalls([]));
    const f = await loadForm();
    const mine = (f?.meds ?? '')
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter((s) => s && !s.toLowerCase().includes(generic.toLowerCase().split(' ')[0]));
    if (!mine.length) return setHits([]);
    const labels = (await Promise.all([generic, ...mine.slice(0, 8)].map((m) => getLabel(m).catch(() => null)))).filter((l) => !!l);
    setHits(findInteractions(labels).filter((h) => h.a === generic || h.b === generic));
  };

  const name = b?.name ? niceName(b.name) : '';
  const perDay = b?.times_per_day || b?.hours?.length || 1;
  const hours = b?.hours?.length ? b.hours : perDay >= 3 ? [8, 14, 20] : perDay === 2 ? [8, 20] : [9];
  const filled = b?.filled ? Date.parse(b.filled) : NaN;
  const runsOut = b?.quantity ? (isNaN(filled) ? now0 : filled) + Math.floor(b.quantity / perDay) * DAY : null;

  /** The one-tap "set it all up": My list, reminders, refill tracking and memory. */
  const setUp = async () => {
    if (!b) return;
    setSaving(true);
    const parts: string[] = [];
    await addToMyMeds(name);
    parts.push('added to your medicines');
    if (supported && (await askPermission())) {
      for (const h of hours.slice(0, 4)) await addReminder({ title: `Take ${name}${b.strength ? ' ' + b.strength : ''}`, repeat: 'daily', hour: h, minute: 0 });
      parts.push(`${hours.length} daily reminder${hours.length > 1 ? 's' : ''}`);
      if (runsOut && runsOut - 5 * DAY > Date.now()) {
        const d = new Date(runsOut - 5 * DAY);
        d.setHours(10, 0, 0, 0);
        const rems = await addReminder({ title: `Refill ${name}: about 5 days left`, repeat: 'once', hour: 10, minute: 0, date: d.getTime() });
        const list = JSON.parse((await AsyncStorage.getItem('hsl-refills')) ?? '[]');
        list.push({ id: String(Date.now()), name, count: b.quantity, perDay, filled: isNaN(filled) ? Date.now() : filled, reminderId: rems[rems.length - 1]?.id });
        await AsyncStorage.setItem('hsl-refills', JSON.stringify(list));
        parts.push('a refill reminder');
      }
    }
    await addFacts([{ kind: 'med', text: `${name}${b.strength ? ' ' + b.strength : ''}${b.directions ? ': ' + b.directions : ''}` }], 'scan');
    import('@/lib/widget-sync').then((m) => m.syncWidgets()).catch(() => {});
    setSaving(false);
    setDone('Done: ' + parts.join(', ') + '.');
    success();
  };

  return (
    <Screen noTopInset>
      <AIGate>
        <Muted>Take one photo of the label on your pill bottle. Super Health reads it, sets your reminders and refill date, and checks for FDA recalls and problems with your other medicines.</Muted>
        <PhotoButtons onPhoto={read} label="Photograph the bottle" />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        {ai.busy && !b ? <AIAnswer text={raw ? 'Reading the label…' : ''} busy /> : null}
        {err ? <Muted style={{ color: c.danger }}>{err}</Muted> : null}

        {b ? (
          <Card testID="pill-result">
            <Text style={{ color: c.text, fontSize: 24, fontWeight: '700' }}>{name}</Text>
            <Muted>{[b.strength, official && official.toLowerCase() !== name.toLowerCase() ? `Official name: ${official}` : ''].filter(Boolean).join(' · ')}</Muted>
            {b.plain ? <Text style={{ color: c.text, fontSize: 17, lineHeight: 24 }}>{b.plain}</Text> : null}
            <Row label="Reminders" value={hours.map((h) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`).join(', ')} />
            {runsOut ? <Row label="Runs out about" value={new Date(runsOut).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })} /> : null}
            {b.refills ? <Row label="Refills left" value={b.refills} /> : null}
            {b.pharmacy ? <Row label="Pharmacy" value={b.pharmacy} /> : null}
            <Button title={done ? 'All set' : saving ? 'Setting up…' : 'Set it all up'} onPress={() => !saving && !done && setUp()} />
            {done ? <Text style={{ color: c.text, fontSize: 15 }}>{done}</Text> : null}
          </Card>
        ) : null}

        {b ? (
          <Card>
            <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }}>Safety checks</Text>
            {recalls === null ? <Muted>Checking FDA recalls…</Muted> : recalls.length ? null : <Muted>No FDA recalls found for this medicine.</Muted>}
            {recalls?.map((r) => (
              <View key={r.date + r.product} style={{ gap: 2 }}>
                <Text style={{ color: c.danger, fontWeight: '700' }}>
                  FDA recall {r.date} · {r.classification}
                </Text>
                <Text style={{ color: c.text, fontSize: 14 }}>{r.reason}</Text>
                <Muted>{r.firm}. Check the maker and lot number on your bottle with your pharmacist before you stop anything.</Muted>
              </View>
            ))}
            {hits === null ? <Muted>Checking against your other medicines…</Muted> : hits.length ? null : <Muted>No warnings found between this and the medicines in My list.</Muted>}
            {hits?.map((h) => (
              <View key={h.a + h.b} style={{ gap: 2 }}>
                <Text style={{ color: h.serious ? c.danger : c.text, fontWeight: '700' }}>
                  {h.a} and {h.b}
                </Text>
                <Muted>“{h.quote}”</Muted>
              </View>
            ))}
            <Text style={{ color: c.textSecondary, fontSize: 12 }}>From the FDA’s public databases. Only the medicine names are sent. Ask your pharmacist before changing how you take anything.</Text>
          </Card>
        ) : null}
      </AIGate>
      <NextSteps id="pillscan" />
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
      <Text style={{ color: c.textSecondary, fontSize: 15 }}>{label}</Text>
      <Text style={{ color: c.text, fontSize: 15, fontWeight: '600', flexShrink: 1, textAlign: 'right' }}>{value}</Text>
    </View>
  );
}
