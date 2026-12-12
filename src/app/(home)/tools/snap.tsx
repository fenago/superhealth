import { router } from 'expo-router';
import { useState } from 'react';
import { Image, Text, View } from 'react-native';

import { AIGate, pickPhoto, type Photo } from '@/components/ai-ui';
import { IconBadge } from '@/components/feature-ui';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Markdown } from '@/components/markdown';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { parseJSON, runAI } from '@/lib/ai';
import { getFeature } from '@/lib/features';
import { ingest } from '@/lib/graph';
import { track } from '@/lib/progress';
import { press } from '@/lib/haptics';
import { saveBloodPressure, saveGlucose, healthAvailable } from '@/lib/health';
import { addFacts, applyProfile, memoryContext } from '@/lib/memory';
import { chatSystem } from '@/lib/persona';
import { addReading, bpBand, sugarBand } from '@/lib/readings';
import type { SensorTool } from '@/lib/sensor-tools';
import { addWin, celebrate } from '@/lib/wins';

type Kind = 'pill_bottle' | 'bill' | 'lab_report' | 'insurance_card' | 'meter' | 'menu' | 'fridge' | 'plate' | 'other';
type Lab = { name?: string; value?: number | string; unit?: string };
type Snap = {
  type: Kind;
  title?: string;
  data?: {
    name?: string;
    strength?: string;
    directions?: string;
    refills?: number | string;
    provider?: string;
    total?: number | string;
    you_owe?: number | string;
    due?: string;
    labs?: Lab[];
    insurer?: string;
    plan?: string;
    plan_type?: string;
    kind?: 'bp' | 'glucose';
    sys?: number;
    dia?: number;
    pulse?: number;
    mgdl?: number;
    items?: string[];
  };
};

const KIND: Record<Kind, { emoji: string; label: string; next: string[]; ask: string }> = {
  pill_bottle: {
    emoji: '💊',
    label: 'Medicine bottle',
    next: ['interactions', 'cheaper', 'refills', 'reminders'],
    ask: 'Explain this medicine in plain words: what it is for, how to take it, common side effects to watch for, and anything to check against their other medicines and allergies. Then give the cheapest ways to get it (generic, discount cards, $4 lists, mail order).',
  },
  bill: {
    emoji: '🧾',
    label: 'Medical bill',
    next: ['bill', 'aid', 'call', 'appeal'],
    ask: 'Explain this bill in plain words. Point out anything that looks worth questioning, and lay out step by step how to pay less: ask for an itemized bill, financial assistance (charity care) based on their household and income if known, a cash or prompt-pay discount, and a payment plan. Include a short script for the phone call.',
  },
  lab_report: {
    emoji: '🧪',
    label: 'Lab report',
    next: ['labphoto', 'insights', 'report'],
    ask: 'Explain each result in plain words, which ones are in or out of the usual range, and what they could mean for this person. Give 3 questions to ask their doctor. No diagnosis.',
  },
  insurance_card: {
    emoji: '🪪',
    label: 'Insurance card',
    next: ['card', 'call', 'nearby'],
    ask: 'Explain what this card says: the plan type, what the copays mean, which number to call for what, and how to find in-network care. Keep it short.',
  },
  meter: {
    emoji: '🩺',
    label: 'Meter reading',
    next: ['meter', 'health', 'report'],
    ask: 'Explain this reading in plain words against the usual ranges, compare it with any earlier readings you can see, and give one small thing to do today. Say clearly when to call a doctor or 911.',
  },
  menu: {
    emoji: '🍽️',
    label: 'Menu',
    next: ['plate', 'chat'],
    ask: 'Pick the 3 best choices on this menu for this person’s health and goals, and 2 to skip, with one line each on why. Add one easy swap to ask the server for.',
  },
  fridge: {
    emoji: '🥕',
    label: 'Fridge or pantry',
    next: ['plate', 'chat'],
    ask: 'Suggest 3 cheap, healthy meals they can make from what is here, fitting their health and goals. Each with a 3-step recipe. Then one item worth adding next time they shop.',
  },
  plate: {
    emoji: '🥗',
    label: 'Plate of food',
    next: ['plate', 'chat'],
    ask: 'Give friendly feedback on this plate for this person’s health and goals: what is great, a rough idea of portions, and one easy swap. No calorie shaming.',
  },
  other: {
    emoji: '✨',
    label: 'Photo',
    next: ['explain', 'chat'],
    ask: 'Explain what this is and how it might matter for this person’s health or money, in plain words.',
  },
};

// Lab names → the health form's lab ids.
const LAB_MAP: [RegExp, string][] = [
  [/a1c|hemoglobin a|glycated/i, 'a1c'],
  [/^(fasting )?glucose|blood sugar/i, 'glu'],
  [/\bldl/i, 'ldl'],
  [/\bhdl/i, 'hdl'],
  [/triglyc/i, 'tg'],
  [/apo ?b|apolipoprotein b/i, 'apob'],
  [/lp\(?a\)?|lipoprotein ?\(?a/i, 'lpa'],
  [/c.?reactive|crp/i, 'crp'],
  [/testosterone/i, 'tt'],
  [/\bpsa|prostate/i, 'psa'],
  [/vitamin d|25.?oh/i, 'vitd'],
  [/egfr|glomerular/i, 'egfr'],
];

const READ_PROMPT = `Look at this photo. Decide what it is and read what matters. Reply with ONLY JSON:
{"type": "pill_bottle"|"bill"|"lab_report"|"insurance_card"|"meter"|"menu"|"fridge"|"plate"|"other",
 "title": "a short name for what this is, like 'Metformin 500 mg' or 'Hospital bill from St. Mary's'",
 "data": {
   pill_bottle: "name", "strength", "directions", "refills"
   bill: "provider", "total" (number), "you_owe" (number), "due"
   lab_report: "labs": [{"name","value" (number),"unit"}]
   insurance_card: "insurer", "plan", "plan_type" (HMO/PPO/Medicaid/Medicare…) — never copy member or group ID numbers
   meter: "kind" ("bp" or "glucose"), "sys", "dia", "pulse", "mgdl" (mmol/L × 18)
   menu, fridge, plate: "items": [up to 15 short names]
 }}
Only include fields you can actually read. Never guess a number.`;

const num = (v: unknown) => {
  const n = parseFloat(String(v ?? '').replace(/[$,]/g, ''));
  return isNaN(n) ? undefined : n;
};

/** Do the job for each kind of photo: save what matters and say what was done. */
async function act(s: Snap): Promise<string[]> {
  const d = s.data ?? {};
  const did: string[] = [];
  if (s.type === 'pill_bottle' && d.name) {
    await applyProfile({ meds: [d.strength ? `${d.name} ${d.strength}` : d.name] });
    await addFacts([{ kind: 'med', text: [d.name, d.strength, d.directions].filter(Boolean).join(' · ') }], 'scan');
    did.push(`Added ${d.name} to your medicines`);
  } else if (s.type === 'bill') {
    const owe = num(d.you_owe) ?? num(d.total);
    if (owe) {
      await addFacts([{ kind: 'money', text: `Bill from ${d.provider ?? 'a provider'}: $${owe.toLocaleString('en-US')}${d.due ? `, due ${d.due}` : ''}` }], 'scan');
      did.push('Saved this bill to your money worries so the helper can follow up');
    }
  } else if (s.type === 'lab_report') {
    const labs: Record<string, number> = {};
    for (const l of d.labs ?? []) {
      const v = num(l.value);
      const hit = LAB_MAP.find(([re]) => re.test(l.name ?? ''));
      if (hit && v != null && !(hit[1] in labs)) labs[hit[1]] = v;
    }
    if (Object.keys(labs).length) {
      await applyProfile({ labs });
      did.push(`Saved ${Object.keys(labs).length} lab result${Object.keys(labs).length > 1 ? 's' : ''} to your health form`);
    }
  } else if (s.type === 'insurance_card' && (d.insurer || d.plan)) {
    await addFacts([{ kind: 'insurance', text: [d.insurer, d.plan, d.plan_type].filter(Boolean).join(' · ') }], 'scan');
    did.push('Saved your plan (not your member ID) to your health memory');
  } else if (s.type === 'meter') {
    const now = new Date();
    if (d.kind === 'bp' && d.sys && d.dia) {
      await addReading({ t: now.getTime(), kind: 'bp', sys: d.sys, dia: d.dia, pulse: d.pulse });
      const h = healthAvailable() && (await saveBloodPressure(d.sys, d.dia, now).catch(() => false));
      did.push(`Saved blood pressure ${d.sys}/${d.dia}${h ? ' here and to Apple Health' : ''} (${bpBand(d.sys, d.dia).label})`);
      if (bpBand(d.sys, d.dia).level === 0) await addWin(`Blood pressure ${d.sys}/${d.dia} is in the healthy range`, { emoji: '❤️' });
    } else if (d.kind === 'glucose' && d.mgdl) {
      await addReading({ t: now.getTime(), kind: 'glucose', mgdl: d.mgdl });
      const h = healthAvailable() && (await saveGlucose(d.mgdl, now).catch(() => false));
      did.push(`Saved blood sugar ${Math.round(d.mgdl)} mg/dL${h ? ' here and to Apple Health' : ''} (${sugarBand(d.mgdl, false).label})`);
    }
  }
  return did;
}

/** One camera for everything: point it at a pill bottle, bill, lab report, insurance card, meter, menu, fridge or plate. */
export default function MagicSnap() {
  const c = useTheme();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [stage, setStage] = useState<'idle' | 'reading' | 'explaining' | 'done' | 'error'>('idle');
  const [snap, setSnap] = useState<Snap | null>(null);
  const [did, setDid] = useState<string[]>([]);
  const [answer, setAnswer] = useState('');
  const [checked, setChecked] = useState<string[]>([]);

  const go = async (from: 'camera' | 'library') => {
    press();
    const p = await pickPhoto(from);
    if (!p) return;
    setPhoto(p);
    setSnap(null);
    setDid([]);
    setAnswer('');
    setChecked([]);
    setStage('reading');
    try {
      const raw = await runAI(
        [
          { type: 'image', path: p.uri, base64: p.base64 },
          { type: 'text', text: READ_PROMPT },
        ],
        undefined,
        undefined,
        undefined,
        { tools: false },
      );
      const s = parseJSON<Snap>(raw);
      if (!s?.type || !KIND[s.type]) throw new Error('unreadable');
      setSnap(s);
      const done = await act(s);
      setDid(done);
      setStage('explaining');
      const mem = await memoryContext();
      const onTool = (t: SensorTool) => setChecked((x) => (x.includes(t.label) ? x : [...x, t.label]));
      const out = await runAI(
        [
          {
            type: 'text',
            text: `${mem}\n\nThey just took a photo of a ${KIND[s.type].label.toLowerCase()}. Here is what was read from it:\n${JSON.stringify(s)}\n${done.length ? `The app already did this for them: ${done.join('; ')}.\n` : ''}\n${KIND[s.type].ask}\nUse their health memory. Check your functions (medicines, readings, coverage, location) when it helps. Keep it short, warm and practical.`,
          },
        ],
        (so) => setAnswer(so),
        undefined,
        chatSystem(),
        { tools: true, onTool },
      );
      setAnswer(out);
      setStage('done');
      track('snap');
      if (s.type === 'bill') track('bill');
      ingest(`${s.title ?? KIND[s.type].label}: ${JSON.stringify(s.data ?? {})}\n\n${out.slice(0, 1500)}`, 'Magic Snap', s.title ?? KIND[s.type].label);
      celebrate(done.length ? 'Done! Saved and explained' : 'Here’s what I found', KIND[s.type].emoji);
    } catch {
      setStage('error');
    }
  };

  const k = snap ? KIND[snap.type] : null;
  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          ✨ Magic Snap
        </Text>
        <Muted style={{ fontSize: 15.5 }}>
          Point your camera at anything health-related. Super Health figures out what it is, saves what matters and tells you what to do next.
        </Muted>
      </FadeIn>
      <AIGate>
        <GlassCard gap={12} tint="primary">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
            {(['pill_bottle', 'bill', 'lab_report', 'insurance_card', 'meter', 'menu', 'fridge', 'plate'] as Kind[]).map((x) => (
              <View key={x} style={{ alignItems: 'center', width: 72 }}>
                <Text style={{ fontSize: 26 }}>{KIND[x].emoji}</Text>
                <Text style={[Type.caption1, { color: c.textSecondary, textAlign: 'center' }]}>{KIND[x].label}</Text>
              </View>
            ))}
          </View>
          <GlassButton testID="snap-camera" title="Take a photo" icon="camera.fill" size="lg" onPress={() => go('camera')} disabled={stage === 'reading' || stage === 'explaining'} />
          <GlassButton testID="snap-library" title="Choose a photo" variant="glass" icon="photo" onPress={() => go('library')} disabled={stage === 'reading' || stage === 'explaining'} />
        </GlassCard>

        {photo ? <Image source={{ uri: photo.uri }} style={{ width: '100%', height: 220, borderRadius: Radius.md }} resizeMode="cover" accessibilityIgnoresInvertColors /> : null}

        {stage === 'reading' ? (
          <GlassCard>
            <Text style={[Type.headline, { color: c.text }]}>👀 Looking at your photo…</Text>
          </GlassCard>
        ) : null}
        {stage === 'error' ? (
          <GlassCard tint="danger">
            <Text style={[Type.headline, { color: c.text }]}>I couldn’t read that one</Text>
            <Muted>Try again closer up, straight on, in good light and without glare.</Muted>
          </GlassCard>
        ) : null}

        {snap && k ? (
          <GlassCard gap={10}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <IconBadge emoji={k.emoji} tint="primary" size={44} />
              <View style={{ flex: 1 }}>
                <Text style={[Type.caption1, { color: c.textSecondary }]}>{k.label.toUpperCase()}</Text>
                <Text style={[Type.headline, { color: c.text }]}>{snap.title ?? k.label}</Text>
              </View>
            </View>
            {did.length ? (
              <View style={{ gap: 4 }}>
                <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>Here’s what I did</Text>
                {did.map((x) => (
                  <Text key={x} style={[Type.subheadline, { color: c.text }]}>
                    ✓ {x}
                  </Text>
                ))}
              </View>
            ) : null}
            {checked.length ? <Muted style={{ fontSize: 13 }}>Checked {checked.join(' · ')}</Muted> : null}
            {stage === 'explaining' && !answer ? <Muted>Thinking it through for you…</Muted> : null}
            {answer ? <Markdown text={answer} busy={stage === 'explaining'} /> : null}
            {stage === 'done' ? (
              <View style={{ gap: 8 }}>
                <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>Go further</Text>
                {k.next
                  .map((id) => getFeature(id))
                  .filter((f) => !!f)
                  .map((f) => (
                    <GlassButton key={f!.id} title={`${f!.icon} ${f!.title}`} variant="glass" onPress={() => router.push(f!.route as never)} />
                  ))}
                {snap.type === 'bill' ? (
                  <GlassButton title="💰 I saved money on this — log it" variant="human" onPress={() => router.push('/tools/wins' as never)} />
                ) : null}
                <Muted style={{ fontSize: 12 }}>✨ AI-generated · education, not medical advice</Muted>
              </View>
            ) : null}
          </GlassCard>
        ) : null}
      </AIGate>
    </Screen>
  );
}
