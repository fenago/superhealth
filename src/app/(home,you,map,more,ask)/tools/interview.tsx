import AsyncStorage from '@/lib/store';
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { AccessibilityInfo, Keyboard, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconBadge } from '@/components/feature-ui';
import { Icon } from '@/components/calm';
import { FadeIn, GlassButton, PressableScale } from '@/components/glass';
import { MedCheck, swapMed, useMedCheck } from '@/components/med-check';
import { MicButton } from '@/components/mic-button';
import { ReportTop } from '@/components/report-problem';
import { Frost, OnScene, Scene, sceneShadow } from '@/components/scene';
import { Muted } from '@/components/ui';
import { BottomTabInset, Radius, Spacing, Type } from '@/constants/theme';
import FORM from '@/data/form.json';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey, type TFn } from '@/i18n';
import { getFeature, type Feature } from '@/lib/features';
import { loadHousehold, saveHousehold } from '@/lib/household';
import { baseLang, useLang, type Lang } from '@/lib/i18n';
import { addFacts, applyProfile, CHECKS, INTERVIEW_KEY, refreshMemory, setMyName } from '@/lib/memory';
import { setNeeds, useNeeds, type NeedId } from '@/lib/needs';
import { usePeople } from '@/lib/people';
import { dbAvailable } from '@/lib/db';
import { medications } from '@/lib/repo';
import { splitMeds } from '@/lib/rx';
import { splitAnswer } from '@/lib/tell';


// Answer ids stay in English (they're saved as facts and compared below); labels are translated.
const COVERAGE = ['No insurance', 'Insurance, but high deductibles or copays', 'Medicaid', 'Medicare', 'Through work or family', 'Marketplace (Obamacare) plan', 'Not sure'];
const COVERAGE_KEYS: MessageKey[] = ['onboarding.covNone', 'onboarding.covHigh', 'onboarding.covMedicaid', 'onboarding.covMedicare', 'onboarding.covWork', 'onboarding.covMarket', 'onboarding.covNotSure'];
const DOCTOR = ['Yes, I have a regular doctor or clinic', 'No regular doctor', 'I only use urgent care or the ER'];
const DOCTOR_KEYS: MessageKey[] = ['onboarding.docYes', 'onboarding.docNo', 'onboarding.docUrgent'];
const INCOME: [string, number][] = [
  ['Under $15,000', 12000],
  ['$15,000 – $25,000', 20000],
  ['$25,000 – $40,000', 32000],
  ['$40,000 – $60,000', 50000],
  ['$60,000 – $100,000', 80000],
  ['Over $100,000', 120000],
  ['Prefer not to say', 0],
];
const INCOME_KEYS: Record<string, MessageKey> = { 'Under $15,000': 'onboarding.incUnder', 'Over $100,000': 'onboarding.incOver', 'Prefer not to say': 'onboarding.incPrefer' };
const WORRIES = ['Medical bills I can’t pay', 'My medicine costs too much', 'I skip care because of cost', 'I sometimes skip medicine to make it last', 'Food costs', 'None of these'];
const WORRY_KEYS: MessageKey[] = ['onboarding.worBills', 'onboarding.worMeds', 'onboarding.worSkipCare', 'onboarding.worSkipMeds', 'onboarding.worFood', 'onboarding.worNone'];
const CONDS = ['c_bp', 'c_sugar', 'c_chol', 'c_weight', 'c_heart', 'c_kidney', 'c_mood', 'c_sleep', 'c_joint', 'c_lactose'];
const FAMILY = ['f_sugar', 'f_heart', 'f_bp', 'f_chol', 'f_colon', 'f_breast', 'f_prostate', 'f_bone'];
const HABITS = ['s_smoke', 's_alc'];
/** Vitamins and supplements: saved as medicines with kind 'supplement' (English names, so the graph matches them). */
const SUPPS: { id: string; name: string; label: MessageKey; kind?: 'herbal' }[] = [
  { id: 'multi', name: 'Multivitamin', label: 'onboarding.ivSuppMulti' },
  { id: 'd', name: 'Vitamin D', label: 'onboarding.ivSuppD' },
  { id: 'b12', name: 'Vitamin B12', label: 'onboarding.ivSuppB12' },
  { id: 'iron', name: 'Iron', label: 'onboarding.ivSuppIron' },
  { id: 'calcium', name: 'Calcium', label: 'onboarding.ivSuppCalcium' },
  { id: 'fish', name: 'Fish oil (omega-3)', label: 'onboarding.ivSuppFish' },
  { id: 'mag', name: 'Magnesium', label: 'onboarding.ivSuppMag' },
  { id: 'biotin', name: 'Biotin', label: 'onboarding.ivSuppBiotin' },
  { id: 'herbal', name: 'Herbs or teas', label: 'onboarding.ivSuppHerbal', kind: 'herbal' },
];
const ABOUT = ['s_kids', 's_care', 's_black'];
const LABS_GOAL = 'Get my lab tests done';
const GOALS = ['Lower my blood pressure', 'Get my blood sugar down', 'Lose weight', 'More energy', 'Sleep better', 'Afford my medicine', LABS_GOAL, 'Find a doctor I can afford', 'Get health insurance', 'Feel less stressed', 'Take care of my family'];
const GOAL_KEYS: MessageKey[] = ['onboarding.goalBp', 'onboarding.goalSugar', 'onboarding.goalWeight', 'onboarding.goalEnergy', 'onboarding.goalSleep', 'onboarding.goalMeds', 'onboarding.goalLabs', 'onboarding.goalDoctor', 'onboarding.goalInsurance', 'onboarding.goalStress', 'onboarding.goalFamily'];
/** Conditions where routine lab tests usually matter (A1C, cholesterol, kidney). */
const LAB_CONDS = ['c_sugar', 'c_bp', 'c_chol', 'c_kidney', 'c_heart'];

/** A check's label in the app's language, from the form's own translations. */
const CHECK_TR: Record<string, { es?: string; ht?: string }> = Object.fromEntries(
  (FORM as { groups: { checks: { id: string; tr?: { es?: string; ht?: string } }[] }[] }).groups.flatMap((g) => g.checks.map((c) => [c.id, c.tr ?? {}])),
);
const checkLabel = (id: string, lang: Lang, t: TFn) => {
  if (id === 'f_colon') return t('onboarding.fColon');
  const b = baseLang(lang);
  return (b !== 'en' ? CHECK_TR[id]?.[b] : undefined) ?? CHECKS[id] ?? id;
};

type A = {
  name: string;
  age: string;
  sex: '' | 'F' | 'M';
  ticks: string[];
  coverage: string;
  doctor: string;
  state: string;
  size: number;
  income: string;
  worries: string[];
  conditionsMore: string;
  meds: string;
  noMeds: boolean;
  supps: string[];
  suppsMore: string;
  noSupps: boolean;
  allergy: string;
  goals: string[];
  ownWords: string;
};
type TextKey = 'name' | 'conditionsMore' | 'meds' | 'suppsMore' | 'allergy' | 'ownWords';
const EMPTY: A = { name: '', age: '', sex: '', ticks: [], coverage: '', doctor: '', state: 'FL', size: 1, income: '', worries: [], conditionsMore: '', meds: '', noMeds: false, supps: [], suppsMore: '', noSupps: false, allergy: '', goals: [], ownWords: '' };

/** One question per screen. The 'me'-only screens (name and household money) are skipped for family members. */
const SCREENS = ['name', 'age', 'sex', 'about', 'coverage', 'doctor', 'size', 'income', 'state', 'worries', 'conditions', 'meds', 'supps', 'allergy', 'family', 'habits', 'goals', 'words', 'done'] as const;
type ScreenId = (typeof SCREENS)[number];
const ME_ONLY: ScreenId[] = ['name', 'size', 'income', 'state'];
const COVERAGE_SF = ['heart', 'dollarsign.circle', 'building.columns', 'checkmark.shield', 'person.3', 'storefront', 'sparkles'];
const DOCTOR_SF = ['stethoscope', 'magnifyingglass', 'cross.case'];

/** The get-to-know-you interview: a few friendly questions, talk or tap, that fill the health memory. */
export default function Interview() {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const { lang } = useLang();
  const { people, active } = usePeople();
  const person = people.find((p) => p.id === active)!;
  const isMe = person.id === 'me';
  const savedNeeds = useNeeds();
  const screens = SCREENS.filter((x) => isMe || !ME_ONLY.includes(x));
  const [step, setStep] = useState(0);
  const [a, setA] = useState<A>(EMPTY);
  // The latest answers, for Next/Finish. Next first blurs the field and waits for its final text (B-162).
  const latest = useRef<A>(EMPTY);
  useEffect(() => {
    latest.current = a;
  }, [a]);
  const [needs] = useState<NeedId[]>(savedNeeds);
  const [footerH, setFooterH] = useState(170);
  const big = useWindowDimensions().fontScale > 1.3;
  const update = (f: (x: A) => A) => setA(f);
  const set = (p: Partial<A>) => update((x) => ({ ...x, ...p }));
  const toggle = (k: 'ticks' | 'worries' | 'goals', v: string) => update((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));

  useEffect(() => {
    loadHousehold().then((h) => set({ state: h.state || 'FL', size: h.size || 1 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const field = { borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.control, padding: 12, fontSize: 17, color: c.text } as const;
  const say = (k: TextKey) => <MicButton lang={lang} onText={(txt) => update((x) => ({ ...x, [k]: x[k] ? `${x[k]} ${txt}` : txt }))} />;

  async function save(a: A) {
    if (isMe && a.name.trim()) await setMyName(a.name);
    const ticks = [...a.ticks];
    if (a.coverage === COVERAGE[0]) ticks.push('i_none');
    if (a.coverage === COVERAGE[1]) ticks.push('i_under');
    await applyProfile({ age: a.age, sex: a.sex, on: ticks, meds: a.noMeds ? [] : a.meds, allergy: a.allergy.trim() || undefined });
    const facts: { kind: string; text: string }[] = [];
    if (a.coverage) facts.push({ kind: 'insurance', text: a.coverage === 'Not sure' ? 'Not sure what coverage they have' : a.coverage });
    if (a.doctor) facts.push({ kind: 'care', text: a.doctor });
    for (const w of a.worries) if (w !== 'None of these') facts.push({ kind: 'money', text: w });
    const inc = INCOME.find(([l]) => l === a.income);
    if (inc && inc[1]) facts.push({ kind: 'money', text: `Household of ${a.size}, earning about ${inc[0]} a year` });
    if (a.conditionsMore.trim()) facts.push({ kind: 'condition', text: a.conditionsMore.trim() });
    if (a.noMeds) facts.push({ kind: 'med', text: 'Takes no regular medicines' });
    for (const g of a.goals) facts.push({ kind: 'goal', text: g });
    if (a.ownWords.trim()) facts.push({ kind: 'goal', text: a.ownWords.trim() });
    await addFacts(facts, 'interview');
    if (dbAvailable && !a.noSupps) {
      const picked = SUPPS.filter((x) => a.supps.includes(x.id)).map((x) => ({ name: x.name, kind: x.kind ?? 'supplement' }));
      const more = splitAnswer(a.suppsMore).map((name) => ({ name, kind: 'supplement' }));
      for (const x of [...picked, ...more])
        await medications.add(person.id, { raw_text: x.name, display: x.name, kind: x.kind, source: 'interview' } as never).catch((e) => console.warn('supplement', e));
    }
    if (isMe) {
      const h = await loadHousehold();
      await saveHousehold({
        ...h,
        state: a.state.toUpperCase().slice(0, 2) || h.state,
        size: a.size,
        income: inc && inc[1] ? String(inc[1]) : h.income,
        kids: ticks.includes('s_kids') || h.kids,
        pregnant: ticks.includes('s_preg') || h.pregnant,
        over65: parseInt(a.age, 10) >= 65 || h.over65,
      });
    }
    // Put the right help first on Home.
    const n = new Set<NeedId>(needs);
    if (a.coverage === COVERAGE[0] || a.coverage === COVERAGE[1] || a.coverage === 'Not sure') n.add('bills');
    if (a.worries.some((w) => /bills/.test(w))) n.add('bills');
    if (a.worries.some((w) => /medicine/.test(w))) n.add('medicine');
    if (a.doctor && !a.doctor.startsWith('Yes')) n.add('care');
    if (ticks.some((x) => x.startsWith('c_'))) n.add('understand');
    if (a.goals.includes(LABS_GOAL) || ticks.some((x) => LAB_CONDS.includes(x))) n.add('labs');
    setNeeds([...n]);
    await AsyncStorage.setItem(INTERVIEW_KEY, '1');
    await refreshMemory();
  }

  const medCheck = useMedCheck();
  const busy = useRef(false);
  const next = async (skipping = false) => {
    if (busy.current) return;
    busy.current = true;
    try {
      // Commit whatever the keyboard still holds (autocorrect, dictation) before moving on:
      // dismissing blurs the field, which fires onEndEditing with its real final text.
      // Then let that and the re-render land before reading the answers.
      Keyboard.dismiss();
      await new Promise((r) => setTimeout(r, 120));
      if (!skipping && screens[step] === 'meds' && medCheck.check(splitMeds(latest.current.meds))) return;
      medCheck.clear();
      setNeed(false);
      if (screens[step + 1] === 'done') await save(latest.current);
      setStep((x) => Math.min(x + 1, screens.length - 1));
    } finally {
      busy.current = false;
    }
  };
  /** Skip clears a single-choice answer on this screen, then moves on. */
  const skip = async () => {
    const id = screens[step];
    if (id === 'sex') set({ sex: '' });
    if (id === 'coverage') set({ coverage: '' });
    if (id === 'doctor') set({ doctor: '' });
    if (id === 'income') set({ income: '' });
    await next(true);
  };

  /** What to do first, from the answers. Plain rules, so it works before the AI is ready. */
  function firstSteps(): Feature[] {
    const ids: string[] = [];
    const noIns = a.coverage === COVERAGE[0] || a.coverage === 'Not sure';
    if (noIns) ids.push('coverage', 'nearby');
    if (a.coverage === COVERAGE[1]) ids.push('cheaper', 'card');
    if (a.worries.some((w) => /bills/.test(w))) ids.push('aid', 'bill');
    if (a.worries.some((w) => /medicine/.test(w))) ids.push('cheaper', 'refills');
    if (a.goals.includes(LABS_GOAL) || a.ticks.some((x) => LAB_CONDS.includes(x))) ids.push('labtests');
    if (a.doctor && !a.doctor.startsWith('Yes')) ids.push('triage', 'nearby');
    if (a.ticks.includes('c_bp') || a.ticks.includes('c_sugar')) ids.push('meter');
    if (a.meds.trim()) ids.push('interactions');
    ids.push('insights', 'health', 'chat');
    return [...new Set(ids)].map((id) => getFeature(id)).filter((f): f is Feature => !!f).slice(0, 5);
  }

  const s: ScreenId = screens[Math.min(step, screens.length - 1)];
  const total = screens.length - 1;
  /** Next was tapped with nothing chosen. */
  const [need, setNeed] = useState(false);
  const required = (s === 'sex' && !a.sex) || (s === 'coverage' && !a.coverage) || (s === 'doctor' && !a.doctor) || (s === 'income' && !a.income);
  const name = { name: person.name };

  const tiles = (opts: { id: string; label: string; sub?: string; sf?: string }[], selected: (id: string) => boolean, onPick: (id: string) => void) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 }}>
      {opts.map((o) => (
        <OptionTile key={o.id} label={o.label} sub={o.sub} sf={o.sf} full={big} selected={selected(o.id)} onPress={() => onPick(o.id)} testID={`iv-opt-${o.id}`} />
      ))}
    </View>
  );
  const checkTiles = (ids: string[]) =>
    tiles(
      ids.map((id) => ({ id, label: checkLabel(id, lang, t) })),
      (id) => a.ticks.includes(id),
      (id) => toggle('ticks', id),
    );
  const words = (k: TextKey, placeholder: string, opts: { multiline?: boolean; testID?: string } = {}) => (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
      <TextInput
        testID={opts.testID}
        accessibilityLabel={placeholder}
        value={a[k]}
        onChangeText={(txt) => set(k === 'meds' ? { meds: txt, noMeds: false } : { [k]: txt })}
        onEndEditing={(e) => {
          const txt = e.nativeEvent.text;
          if (typeof txt === 'string') set(k === 'meds' ? { meds: txt, noMeds: false } : { [k]: txt });
        }}
        placeholder={placeholder}
        placeholderTextColor={c.textSecondary}
        multiline={opts.multiline}
        style={[field, { flex: 1 }, opts.multiline ? { minHeight: 72, textAlignVertical: 'top' } : null]}
      />
      {say(k)}
    </View>
  );

  const Q: Record<Exclude<ScreenId, 'done'>, { title: string; why?: string; body: React.ReactNode }> = {
    name: {
      title: t('onboarding.ivNameQ'),
      why: t('onboarding.ivNameWhy'),
      body: words('name', t('onboarding.ivNamePh'), { testID: 'iv-name' }),
    },
    age: {
      title: isMe ? (a.name ? t('onboarding.ivAgeQName', { name: a.name }) : t('onboarding.ivAgeQ')) : t('onboarding.ivAgeQOther', name),
      why: t('onboarding.ivAgeWhy'),
      body: (
        <View style={{ gap: 10 }}>
          <Stepper
            testID="iv-age"
            label={t('onboarding.ivAgeLabel')}
            value={a.age ? parseInt(a.age, 10) : null}
            start={45}
            min={1}
            max={110}
            maxLength={3}
            onChange={(n) => set({ age: n === null ? '' : String(n) })}
            unit={t('onboarding.ivYears')}
            valueText={(n) => (n === null ? t('onboarding.ivAgeEmpty') : t('onboarding.ivAgeValue', { n }))}
          />
          <Text style={[Type.footnote, { color: OnScene.soft, textAlign: 'center' }, sceneShadow]}>{t('onboarding.ivAgeHint')}</Text>
        </View>
      ),
    },
    sex: {
      title: isMe ? t('onboarding.ivSexQ') : t('onboarding.ivSexQOther', name),
      why: t('onboarding.ivSexWhy'),
      body: tiles(
        [
          { id: 'F', label: t('onboarding.ivFemale') },
          { id: 'M', label: t('onboarding.ivMale') },
        ],
        (id) => a.sex === id,
        (id) => set({ sex: id as 'F' | 'M' }),
      ),
    },
    about: {
      title: t('onboarding.ivAboutQ'),
      why: t('onboarding.ivAboutWhy'),
      body: checkTiles(a.sex === 'F' ? ['s_preg', ...ABOUT] : ABOUT),
    },
    coverage: {
      title: isMe ? t('onboarding.ivCoverageQ') : t('onboarding.ivCoverageQOther', name),
      why: t('onboarding.ivCoverageWhy'),
      body: tiles(
        COVERAGE.map((o, i) => ({ id: o, label: t(COVERAGE_KEYS[i]), sf: COVERAGE_SF[i] })),
        (id) => a.coverage === id,
        (id) => set({ coverage: id }),
      ),
    },
    doctor: {
      title: t('onboarding.ivDoctorQ'),
      body: tiles(
        DOCTOR.map((o, i) => ({ id: o, label: t(DOCTOR_KEYS[i]), sf: DOCTOR_SF[i] })),
        (id) => a.doctor === id,
        (id) => set({ doctor: id }),
      ),
    },
    size: {
      title: t('onboarding.ivSizeQ'),
      why: t('onboarding.ivSizeWhy'),
      body: (
        <Stepper
          testID="iv-size"
          label={t('onboarding.ivSizeLabel')}
          value={a.size}
          start={1}
          min={1}
          max={8}
          maxLength={2}
          onChange={(n) => set({ size: n ?? 1 })}
          unit={a.size === 1 ? t('onboarding.ivPerson') : t('onboarding.ivPeople')}
          valueText={(n) => `${n ?? 1}${(n ?? 1) >= 8 ? '+' : ''} ${(n ?? 1) === 1 ? t('onboarding.ivPerson') : t('onboarding.ivPeople')}`}
          plusAtMax
        />
      ),
    },
    income: {
      title: t('onboarding.ivIncomeQ'),
      why: t('onboarding.ivIncomeWhy'),
      body: tiles(
        INCOME.map(([l]) => ({ id: l, label: INCOME_KEYS[l] ? t(INCOME_KEYS[l]) : l, sf: l === 'Prefer not to say' ? undefined : 'dollarsign.circle' })),
        (id) => a.income === id,
        (id) => set({ income: id }),
      ),
    },
    state: {
      title: t('onboarding.ivStateQ'),
      why: t('onboarding.ivStateWhy'),
      body: (
        <TextInput
          testID="iv-state"
          accessibilityLabel={t('onboarding.ivStateLabel')}
          value={a.state}
          onChangeText={(txt) => set({ state: txt.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2) })}
          autoCapitalize="characters"
          placeholder="FL"
          placeholderTextColor={c.textSecondary}
          style={[field, { width: 120, textAlign: 'center', fontSize: 28, fontWeight: '600', alignSelf: 'center' }]}
        />
      ),
    },
    worries: {
      title: t('onboarding.ivWorriesQ'),
      why: t('onboarding.ivWorriesWhy'),
      body: tiles(
        WORRIES.map((w, i) => ({ id: w, label: t(WORRY_KEYS[i]) })),
        (id) => a.worries.includes(id),
        (id) => toggle('worries', id),
      ),
    },
    conditions: {
      title: isMe ? t('onboarding.ivCondQ') : t('onboarding.ivCondQOther', name),
      why: t('onboarding.ivCondWhy'),
      body: (
        <View style={{ gap: 14 }}>
          {checkTiles(CONDS)}
          <Text style={[Type.headline, { color: OnScene.text }, sceneShadow]}>{t('onboarding.ivCondMore')}</Text>
          {words('conditionsMore', t('onboarding.ivCondPh'), { multiline: true })}
        </View>
      ),
    },
    meds: {
      title: isMe ? t('onboarding.ivMedsQ') : t('onboarding.ivMedsQOther', name),
      why: t('onboarding.ivMedsWhy'),
      body: (
        <View style={{ gap: 12 }}>
          {words('meds', t('onboarding.ivMedsPh'), { multiline: true, testID: 'iv-meds' })}
          <MedCheck check={medCheck} onPick={(typed, name) => set({ meds: swapMed(latest.current.meds, typed, name) })} />
          {tiles([{ id: 'none', label: t('onboarding.ivNone') }], () => a.noMeds, () => set({ noMeds: !a.noMeds, meds: '' }))}
        </View>
      ),
    },
    supps: {
      title: isMe ? t('onboarding.ivSuppQ') : t('onboarding.ivSuppQOther', name),
      why: t('onboarding.ivSuppWhy'),
      body: (
        <View style={{ gap: 12 }}>
          {tiles(
            [...SUPPS.map((x) => ({ id: x.id, label: t(x.label) })), { id: 'none', label: t('onboarding.ivNone') }],
            (id) => (id === 'none' ? a.noSupps : a.supps.includes(id)),
            (id) => (id === 'none' ? set({ noSupps: !a.noSupps, supps: [], suppsMore: '' }) : update((x) => ({ ...x, noSupps: false, supps: x.supps.includes(id) ? x.supps.filter((y) => y !== id) : [...x.supps, id] }))),
          )}
          {words('suppsMore', t('onboarding.ivSuppPh'), { testID: 'iv-supps' })}
        </View>
      ),
    },
    allergy: {
      title: t('onboarding.ivAllergyQ'),
      why: t('onboarding.ivAllergyWhy'),
      body: words('allergy', t('onboarding.ivAllergyPh'), { testID: 'iv-allergy' }),
    },
    family: {
      title: t('onboarding.ivFamilyQ'),
      why: t('onboarding.ivFamilyWhy'),
      body: checkTiles(FAMILY),
    },
    habits: {
      title: t('onboarding.ivHabitsQ'),
      why: t('onboarding.ivHabitsWhy'),
      body: checkTiles(HABITS),
    },
    goals: {
      title: t('onboarding.ivGoalsQ'),
      why: t('onboarding.ivGoalsWhy'),
      body: tiles(
        GOALS.map((g, i) => ({ id: g, label: t(GOAL_KEYS[i]) })),
        (id) => a.goals.includes(id),
        (id) => toggle('goals', id),
      ),
    },
    words: {
      title: isMe ? t('onboarding.ivWordsQ') : t('onboarding.ivWordsQOther', name),
      why: t('onboarding.ivWordsWhy'),
      body: words('ownWords', t('onboarding.ivWordsPh'), { multiline: true }),
    },
  };

  const footerPad = insets.bottom + BottomTabInset + 12;
  const last = screens[step + 1] === 'done';

  return (
    <View style={{ flex: 1, backgroundColor: c.meshBase }}>
      <Scene dim />
      <ScrollView
        key={s}
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        // Pad by the footer's real height, so nothing (like "Anything else?") hides under Next / Back / Skip.
        contentContainerStyle={{ paddingHorizontal: Spacing.three, paddingTop: Spacing.two, paddingBottom: s === 'done' ? footerPad + Spacing.four : footerH + Spacing.four, gap: 18 }}>
        {s !== 'done' ? (
          <FadeIn style={{ gap: 18 }}>
            <View style={{ gap: 10 }}>
              <View
                accessible
                accessibilityRole="progressbar"
                accessibilityLabel={t('onboarding.ivProgressLabel', { n: step + 1, total })}
                style={{ height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.22)', overflow: 'hidden' }}>
                <View style={{ width: `${((step + 1) / total) * 100}%`, height: '100%', backgroundColor: '#FFFFFF' }} />
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text accessible={false} importantForAccessibility="no" style={[Type.footnote, { color: OnScene.soft }, sceneShadow]}>
                  {t('onboarding.ivProgress', { n: step + 1, total })}
                </Text>
                <ReportTop />
              </View>
              <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 30, lineHeight: 36, fontWeight: '300', letterSpacing: -0.3, ...sceneShadow }}>
                {Q[s].title}
              </Text>
              {Q[s].why ? <Text style={[Type.callout, { color: OnScene.soft }, sceneShadow]}>{Q[s].why}</Text> : null}
            </View>
            {Q[s].body}
          </FadeIn>
        ) : (
          <FadeIn style={{ gap: 14 }}>
            <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 30, lineHeight: 36, fontWeight: '300', ...sceneShadow }}>
              {isMe && a.name ? t('onboarding.ivDoneTitleName', { name: a.name }) : t('onboarding.ivDoneTitle')}
            </Text>
            <Muted style={{ color: OnScene.soft }}>{t('onboarding.ivDoneBody')}</Muted>
            {firstSteps().map((f) => (
              <PressableScale key={f.id} testID={`iv-first-${f.id}`} accessibilityRole="button" accessibilityLabel={`${f.title}, ${f.tagline}`} haptic="selection" onPress={() => router.push(f.route as never)}>
                <Frost radius={22} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
                  <IconBadge sf={f.sf} emoji={f.icon} size={40} />
                  <View style={{ flex: 1 }}>
                    <Text style={[Type.headline, { color: OnScene.text }]}>{f.title}</Text>
                    <Text style={[Type.footnote, { color: OnScene.soft }]}>{f.tagline}</Text>
                  </View>
                  <Text accessible={false} style={{ color: OnScene.soft, fontSize: 22 }}>
                    ›
                  </Text>
                </Frost>
              </PressableScale>
            ))}
            <GlassButton testID="iv-talk" title={t('onboarding.ivTalk')} icon="mic.fill" size="lg" onPress={() => router.replace({ pathname: '/tools/chat', params: { q: 'Based on what you know about me, what are the 3 most important things I should do for my health and my wallet this month?' } })} />
            <GlassButton testID="iv-home" title={t('onboarding.ivHome')} variant="glass" onPress={() => router.replace('/')} />
            <GlassButton title={t('onboarding.ivSeeAll')} variant="glass" onPress={() => router.replace('/tools/memory' as never)} />
          </FadeIn>
        )}
      </ScrollView>

      {s !== 'done' ? (
        <View
          onLayout={(e) => setFooterH(Math.ceil(e.nativeEvent.layout.height))}
          style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: Spacing.three, paddingTop: 12, paddingBottom: footerPad, gap: 6 }}>
          <LinearGradient colors={['rgba(8,10,18,0)', 'rgba(8,10,18,0.72)']} style={StyleSheet.absoluteFill} pointerEvents="none" />
          {need && required ? (
            <Text testID="iv-need" accessibilityRole="alert" style={[Type.subheadline, { color: '#FFFFFF', textAlign: 'center' }]}>
              {t('onboarding.stPickNeed')}
            </Text>
          ) : null}
          <GlassButton testID={last ? 'iv-finish' : 'iv-next'} title={last ? t('onboarding.ivFinish') : t('onboarding.ivNext')} size="lg" variant={required ? 'glass' : 'primary'} onPress={() => (required ? setNeed(true) : next())} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
            {step > 0 ? (
              <PressableScale testID="iv-back" accessibilityRole="button" hitSlop={10} haptic="selection" onPress={() => {
                  setNeed(false);
                  medCheck.clear();
                  setStep((x) => Math.max(0, x - 1));
                }} style={{ minHeight: 44, justifyContent: 'center' }}>
                <Text style={[Type.callout, { color: OnScene.soft }, sceneShadow]}>{t('onboarding.ivBack')}</Text>
              </PressableScale>
            ) : (
              <View />
            )}
            <PressableScale testID="iv-skip" accessibilityRole="button" hitSlop={10} haptic="selection" onPress={skip} style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={[Type.callout, { color: OnScene.soft }, sceneShadow]}>{t('onboarding.ivSkip')}</Text>
            </PressableScale>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** A frosted option tile, two to a row. Selected turns solid white with dark text, like Tide. */
function OptionTile({ label, sub, sf, selected, onPress, testID, full }: { label: string; sub?: string; sf?: string; selected: boolean; onPress: () => void; testID?: string; full?: boolean }) {
  const fg = selected ? '#14161F' : OnScene.text;
  const inner = (
    <View style={{ minHeight: 84, padding: 14, gap: 8, justifyContent: 'space-between' }}>
      {sf ? <Icon sf={sf} size={20} color={fg} /> : null}
      <View style={{ gap: 2 }}>
        <Text style={{ color: fg, fontSize: 15.5, fontWeight: '600', lineHeight: 20 }}>
          {label}
        </Text>
        {sub ? <Text style={{ color: selected ? 'rgba(20,22,31,0.7)' : OnScene.soft, fontSize: 13 }}>{sub}</Text> : null}
      </View>
    </View>
  );
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      haptic="selection"
      onPress={onPress}
      style={{ width: full ? '100%' : '48.5%' }}>
      {selected ? <View style={{ borderRadius: 20, backgroundColor: '#FFFFFF' }}>{inner}</View> : <Frost radius={20}>{inner}</Frost>}
    </PressableScale>
  );
}

/**
 * A big number with round − and + buttons, for age and household size. Type it with the number pad
 * (the field may be empty while typing; out-of-range values are fixed when you leave the field), or
 * hold − / + to move by 10. VoiceOver: one adjustable control; swipe up or down, double-tap to type.
 */
function Stepper({
  value,
  start,
  min,
  max,
  maxLength,
  onChange,
  unit,
  label,
  valueText,
  plusAtMax,
  testID,
}: {
  value: number | null;
  start: number;
  min: number;
  max: number;
  maxLength: number;
  onChange: (n: number | null) => void;
  unit: string;
  label: string;
  valueText: (n: number | null) => string;
  plusAtMax?: boolean;
  testID?: string;
}) {
  const t = useT();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const show = (n: number | null) => (n === null ? '' : plusAtMax && n >= max ? `${max}+` : String(n));
  const [text, setText] = useState(show(value));
  const typing = useRef(false);
  // Follow changes from the buttons (and from loading saved answers), but not while typing.
  useEffect(() => {
    if (!typing.current) setText(show(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const clamp = (n: number) => Math.max(min, Math.min(max, n));
  const bump = (d: number) => {
    typing.current = false;
    // From empty, the first tap lands on a sensible starting number.
    const n = value === null ? start : clamp(value + d);
    onChange(n);
    setText(show(n));
    AccessibilityInfo.announceForAccessibility(valueText(n));
  };
  const btn = (glyph: string, d: number) => (
    <PressableScale
      accessibilityLabel={d < 0 ? t('onboarding.ivMinus') : t('onboarding.ivPlus')}
      haptic="selection"
      onPress={() => bump(d)}
      onLongPress={() => bump(d * 10)}
      testID={testID ? `${testID}-${d < 0 ? 'minus' : 'plus'}` : undefined}>
      <Frost radius={36} style={{ width: 72, height: 72, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: OnScene.text, fontSize: 32, fontWeight: '300' }}>{glyph}</Text>
      </Frost>
    </PressableScale>
  );
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: valueText(value) }}
      accessibilityHint={t('onboarding.ivAdjustHint')}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'increment') bump(1);
        else if (e.nativeEvent.actionName === 'decrement') bump(-1);
        else input.current?.focus();
      }}>
      <Frost radius={28} style={{ paddingVertical: 24, paddingHorizontal: 16, alignItems: 'center', gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
          {btn('−', -1)}
          <TextInput
            ref={input}
            testID={testID}
            accessibilityLabel={label}
            value={text}
            placeholder="—"
            placeholderTextColor={OnScene.faint}
            onFocus={() => {
              typing.current = true;
              // Start clean so "58" never becomes "458".
              setText(value === null ? '' : String(value));
            }}
            onChangeText={(raw) => {
              const digits = raw.replace(/\D/g, '').slice(0, maxLength);
              setText(digits);
              if (!digits) return onChange(null);
              const n = parseInt(digits, 10);
              if (n >= min && n <= max) onChange(n);
            }}
            onEndEditing={(e) => {
              typing.current = false;
              const n = parseInt(String(e.nativeEvent.text ?? text).replace(/\D/g, ''), 10);
              const fixed = Number.isNaN(n) ? null : clamp(n);
              onChange(fixed);
              setText(show(fixed));
            }}
            selectTextOnFocus
            keyboardType="number-pad"
            returnKeyType="done"
            maxLength={maxLength + 1}
            style={{ color: OnScene.text, fontSize: 56, fontWeight: '300', minWidth: 110, textAlign: 'center', fontVariant: ['tabular-nums'] }}
          />
          {btn('+', 1)}
        </View>
        <Text style={{ color: OnScene.soft, fontSize: 15 }}>{unit}</Text>
      </Frost>
    </View>
  );
}
