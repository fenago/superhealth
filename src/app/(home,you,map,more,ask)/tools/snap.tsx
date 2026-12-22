import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';

import { AIGate, pickPhoto, type Photo } from '@/components/ai-ui';
import { IconBadge } from '@/components/feature-ui';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { FoodLabelCard, PlateAnswer } from '@/components/food-label-card';
import { Markdown } from '@/components/markdown';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { aiReady, parseJSON, runAI, useAI } from '@/lib/ai';
import { aiPrompt, analyzeFood, labelFromAI, loadFoodPerson, looksLikePanel, mergeLabel, NO_ONE, parseLabelText, PLATE_TOP_ASK, plateTop, saveFoodScan, type FoodAnalysis, type FoodLabel, type FoodPerson } from '@/lib/food-label';
import { aiLanguageName } from '@/lib/languages';
import { useLang } from '@/lib/i18n';
import { ocrAvailable, ocrImages } from '@/lib/ocr';
import { todayLocal } from '@/lib/use-care';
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

type Kind = 'pill_bottle' | 'bill' | 'lab_report' | 'insurance_card' | 'meter' | 'eye_rx' | 'dental' | 'food_label' | 'menu' | 'fridge' | 'plate' | 'other';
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
    /** plate: the AI's rough guess of the grams of carbs on the whole plate. */
    estCarbs?: number | string;
    /** eye_rx: "glasses" or "contacts", each eye as printed ("-2.25 -0.50 x 180"), the exam date. */
    rx_kind?: 'glasses' | 'contacts';
    right?: string;
    left?: string;
    /** eye_rx and dental: the visit date as printed (YYYY-MM-DD), the office or doctor, what was done in words and CDT codes. */
    date?: string;
    office?: string;
    done?: string;
    codes?: string[];
    /** food_label: the Nutrition Facts panel and ingredients as printed (lib/food-label.ts FoodLabel). */
    food?: Record<string, unknown>;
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
  food_label: {
    emoji: '🏷️',
    label: 'Food label',
    labelKey: 'food.snapKind',
    next: ['sugarfoods', 'chat'],
    // Not used: a food label is checked in code (lib/food-label.ts) and the AI gets aiPrompt.
    ask: '',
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
    ask: `${PLATE_TOP_ASK}\nThe details: friendly feedback on this plate for this person’s health and goals: what is great, a rough idea of portions and carbs, and one easy swap. No calorie shaming.`,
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
{"type": "pill_bottle"|"bill"|"lab_report"|"insurance_card"|"meter"|"eye_rx"|"dental"|"food_label"|"menu"|"fridge"|"plate"|"other",
 "title": "a short name for what this is, like 'Metformin 500 mg' or 'Hospital bill from St. Mary's'",
 "data": {
   pill_bottle: "name" (the medicine only, never the patient's name), "strength", "directions", "refills", "patient" (the patient's name as printed), "prescriber" (the doctor's name as printed), "pharmacy" (the pharmacy's name as printed)
   bill: "provider", "total" (number), "you_owe" (number), "due"
   lab_report: nothing more (another screen reads it)
   insurance_card: "insurer", "plan", "plan_type" (HMO/PPO/Medicaid/Medicare…) — never copy member or group ID numbers
   meter: "kind" ("bp" or "glucose"), "sys", "dia", "pulse", "mgdl" (mmol/L × 18)
   eye_rx (a glasses or contact lens prescription): "rx_kind" ("glasses" or "contacts"), "right" and "left" exactly as printed for OD and OS (like "-2.25 -0.50 x 180 add +2.00"), "date" (YYYY-MM-DD), "office"
   dental (a dental receipt, statement, estimate or visit summary): "date" (YYYY-MM-DD of the visit), "office", "done" (the work listed, in a few words), "codes" (every CDT code printed, like "D1110")
   food_label (ANY packaged food or drink: a Nutrition Facts panel, an ingredients list, or the front of a package, even if only part shows): "food": {"name", "brand", "serving" (as printed, like "2 oz (56g)"), "servingG", "servingMl", "servings" (servings per container), "servingsAbout" (true if it says "about"), per serving: "calories", "fat", "satFat", "transFat", "cholesterol" (mg), "sodium" (mg), "carbs" (g), "fiber", "sugars", "addedSugars", "sugarAlcohols", "protein", "potassium" (mg), "phosphorus" (mg), "vitD", "calcium", "iron", "ingredients" (the whole list exactly as printed), "contains" (the allergen line after "Contains:"), "claims" (words like "no sugar added", "keto", "low sodium"), "frontOnly" (true when only the front of the package shows and no Nutrition Facts numbers)}
   menu, fridge, plate: "items": [up to 15 short names]
   plate also: "estCarbs" (your rough guess of the total grams of carbs on the whole plate, one number)
 }}
Pick food_label, not fridge or other, for a single packaged food or drink. Only include fields you can actually read. Numbers exactly as printed, never guessed: leave a number out if you can't see it.`;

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
  const [food, setFood] = useState<{ label: FoodLabel; a: FoodAnalysis; person: FoodPerson; saved?: string } | null>(null);
  /** A plate photo: who it is for and the AI's rough carbs, so the answer starts with the bottom line (PlateAnswer). */
  const [plate, setPlate] = useState<{ person: FoodPerson; name: string; est?: number } | null>(null);
  const ai = useAI();
  const { lang } = useLang();
  const params = useLocalSearchParams<{ food?: string; devLabel?: string; devPerson?: string }>();

  /**
   * A food label, checked in code against their record (lib/food-label.ts); the scanned product is saved to the graph;
   * then, with the AI on, a few sentences on top that start from the code's findings.
   */
  const checkFood = async (label: FoodLabel, person?: FoodPerson) => {
    const today = todayLocal();
    const who = person ?? (await loadFoodPerson(activeId(), today).catch(() => NO_ONE(today)));
    const a = analyzeFood(label, who, t);
    let saved: string | undefined;
    if (a.status === 'ok' && !person)
      saved = await saveFoodScan(activeId(), label, a, today)
        .then(() => t('food.savedScan'))
        .catch((e) => (e?.code === 'norecord' ? undefined : t('food.savedScanFail', { why: e?.message ?? String(e) })));
    setFood({ label, a, person: who, saved });
    setSnap((x) => x ?? { type: 'food_label', title: a.title });
    track('snap');
    if (a.status !== 'ok' || !aiReady(ai)) return setStage('done');
    setStage('explaining');
    try {
      const out = await runAI([{ type: 'text', text: aiPrompt(a, aiLanguageName(lang)) }], (so) => setAnswer(so), undefined, chatSystem(), { tools: false });
      setAnswer(out);
    } catch {}
    setStage('done');
    ingest(`${a.title}: ${a.facts}`, 'Magic Snap', a.title);
  };

  // Developer check on the web preview: /tools/snap?devLabel={...}&devPerson={...} (never in a release build).
  useEffect(() => {
    if (!__DEV__ || !params.devLabel) return;
    try {
      const l = JSON.parse(String(params.devLabel)) as FoodLabel;
      const dp = params.devPerson ? (JSON.parse(String(params.devPerson)) as { conditions?: string[]; meds?: string[]; allergies?: string[] }) : null;
      const person = dp ? { ...NO_ONE(todayLocal(), Date.now()), conditions: (dp.conditions ?? []).map((label) => ({ label })), meds: dp.meds ?? [], allergies: dp.allergies ?? [] } : undefined;
      const id = setTimeout(() => void checkFood(l, person ?? NO_ONE(todayLocal(), Date.now())), 0);
      return () => clearTimeout(id);
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.devLabel, params.devPerson]);

  /** The phone's own text reading of the photo, as a panel, or null (no OCR in this build, or not a panel). */
  const readPanel = async (uri: string): Promise<{ label: FoodLabel; sure: boolean } | null> => {
    if (!ocrAvailable()) return null;
    const text = await ocrImages([uri]).catch(() => null);
    if (!text) return null;
    const label = parseLabelText(text);
    return { label, sure: looksLikePanel(text, label) };
  };

  const reset = (p: Photo) => {
    setPhoto(p);
    setSnap(null);
    setDid([]);
    setAnswer('');
    setChecked([]);
    setFood(null);
    setPlate(null);
    setStage('reading');
  };

  /** With the AI off: the phone reads the panel and the code checks it. */
  const goOffline = async (from: 'camera' | 'library') => {
    press();
    const p = await pickPhoto(from);
    if (!p) return;
    reset(p);
    const r = await readPanel(p.uri);
    await checkFood(r?.label ?? {});
  };

  const go = async (from: 'camera' | 'library') => {
    press();
    const p = await pickPhoto(from);
    if (!p) return;
    reset(p);
    try {
      // A Nutrition Facts panel the phone can read itself: exact numbers, no AI needed to read it.
      const ocr = await readPanel(p.uri);
      if (ocr?.sure && ocr.label.ingredients) return void (await checkFood(ocr.label));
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
      // The phone read a panel the AI didn't name: still a food label.
      if ((!s?.type || !KIND[s.type] || s.type === 'other' || s.type === 'fridge') && ocr?.sure) return void (await checkFood(ocr.label));
      if (!s?.type || !KIND[s.type]) throw new Error('unreadable');
      // A food label: the phone's numbers win, the AI fills the gaps (name, ingredients), then the code checks it.
      if (s.type === 'food_label') {
        setSnap(s);
        return void (await checkFood(mergeLabel(ocr?.label ?? {}, labelFromAI(s.data?.food))));
      }
      // A lab report goes to the lab importer, which reads and saves every result (and takes more pages).
      if (s.type === 'lab_report') {
        setStage('idle');
        router.push({ pathname: '/tools/lab-photo', params: { photo: p.uri } } as never);
        return;
      }
      setSnap(s);
      const done = await act(s);
      setDid(done);
      // A plate: the bottom line first. With diabetes, a saved eating plan or fasting hours, the code judges the AI's rough carbs.
      let plateLine = '';
      if (s.type === 'plate') {
        const today = todayLocal();
        const who = await loadFoodPerson(activeId(), today).catch(() => NO_ONE(today, Date.now()));
        const est = Number(s.data?.estCarbs);
        const name = s.title ?? t('toolsc.snapKindPlate');
        const pl = { person: who, name, est: Number.isFinite(est) && est >= 0 ? Math.round(est) : undefined };
        setPlate(pl);
        const top = plateTop(name, pl.est, who, t);
        if (top) plateLine = `The app already judged this plate's carbs for them, in code (use the same verdict, unless something you see clashes with their allergies or medicines: then VERDICT: skip and say why): VERDICT: ${top.level}. ${translate(top.level === 'good' ? 'food.topGood' : top.level === 'small' ? 'food.topSmall' : 'food.topSkip', 'en')}. ${top.why} ${top.doThis}\n`;
      }
      setStage('explaining');
      const mem = await memoryContext();
      const onTool = (st: SensorTool) => setChecked((x) => (x.includes(st.label) ? x : [...x, st.label]));
      const out = await runAI(
        [
          {
            type: 'text',
            text: `${mem}\n\nThey just took a photo of a ${KIND[s.type].label.toLowerCase()}. Here is what was read from it:\n${JSON.stringify(s)}\n${done.length ? `The app already did this for them: ${done.map((x) => translate(x.key, 'en', x.vars)).join('; ')}.\n` : ''}\n${plateLine}${KIND[s.type].ask}\nUse their health memory. Check your functions (medicines, readings, coverage, location) when it helps. Keep it short, warm and practical.`,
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
  const busy = stage === 'reading' || stage === 'explaining';
  const results = (
    <>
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
            {food ? <FoodLabelCard label={food.label} a={food.a} person={food.person} savedNote={food.saved} ai={answer} aiBusy={stage === 'explaining'} /> : null}
            {!food && !plate && stage === 'explaining' && !answer ? <Muted>{t('toolsc.snapThinking')}</Muted> : null}
            {!food && plate && (answer || stage === 'explaining') ? <PlateAnswer text={answer} busy={stage === 'explaining'} person={plate.person} name={plate.name} estCarbs={plate.est} /> : null}
            {!food && !plate && answer ? <Markdown text={answer} busy={stage === 'explaining'} /> : null}
            {stage === 'done' && !food ? (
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
    </>
  );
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
      {/* A food label works without the AI: the phone reads the panel and the code checks it (lib/food-label.ts). */}
      {!aiReady(ai) ? (
        <>
          <GlassCard gap={10} testID="snap-food-offline">
            <Text style={[Type.headline, { color: c.text }]}>🏷️ {t('food.offlineTitle')}</Text>
            <Muted>{ocrAvailable() ? t('food.offlineBody') : t('food.noOcr')}</Muted>
            {ocrAvailable() ? (
              <>
                <GlassButton testID="snap-food-camera" title={t('toolsc.snapTake')} icon="camera.fill" onPress={() => goOffline('camera')} disabled={busy} />
                <GlassButton testID="snap-food-library" title={t('toolsc.snapChoose')} variant="glass" icon="photo" onPress={() => goOffline('library')} disabled={busy} />
              </>
            ) : null}
          </GlassCard>
          {results}
        </>
      ) : null}
      <AIGate>
        <GlassCard gap={12} tint="primary">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
            {(['food_label', 'pill_bottle', 'bill', 'lab_report', 'insurance_card', 'meter', 'eye_rx', 'dental', 'menu', 'fridge', 'plate'] as Kind[]).map((x) => (
              <View key={x} style={{ alignItems: 'center', width: 72 }}>
                <Text style={{ fontSize: 26 }}>{KIND[x].emoji}</Text>
                <Text style={[Type.caption1, { color: c.textSecondary, textAlign: 'center' }]}>{t(KIND[x].labelKey)}</Text>
              </View>
            ))}
          </View>
          <GlassButton testID="snap-camera" title={t('toolsc.snapTake')} icon="camera.fill" size="lg" onPress={() => go('camera')} disabled={busy} />
          <GlassButton testID="snap-library" title={t('toolsc.snapChoose')} variant="glass" icon="photo" onPress={() => go('library')} disabled={busy} />
        </GlassCard>

        {results}
      </AIGate>
    </Screen>
  );
}
