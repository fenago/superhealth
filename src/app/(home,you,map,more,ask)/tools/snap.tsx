import { router } from 'expo-router';
import { useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';

import { AIGate, pickPhoto, type Photo } from '@/components/ai-ui';
import { IconBadge } from '@/components/feature-ui';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Markdown } from '@/components/markdown';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { parseJSON, runAI } from '@/lib/ai';
import { getFeature } from '@/lib/features';
import { openDocument } from '@/lib/open-document';
import { ingest } from '@/lib/graph';
import { track } from '@/lib/progress';
import { press } from '@/lib/haptics';
import { saveBloodPressure, saveGlucose, healthAvailable } from '@/lib/health';
import { healthName } from '@/lib/platform-words';
import { doneFromWords, rxFromText } from '@/lib/dental-eye';
import { saveDentalEyeVisit } from '@/lib/dental-eye-store';
import { addFacts, applyProfile, memoryContext } from '@/lib/memory';
import { bottleFound } from '@/lib/found-plan';
import { saveFound } from '@/lib/you';
import { activeId } from '@/lib/people';
import { cleanMedName } from '@/lib/med-name';
import { chatSystem } from '@/lib/persona';
import { addReading, bpBand, sugarBand } from '@/lib/readings';
import type { SensorTool } from '@/lib/sensor-tools';
import { addWin, celebrate } from '@/lib/wins';
import { ANY_INPUT_LANGUAGE } from '@/lib/ai-language';
import { translate, useT, type MessageKey, type Vars } from '@/i18n';

type Kind = 'pill_bottle' | 'bill' | 'lab_report' | 'insurance_card' | 'meter' | 'eye_rx' | 'dental' | 'menu' | 'fridge' | 'plate' | 'other';
type Lab = { name?: string; value?: number | string; unit?: string };
type Snap = {
  type: Kind;
  title?: string;
  data?: {
    name?: string;
    strength?: string;
    directions?: string;
    refills?: number | string;
    patient?: string;
    /** pill_bottle: the doctor and the pharmacy as printed on the label. */
    prescriber?: string;
    pharmacy?: string;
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
    /** eye_rx: "glasses" or "contacts", each eye as printed ("-2.25 -0.50 x 180"), the exam date. */
    rx_kind?: 'glasses' | 'contacts';
    right?: string;
    left?: string;
    /** eye_rx and dental: the visit date as printed (YYYY-MM-DD), the office or doctor, what was done in words and CDT codes. */
    date?: string;
    office?: string;
    done?: string;
    codes?: string[];
  };
};

const KIND: Record<Kind, { emoji: string; label: string; labelKey: MessageKey; next: string[]; ask: string }> = {
  pill_bottle: {
    emoji: '💊',
    label: 'Medicine bottle',
    labelKey: 'toolsc.snapKindPill',
    next: ['interactions', 'cheaper', 'refills', 'reminders'],
    ask: 'Explain this medicine in plain words: what it is for, how to take it, common side effects to watch for, and anything to check against their other medicines and allergies. Then give the cheapest ways to get it (generic, discount cards, $4 lists, mail order).',
  },
  bill: {
    emoji: '🧾',
    label: 'Medical bill',
    labelKey: 'toolsc.snapKindBill',
    next: ['bill', 'aid', 'call', 'appeal'],
    ask: 'Explain this bill in plain words. Point out anything that looks worth questioning, and lay out step by step how to pay less: ask for an itemized bill, financial assistance (charity care) based on their household and income if known, a cash or prompt-pay discount, and a payment plan. Include a short script for the phone call.',
  },
  lab_report: {
    emoji: '🧪',
    label: 'Lab report',
    labelKey: 'toolsc.snapKindLab',
    next: ['labphoto', 'labresults', 'insights'],
    ask: 'Explain each result in plain words, which ones are in or out of the usual range, and what they could mean for this person. Give 3 questions to ask their doctor. No diagnosis.',
  },
  insurance_card: {
    emoji: '🪪',
    label: 'Insurance card',
    labelKey: 'toolsc.snapKindCard',
    next: ['card', 'call', 'nearby'],
    ask: 'Explain what this card says: the plan type, what the copays mean, which number to call for what, and how to find in-network care. Keep it short.',
  },
  meter: {
    emoji: '🩺',
    label: 'Meter reading',
    labelKey: 'toolsc.snapKindMeter',
    next: ['meter', 'health', 'report'],
    ask: 'Explain this reading in plain words against the usual ranges, compare it with any earlier readings you can see, and give one small thing to do today. Say clearly when to call a doctor or 911.',
  },
  eye_rx: {
    emoji: '👓',
    label: 'Glasses or contacts prescription',
    labelKey: 'teeth.snapEye',
    next: ['chat'],
    ask: 'Explain this glasses or contact lens prescription in plain words: what each number means for each eye (nearsighted or farsighted, astigmatism, reading add), and where to buy glasses or contacts for less with this prescription. No diagnosis.',
  },
  dental: {
    emoji: '🦷',
    label: 'Dental visit paper',
    labelKey: 'teeth.snapDental',
    next: ['chat'],
    ask: 'Explain in plain words what was done at this dental visit or what this estimate is for, what each item usually means, and how to pay less (dental schools, community health centers, a cash discount, a payment plan, asking which work can wait safely). No diagnosis.',
  },
  menu: {
    emoji: '🍽️',
    label: 'Menu',
    labelKey: 'toolsc.snapKindMenu',
    next: ['plate', 'chat'],
    ask: 'Pick the 3 best choices on this menu for this person’s health and goals, and 2 to skip, with one line each on why. Add one easy swap to ask the server for.',
  },
  fridge: {
    emoji: '🥕',
    label: 'Fridge or pantry',
    labelKey: 'toolsc.snapKindFridge',
    next: ['plate', 'chat'],
    ask: 'Suggest 3 cheap, healthy meals they can make from what is here, fitting their health and goals. Each with a 3-step recipe. Then one item worth adding next time they shop.',
  },
  plate: {
    emoji: '🥗',
    label: 'Plate of food',
    labelKey: 'toolsc.snapKindPlate',
    next: ['plate', 'chat'],
    ask: 'Give friendly feedback on this plate for this person’s health and goals: what is great, a rough idea of portions, and one easy swap. No calorie shaming.',
  },
  other: {
    emoji: '✨',
    label: 'Photo',
    labelKey: 'toolsc.snapKindOther',
    next: ['explain', 'chat'],
    ask: 'Explain what this is and how it might matter for this person’s health or money, in plain words.',
  },
};

const READ_PROMPT = `Look at this photo. Decide what it is and read what matters. ${ANY_INPUT_LANGUAGE} Reply with ONLY JSON:
{"type": "pill_bottle"|"bill"|"lab_report"|"insurance_card"|"meter"|"eye_rx"|"dental"|"menu"|"fridge"|"plate"|"other",
 "title": "a short name for what this is, like 'Metformin 500 mg' or 'Hospital bill from St. Mary's'",
 "data": {
   pill_bottle: "name" (the medicine only, never the patient's name), "strength", "directions", "refills", "patient" (the patient's name as printed), "prescriber" (the doctor's name as printed), "pharmacy" (the pharmacy's name as printed)
   bill: "provider", "total" (number), "you_owe" (number), "due"
   lab_report: nothing more (another screen reads it)
   insurance_card: "insurer", "plan", "plan_type" (HMO/PPO/Medicaid/Medicare…) — never copy member or group ID numbers
   meter: "kind" ("bp" or "glucose"), "sys", "dia", "pulse", "mgdl" (mmol/L × 18)
   eye_rx (a glasses or contact lens prescription): "rx_kind" ("glasses" or "contacts"), "right" and "left" exactly as printed for OD and OS (like "-2.25 -0.50 x 180 add +2.00"), "date" (YYYY-MM-DD), "office"
   dental (a dental receipt, statement, estimate or visit summary): "date" (YYYY-MM-DD of the visit), "office", "done" (the work listed, in a few words), "codes" (every CDT code printed, like "D1110")
   menu, fridge, plate: "items": [up to 15 short names]
 }}
Only include fields you can actually read. Never guess a number.`;

const num = (v: unknown) => {
  const n = parseFloat(String(v ?? '').replace(/[$,]/g, ''));
  return isNaN(n) ? undefined : n;
};

type Did = { key: MessageKey; vars?: Vars };

/** Do the job for each kind of photo: save what matters and say what was done. */
async function act(s: Snap): Promise<Did[]> {
  const d = s.data ?? {};
  const did: Did[] = [];
  if (s.type === 'pill_bottle' && d.name) {
    // Labels print the patient's name next to the drug ("ROSUVASTATIN LEE"): it is never part of the name.
    const name = cleanMedName(String(d.name), d.patient ? [String(d.patient)] : []);
    const withStrength = d.strength ? `${name} ${d.strength}` : name;
    await applyProfile({ meds: [withStrength] });
    // "Name 40 mg: directions" (the colon splits the directions off when it is saved).
    await addFacts([{ kind: 'med', text: d.directions ? `${withStrength}: ${d.directions}` : withStrength }], 'scan');
    // The label's doctor and pharmacy: saved as contacts and linked to the medicine ("prescribed by", "filled at").
    if (d.prescriber || d.pharmacy)
      await saveFound(activeId(), bottleFound({ drug: name, strength: d.strength, directions: d.directions, prescriber: d.prescriber, pharmacy: d.pharmacy }), {
        source: 'photo',
        ref: 'snap',
        label: 'Pill bottle photo',
        insurance: (n) => n ?? '',
      }).catch((e) => console.warn('snap contacts failed', e));
    did.push({ key: 'toolsc.snapDidMed', vars: { name } });
  } else if (s.type === 'bill') {
    const owe = num(d.you_owe) ?? num(d.total);
    if (owe) {
      await addFacts([{ kind: 'money', text: `Bill from ${d.provider ?? 'a provider'}: $${owe.toLocaleString('en-US')}${d.due ? `, due ${d.due}` : ''}` }], 'scan');
      did.push({ key: 'toolsc.snapDidBill' });
    }
  } else if (s.type === 'insurance_card' && (d.insurer || d.plan)) {
    await addFacts([{ kind: 'insurance', text: [d.insurer, d.plan, d.plan_type].filter(Boolean).join(' · ') }], 'scan');
    did.push({ key: 'toolsc.snapDidPlan' });
  } else if (s.type === 'meter') {
    const now = new Date();
    if (d.kind === 'bp' && d.sys && d.dia) {
      await addReading({ t: now.getTime(), kind: 'bp', sys: d.sys, dia: d.dia, pulse: d.pulse });
      const h = healthAvailable() && (await saveBloodPressure(d.sys, d.dia, now).catch(() => false));
      did.push({ key: h ? 'toolsc.snapDidBpHealth' : 'toolsc.snapDidBp', vars: { sys: d.sys, dia: d.dia, band: bpBand(d.sys, d.dia).label } });
      if (bpBand(d.sys, d.dia).level === 0) await addWin(`Blood pressure ${d.sys}/${d.dia} is in the healthy range`, { emoji: '❤️' });
    } else if (d.kind === 'glucose' && d.mgdl) {
      await addReading({ t: now.getTime(), kind: 'glucose', mgdl: d.mgdl });
      const h = healthAvailable() && (await saveGlucose(d.mgdl, now).catch(() => false));
      did.push({ key: h ? 'toolsc.snapDidSugarHealth' : 'toolsc.snapDidSugar', vars: { mgdl: Math.round(d.mgdl), band: sugarBand(d.mgdl, false).label } });
    }
  } else if (s.type === 'eye_rx' || s.type === 'dental') {
    // Teeth and eyes go to the health graph as a visit, its work and the prescription (dental-eye.ts).
    const area = s.type === 'dental' ? 'dental' : 'eye';
    const on = d.date && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && d.date <= new Date().toISOString().slice(0, 10) ? d.date : new Date().toISOString().slice(0, 10);
    const words = [d.done, ...(d.codes ?? [])].filter(Boolean).join(' ');
    const done = doneFromWords(area, words);
    if (area === 'eye') done.push(d.rx_kind === 'contacts' ? 'contacts_rx' : 'glasses_rx');
    const rx = area === 'eye' ? rxFromText(`OD ${d.right ?? ''} OS ${d.left ?? ''}`) : {};
    const res = await saveDentalEyeVisit(activeId(), {
      area,
      on,
      done: [...new Set(done)],
      doctor: d.office,
      rx: area === 'eye' && (rx.right || rx.left) ? { kind: d.rx_kind === 'contacts' ? 'contacts' : 'glasses', ...rx } : undefined,
    });
    if (res.visit) did.push({ key: area === 'dental' ? 'teeth.snapDidDental' : 'teeth.snapDidEye', vars: { date: on, count: res.readings } });
  }
  return did;
}

/** One camera for everything: point it at a pill bottle, bill, lab report, insurance card, meter, menu, fridge or plate. */
export default function MagicSnap() {
  const c = useTheme();
  const t = useT();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [stage, setStage] = useState<'idle' | 'reading' | 'explaining' | 'done' | 'error'>('idle');
  const [snap, setSnap] = useState<Snap | null>(null);
  const [did, setDid] = useState<Did[]>([]);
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
      // A lab report goes to the lab importer, which reads and saves every result (and takes more pages).
      if (s.type === 'lab_report') {
        setStage('idle');
        router.push({ pathname: '/tools/lab-photo', params: { photo: p.uri } } as never);
        return;
      }
      setSnap(s);
      const done = await act(s);
      setDid(done);
      setStage('explaining');
      const mem = await memoryContext();
      const onTool = (st: SensorTool) => setChecked((x) => (x.includes(st.label) ? x : [...x, st.label]));
      const out = await runAI(
        [
          {
            type: 'text',
            text: `${mem}\n\nThey just took a photo of a ${KIND[s.type].label.toLowerCase()}. Here is what was read from it:\n${JSON.stringify(s)}\n${done.length ? `The app already did this for them: ${done.map((x) => translate(x.key, 'en', x.vars)).join('; ')}.\n` : ''}\n${KIND[s.type].ask}\nUse their health memory. Check your functions (medicines, readings, coverage, location) when it helps. Keep it short, warm and practical.`,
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
      celebrate(done.length ? t('toolsc.snapCelebrateDone') : t('toolsc.snapCelebrateFound'), KIND[s.type].emoji);
    } catch {
      setStage('error');
    }
  };

  const k = snap ? KIND[snap.type] : null;
  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('toolsc.snapTitle')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>
          {t('toolsc.snapIntro')}
        </Muted>
      </FadeIn>
      <AIGate>
        <GlassCard gap={12} tint="primary">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
            {(['pill_bottle', 'bill', 'lab_report', 'insurance_card', 'meter', 'eye_rx', 'dental', 'menu', 'fridge', 'plate'] as Kind[]).map((x) => (
              <View key={x} style={{ alignItems: 'center', width: 72 }}>
                <Text style={{ fontSize: 26 }}>{KIND[x].emoji}</Text>
                <Text style={[Type.caption1, { color: c.textSecondary, textAlign: 'center' }]}>{t(KIND[x].labelKey)}</Text>
              </View>
            ))}
          </View>
          <GlassButton testID="snap-camera" title={t('toolsc.snapTake')} icon="camera.fill" size="lg" onPress={() => go('camera')} disabled={stage === 'reading' || stage === 'explaining'} />
          <GlassButton testID="snap-library" title={t('toolsc.snapChoose')} variant="glass" icon="photo" onPress={() => go('library')} disabled={stage === 'reading' || stage === 'explaining'} />
        </GlassCard>

        {photo ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('share.docOpen')} accessibilityHint={t('share.docOpenHint')} onPress={() => openDocument({ uri: photo.uri, mime: 'image/jpeg' })}>
            <Image source={{ uri: photo.uri }} style={{ width: '100%', height: 220, borderRadius: Radius.md }} resizeMode="cover" accessibilityIgnoresInvertColors />
          </Pressable>
        ) : null}

        {stage === 'reading' ? (
          <GlassCard>
            <Text style={[Type.headline, { color: c.text }]}>{t('toolsc.snapLooking')}</Text>
          </GlassCard>
        ) : null}
        {stage === 'error' ? (
          <GlassCard tint="danger">
            <Text style={[Type.headline, { color: c.text }]}>{t('toolsc.snapErrTitle')}</Text>
            <Muted>{t('toolsc.snapErrBody')}</Muted>
          </GlassCard>
        ) : null}

        {snap && k ? (
          <GlassCard gap={10}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <IconBadge emoji={k.emoji} tint="primary" size={44} />
              <View style={{ flex: 1 }}>
                <Text style={[Type.caption1, { color: c.textSecondary }]}>{t(k.labelKey).toUpperCase()}</Text>
                <Text style={[Type.headline, { color: c.text }]}>{snap.title ?? t(k.labelKey)}</Text>
              </View>
            </View>
            {did.length ? (
              <View style={{ gap: 4 }}>
                <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t('toolsc.snapDidTitle')}</Text>
                {did.map((x, i) => (
                  <Text key={i} style={[Type.subheadline, { color: c.text }]}>
                    ✓ {t(x.key, x.vars)}
                  </Text>
                ))}
              </View>
            ) : null}
            {checked.length ? <Muted style={{ fontSize: 13 }}>{t('toolsc.snapChecked', { list: checked.join(' · ') })}</Muted> : null}
            {stage === 'explaining' && !answer ? <Muted>{t('toolsc.snapThinking')}</Muted> : null}
            {answer ? <Markdown text={answer} busy={stage === 'explaining'} /> : null}
            {stage === 'done' ? (
              <View style={{ gap: 8 }}>
                <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{t('toolsc.snapGoFurther')}</Text>
                {k.next
                  .map((id) => getFeature(id))
                  .filter((f) => !!f)
                  .map((f) => (
                    <GlassButton key={f!.id} title={`${f!.icon} ${f!.title}`} variant="glass" onPress={() => router.push(f!.route as never)} />
                  ))}
                {snap.type === 'bill' ? (
                  <GlassButton title={t('toolsc.snapSavedMoney')} variant="human" onPress={() => router.push('/tools/wins' as never)} />
                ) : null}
                <Muted style={{ fontSize: 12 }}>{t('toolsc.snapAiNote')}</Muted>
              </View>
            ) : null}
          </GlassCard>
        ) : null}
      </AIGate>
    </Screen>
  );
}
