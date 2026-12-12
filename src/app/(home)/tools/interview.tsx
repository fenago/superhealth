import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconBadge } from '@/components/feature-ui';
import { Icon } from '@/components/calm';
import { FadeIn, GlassButton, PressableScale } from '@/components/glass';
import { MicButton } from '@/components/mic-button';
import { Frost, OnScene, Scene, sceneShadow } from '@/components/scene';
import { Muted } from '@/components/ui';
import { BottomTabInset, Radius, Spacing, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { getFeature, type Feature } from '@/lib/features';
import { loadHousehold, saveHousehold } from '@/lib/household';
import { useLang } from '@/lib/i18n';
import { addFacts, applyProfile, CHECKS, INTERVIEW_KEY, refreshMemory, setMyName } from '@/lib/memory';
import { setNeeds, useNeeds, type NeedId } from '@/lib/needs';
import { usePeople } from '@/lib/people';


const COVERAGE = ['No insurance', 'Insurance, but high deductibles or copays', 'Medicaid', 'Medicare', 'Through work or family', 'Marketplace (Obamacare) plan', 'Not sure'];
const DOCTOR = ['Yes, I have a regular doctor or clinic', 'No regular doctor', 'I only use urgent care or the ER'];
const INCOME: [string, number][] = [
  ['Under $15,000', 12000],
  ['$15,000 – $25,000', 20000],
  ['$25,000 – $40,000', 32000],
  ['$40,000 – $60,000', 50000],
  ['$60,000 – $100,000', 80000],
  ['Over $100,000', 120000],
  ['Prefer not to say', 0],
];
const WORRIES = ['Medical bills I can’t pay', 'My medicine costs too much', 'I skip care because of cost', 'I sometimes skip medicine to make it last', 'Food costs', 'None of these'];
const CONDS = ['c_bp', 'c_sugar', 'c_chol', 'c_weight', 'c_heart', 'c_kidney', 'c_mood', 'c_sleep', 'c_joint', 'c_lactose'];
const FAMILY = ['f_sugar', 'f_heart', 'f_bp', 'f_chol', 'f_colon', 'f_breast', 'f_prostate', 'f_bone'];
const HABITS = ['s_smoke', 's_alc'];
const ABOUT = ['s_kids', 's_care', 's_black'];
const GOALS = ['Lower my blood pressure', 'Get my blood sugar down', 'Lose weight', 'More energy', 'Sleep better', 'Afford my medicine', 'Find a doctor I can afford', 'Get health insurance', 'Feel less stressed', 'Take care of my family'];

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
  allergy: string;
  goals: string[];
  ownWords: string;
};
const EMPTY: A = { name: '', age: '', sex: '', ticks: [], coverage: '', doctor: '', state: 'FL', size: 1, income: '', worries: [], conditionsMore: '', meds: '', noMeds: false, allergy: '', goals: [], ownWords: '' };

/** One question per screen. The 'me'-only screens (name and household money) are skipped for family members. */
const SCREENS = ['name', 'age', 'sex', 'about', 'coverage', 'doctor', 'size', 'income', 'state', 'worries', 'conditions', 'meds', 'allergy', 'family', 'habits', 'goals', 'words', 'done'] as const;
type ScreenId = (typeof SCREENS)[number];
const ME_ONLY: ScreenId[] = ['name', 'size', 'income', 'state'];
const COVERAGE_SF = ['heart', 'dollarsign.circle', 'building.columns', 'checkmark.shield', 'person.3', 'storefront', 'sparkles'];
const DOCTOR_SF = ['stethoscope', 'magnifyingglass', 'cross.case'];

/** The get-to-know-you interview: a few friendly questions, talk or tap, that fill the health memory. */
export default function Interview() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const { lang } = useLang();
  const { people, active } = usePeople();
  const person = people.find((p) => p.id === active)!;
  const isMe = person.id === 'me';
  const savedNeeds = useNeeds();
  const screens = SCREENS.filter((x) => isMe || !ME_ONLY.includes(x));
  const [step, setStep] = useState(0);
  const [a, setA] = useState<A>(EMPTY);
  const [needs] = useState<NeedId[]>(savedNeeds);
  const set = (p: Partial<A>) => setA((x) => ({ ...x, ...p }));
  const toggle = (k: 'ticks' | 'worries' | 'goals', v: string) => setA((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));
  const you = isMe ? 'you' : person.name;
  const your = isMe ? 'your' : `${person.name}’s`;

  useEffect(() => {
    loadHousehold().then((h) => set({ state: h.state || 'FL', size: h.size || 1 }));
  }, []);

  const field = { borderWidth: 0.5, borderColor: c.glassStroke, backgroundColor: c.glassFill, borderRadius: Radius.control, padding: 12, fontSize: 17, color: c.text } as const;
  const say = (k: keyof A) => <MicButton lang={lang} onText={(t) => setA((x) => ({ ...x, [k]: x[k] ? `${x[k]} ${t}` : t }))} />;

  async function save() {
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
    if (ticks.some((t) => t.startsWith('c_'))) n.add('understand');
    setNeeds([...n]);
    await AsyncStorage.setItem(INTERVIEW_KEY, '1');
    await refreshMemory();
  }

  const next = async () => {
    if (screens[step + 1] === 'done') await save();
    setStep((x) => Math.min(x + 1, screens.length - 1));
  };
  /** Skip clears a single-choice answer on this screen, then moves on. */
  const skip = async () => {
    const id = screens[step];
    if (id === 'sex') set({ sex: '' });
    if (id === 'coverage') set({ coverage: '' });
    if (id === 'doctor') set({ doctor: '' });
    if (id === 'income') set({ income: '' });
    await next();
  };

  /** What to do first, from the answers. Plain rules, so it works before the AI is ready. */
  function firstSteps(): Feature[] {
    const ids: string[] = [];
    const noIns = a.coverage === COVERAGE[0] || a.coverage === 'Not sure';
    if (noIns) ids.push('coverage', 'nearby');
    if (a.coverage === COVERAGE[1]) ids.push('cheaper', 'card');
    if (a.worries.some((w) => /bills/.test(w))) ids.push('aid', 'bill');
    if (a.worries.some((w) => /medicine/.test(w))) ids.push('cheaper', 'refills');
    if (a.doctor && !a.doctor.startsWith('Yes')) ids.push('triage', 'nearby');
    if (a.ticks.includes('c_bp') || a.ticks.includes('c_sugar')) ids.push('meter');
    if (a.meds.trim()) ids.push('interactions');
    ids.push('insights', 'health', 'chat');
    return [...new Set(ids)].map((id) => getFeature(id)).filter((f): f is Feature => !!f).slice(0, 5);
  }

  const s: ScreenId = screens[Math.min(step, screens.length - 1)];
  const total = screens.length - 1;
  const required = (s === 'sex' && !a.sex) || (s === 'coverage' && !a.coverage) || (s === 'doctor' && !a.doctor) || (s === 'income' && !a.income);

  const tiles = (opts: { id: string; label: string; sub?: string; sf?: string }[], selected: (id: string) => boolean, onPick: (id: string) => void) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 }}>
      {opts.map((o) => (
        <OptionTile key={o.id} label={o.label} sub={o.sub} sf={o.sf} selected={selected(o.id)} onPress={() => onPick(o.id)} testID={`iv-opt-${o.id}`} />
      ))}
    </View>
  );
  const checkTiles = (ids: string[]) =>
    tiles(
      ids.map((id) => ({ id, label: CHECKS[id] ?? id })),
      (id) => a.ticks.includes(id),
      (id) => toggle('ticks', id),
    );
  const words = (k: 'name' | 'conditionsMore' | 'meds' | 'allergy' | 'ownWords', placeholder: string, opts: { multiline?: boolean; testID?: string } = {}) => (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
      <TextInput
        testID={opts.testID}
        value={a[k]}
        onChangeText={(t) => set(k === 'meds' ? { meds: t, noMeds: false } : { [k]: t })}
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
      title: 'Hi! What should I call you?',
      why: 'I’m your Super Health helper. A few quick questions so I can help with what matters to you. Tap or talk, and skip anything.',
      body: words('name', 'Your first name', { testID: 'iv-name' }),
    },
    age: {
      title: isMe ? `Nice to meet you${a.name ? `, ${a.name}` : ''}. How old are you?` : `How old is ${person.name}?`,
      why: 'Age decides which checkups and tests are recommended.',
      body: <Stepper testID="iv-age" value={a.age ? parseInt(a.age, 10) : null} start={45} min={1} max={110} onChange={(n) => set({ age: String(n) })} unit="years old" />,
    },
    sex: {
      title: isMe ? 'Which applies to you?' : `Which applies to ${person.name}?`,
      why: 'Some screenings are different for women and men.',
      body: tiles(
        [
          { id: 'F', label: 'Female' },
          { id: 'M', label: 'Male' },
        ],
        (id) => a.sex === id,
        (id) => set({ sex: id as 'F' | 'M' }),
      ),
    },
    about: {
      title: 'Any of these?',
      why: 'Optional. Pick any that fit.',
      body: checkTiles(a.sex === 'F' ? ['s_preg', ...ABOUT] : ABOUT),
    },
    coverage: {
      title: `How ${isMe ? 'do you' : `does ${person.name}`} pay for health care?`,
      why: 'No insurance is OK. Super Health was made for exactly that. This helps me find free and low-cost options.',
      body: tiles(
        COVERAGE.map((o, i) => ({ id: o, label: o, sf: COVERAGE_SF[i] })),
        (id) => a.coverage === id,
        (id) => set({ coverage: id }),
      ),
    },
    doctor: {
      title: 'Is there a regular doctor or clinic?',
      body: tiles(
        DOCTOR.map((o, i) => ({ id: o, label: o, sf: DOCTOR_SF[i] })),
        (id) => a.doctor === id,
        (id) => set({ doctor: id }),
      ),
    },
    size: {
      title: 'How many people live in your household?',
      why: 'With income, this decides if you may qualify for free coverage, hospital discounts or cheaper medicine. It stays on this phone.',
      body: <Stepper testID="iv-size" value={a.size} start={1} min={1} max={8} onChange={(n) => set({ size: n })} unit={a.size === 1 ? 'person' : 'people'} plusAtMax />,
    },
    income: {
      title: 'Household income, before taxes, per year',
      why: 'A rough range is enough. It stays on this phone.',
      body: tiles(
        INCOME.map(([l]) => ({ id: l, label: l, sf: l === 'Prefer not to say' ? undefined : 'dollarsign.circle' })),
        (id) => a.income === id,
        (id) => set({ income: id }),
      ),
    },
    state: {
      title: 'Which state do you live in?',
      why: 'Programs and Medicaid rules are different in each state.',
      body: (
        <TextInput
          testID="iv-state"
          value={a.state}
          onChangeText={(t) => set({ state: t.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2) })}
          autoCapitalize="characters"
          placeholder="FL"
          placeholderTextColor={c.textSecondary}
          style={[field, { width: 120, textAlign: 'center', fontSize: 28, fontWeight: '600', alignSelf: 'center' }]}
        />
      ),
    },
    worries: {
      title: 'Any of these worries?',
      why: 'Pick any. Money gets in the way of care for a lot of families.',
      body: tiles(
        WORRIES.map((w) => ({ id: w, label: w })),
        (id) => a.worries.includes(id),
        (id) => toggle('worries', id),
      ),
    },
    conditions: {
      title: `Any health conditions ${isMe ? 'you' : person.name} know${isMe ? '' : 's'} about?`,
      why: 'Tap what fits. Not sure, or haven’t been checked in a while? That’s common, and I can help with that too.',
      body: (
        <View style={{ gap: 14 }}>
          {checkTiles(CONDS)}
          <Text style={[Type.headline, { color: c.text }, sceneShadow]}>Anything else? Say it in your own words</Text>
          {words('conditionsMore', 'e.g. asthma, back surgery last year', { multiline: true })}
        </View>
      ),
    },
    meds: {
      title: `What medicines or supplements ${isMe ? 'do you' : `does ${person.name}`} take?`,
      why: 'Just say them, like “metformin and a baby aspirin”. Names are enough; I’ll check for risky mixes and cheaper options.',
      body: (
        <View style={{ gap: 12 }}>
          {words('meds', 'Medicines, separated by commas', { multiline: true, testID: 'iv-meds' })}
          {tiles([{ id: 'none', label: 'None' }], () => a.noMeds, () => set({ noMeds: !a.noMeds, meds: '' }))}
        </View>
      ),
    },
    allergy: {
      title: 'Allergies to medicines or foods?',
      why: 'Leave it blank if none.',
      body: words('allergy', 'e.g. penicillin, peanuts'),
    },
    family: {
      title: 'Any of these in the family?',
      why: 'Parents, brothers or sisters with any of these? It can mean starting some checkups earlier.',
      body: checkTiles(FAMILY),
    },
    habits: {
      title: 'Habits',
      why: 'No judgment. This only changes which checkups are suggested.',
      body: checkTiles(HABITS),
    },
    goals: {
      title: 'What would you like help with?',
      why: 'Pick any. This shapes what I show you first.',
      body: tiles(
        GOALS.map((g) => ({ id: g, label: g })),
        (id) => a.goals.includes(id),
        (id) => toggle('goals', id),
      ),
    },
    words: {
      title: `In your own words: what would make the biggest difference for ${your} health right now?`,
      why: 'Tap the mic and just talk. Or skip it.',
      body: words('ownWords', 'Tap the mic and just talk', { multiline: true }),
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
        contentContainerStyle={{ paddingHorizontal: Spacing.three, paddingTop: Spacing.two, paddingBottom: s === 'done' ? footerPad + Spacing.four : footerPad + 150, gap: 18 }}>
        {s !== 'done' ? (
          <FadeIn style={{ gap: 18 }}>
            <View style={{ gap: 10 }}>
              <View style={{ height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.22)', overflow: 'hidden' }} accessibilityLabel={`Question ${step + 1} of ${total}`}>
                <View style={{ width: `${((step + 1) / total) * 100}%`, height: '100%', backgroundColor: '#FFFFFF' }} />
              </View>
              <Text style={[Type.footnote, { color: OnScene.soft }, sceneShadow]}>
                {step + 1} of {total}
              </Text>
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
              Thanks{isMe && a.name ? `, ${a.name}` : ''}! Here’s where I’d start
            </Text>
            <Muted style={{ color: OnScene.soft }}>Based on what {you} told me. It’s all saved on this phone, and the AI helper will use it from now on.</Muted>
            {firstSteps().map((f) => (
              <PressableScale key={f.id} accessibilityRole="button" accessibilityLabel={`${f.title}, ${f.tagline}`} haptic="selection" onPress={() => router.push(f.route as never)}>
                <Frost radius={22} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
                  <IconBadge sf={f.sf} emoji={f.icon} size={40} />
                  <View style={{ flex: 1 }}>
                    <Text style={[Type.headline, { color: OnScene.text }]}>{f.title}</Text>
                    <Text style={[Type.footnote, { color: OnScene.soft }]}>{f.tagline}</Text>
                  </View>
                  <Text style={{ color: OnScene.soft, fontSize: 22 }}>›</Text>
                </Frost>
              </PressableScale>
            ))}
            <GlassButton testID="iv-talk" title="Talk to my AI helper" icon="mic.fill" size="lg" onPress={() => router.replace({ pathname: '/tools/chat', params: { q: 'Based on what you know about me, what are the 3 most important things I should do for my health and my wallet this month?' } })} />
            <GlassButton testID="iv-home" title="Go to Today" variant="glass" onPress={() => router.replace('/')} />
            <GlassButton title="See everything I know" variant="glass" onPress={() => router.replace('/tools/memory' as never)} />
          </FadeIn>
        )}
      </ScrollView>

      {s !== 'done' ? (
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: Spacing.three, paddingTop: 12, paddingBottom: footerPad, gap: 6 }}>
          <LinearGradient colors={['rgba(8,10,18,0)', 'rgba(8,10,18,0.72)']} style={StyleSheet.absoluteFill} pointerEvents="none" />
          <GlassButton testID={last ? 'iv-finish' : 'iv-next'} title={last ? 'Finish' : 'Next'} size="lg" disabled={required} onPress={next} />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            {step > 0 ? (
              <PressableScale testID="iv-back" accessibilityRole="button" hitSlop={10} haptic="selection" onPress={() => setStep((x) => Math.max(0, x - 1))} style={{ paddingVertical: 8 }}>
                <Text style={[Type.callout, { color: OnScene.soft }, sceneShadow]}>Back</Text>
              </PressableScale>
            ) : (
              <View />
            )}
            <PressableScale testID="iv-skip" accessibilityRole="button" hitSlop={10} haptic="selection" onPress={skip} style={{ paddingVertical: 8 }}>
              <Text style={[Type.callout, { color: OnScene.soft }, sceneShadow]}>Skip this question</Text>
            </PressableScale>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** A frosted option tile, two to a row. Selected turns solid white with dark text, like Tide. */
function OptionTile({ label, sub, sf, selected, onPress, testID }: { label: string; sub?: string; sf?: string; selected: boolean; onPress: () => void; testID?: string }) {
  const fg = selected ? '#14161F' : OnScene.text;
  const inner = (
    <View style={{ minHeight: 84, padding: 14, gap: 8, justifyContent: 'space-between' }}>
      {sf ? <Icon sf={sf} size={20} color={fg} /> : null}
      <View style={{ gap: 2 }}>
        <Text style={{ color: fg, fontSize: 15.5, fontWeight: '600', lineHeight: 20 }} numberOfLines={3}>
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
      style={{ width: '48.5%' }}>
      {selected ? <View style={{ borderRadius: 20, backgroundColor: '#FFFFFF' }}>{inner}</View> : <Frost radius={20}>{inner}</Frost>}
    </PressableScale>
  );
}

/** A big number with round − and + buttons, for age and household size. Tap the number to type it. */
function Stepper({ value, start, min, max, onChange, unit, plusAtMax, testID }: { value: number | null; start: number; min: number; max: number; onChange: (n: number) => void; unit: string; plusAtMax?: boolean; testID?: string }) {
  const v = value ?? start;
  const clamp = (n: number) => Math.max(min, Math.min(max, n));
  const btn = (label: string, d: number) => (
    <PressableScale accessibilityRole="button" accessibilityLabel={d < 0 ? 'Less' : 'More'} haptic="selection" onPress={() => onChange(clamp(v + d))}>
      <Frost radius={36} style={{ width: 72, height: 72, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: OnScene.text, fontSize: 32, fontWeight: '300' }}>{label}</Text>
      </Frost>
    </PressableScale>
  );
  return (
    <Frost radius={28} style={{ paddingVertical: 24, paddingHorizontal: 16, alignItems: 'center', gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
        {btn('−', -1)}
        <TextInput
          testID={testID}
          value={value === null ? '' : plusAtMax && v >= max ? `${max}+` : String(v)}
          placeholder={String(start)}
          placeholderTextColor={OnScene.faint}
          onChangeText={(t) => {
            const n = parseInt(t.replace(/\D/g, ''), 10);
            if (!Number.isNaN(n)) onChange(clamp(n));
          }}
          keyboardType="number-pad"
          maxLength={3}
          style={{ color: OnScene.text, fontSize: 56, fontWeight: '300', minWidth: 110, textAlign: 'center', fontVariant: ['tabular-nums'] }}
        />
        {btn('+', 1)}
      </View>
      <Text style={{ color: OnScene.soft, fontSize: 15 }}>{unit}</Text>
    </Frost>
  );
}
