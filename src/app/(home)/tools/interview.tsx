import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { IconBadge } from '@/components/feature-ui';
import { GlassButton, GlassCard, PressableScale } from '@/components/glass';
import { MicButton } from '@/components/mic-button';
import { Chip, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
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

const STEPS = ['name', 'about', 'coverage', 'money', 'conditions', 'meds', 'family', 'goals', 'done'] as const;

/** The get-to-know-you interview: a few friendly questions, talk or tap, that fill the health memory. */
export default function Interview() {
  const c = useTheme();
  const { lang } = useLang();
  const { people, active } = usePeople();
  const person = people.find((p) => p.id === active)!;
  const isMe = person.id === 'me';
  const savedNeeds = useNeeds();
  const [step, setStep] = useState(isMe ? 0 : 1);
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
    if (STEPS[step + 1] === 'done') await save();
    setStep((s) => s + 1);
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

  const total = STEPS.length - 1;
  const s = STEPS[step];
  const header = (title: string, why?: string) => (
    <View style={{ gap: 6 }}>
      <Text style={[Type.footnote, { color: c.textSecondary }]}>
        {Math.min(step + 1, total)} of {total}
      </Text>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: c.backgroundSelected, overflow: 'hidden' }}>
        <View style={{ width: `${(Math.min(step + 1, total) / total) * 100}%`, height: '100%', backgroundColor: c.primary }} />
      </View>
      <Text accessibilityRole="header" style={[Type.title1, { color: c.text, marginTop: 6 }]}>
        {title}
      </Text>
      {why ? <Muted>{why}</Muted> : null}
    </View>
  );
  const chips = (ids: string[], k: 'ticks' = 'ticks') => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {ids.map((id) => (
        <Chip key={id} label={CHECKS[id] ?? id} selected={a[k].includes(id)} onPress={() => toggle(k, id)} />
      ))}
    </View>
  );
  const nav = (
    <View style={{ gap: 8, marginTop: 4 }}>
      <GlassButton testID="iv-next" title="Next" size="lg" onPress={next} />
      <GlassButton testID="iv-skip" title="Skip this question" variant="glass" onPress={() => setStep((x) => x + 1)} />
    </View>
  );

  return (
    <Screen noTopInset>
      {s === 'name' ? (
        <>
          {header('Hi! What should I call you?', 'I’m your Super Health helper. A few quick questions so I can help with what matters to you. Tap or talk, and skip anything.')}
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TextInput testID="iv-name" value={a.name} onChangeText={(t) => set({ name: t })} placeholder="Your first name" placeholderTextColor={c.textSecondary} style={[field, { flex: 1 }]} />
            {say('name')}
          </View>
          {nav}
        </>
      ) : null}

      {s === 'about' ? (
        <>
          {header(isMe ? `Nice to meet you${a.name ? `, ${a.name}` : ''}. A little about you?` : `A little about ${person.name}`, 'Age and sex decide which checkups and tests are recommended.')}
          <TextInput testID="iv-age" value={a.age} onChangeText={(t) => set({ age: t.replace(/\D/g, '').slice(0, 3) })} keyboardType="number-pad" placeholder="Age" placeholderTextColor={c.textSecondary} style={field} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Chip label="Female" selected={a.sex === 'F'} onPress={() => set({ sex: 'F' })} />
            <Chip label="Male" selected={a.sex === 'M'} onPress={() => set({ sex: 'M' })} />
          </View>
          <Text style={[Type.headline, { color: c.text }]}>Any of these? (optional)</Text>
          {chips(a.sex === 'F' ? ['s_preg', ...ABOUT] : ABOUT)}
          {nav}
        </>
      ) : null}

      {s === 'coverage' ? (
        <>
          {header(`How ${isMe ? 'do you' : `does ${person.name}`} pay for health care?`, 'No insurance is OK. Super Health was made for exactly that. This helps me find free and low-cost options.')}
          <View style={{ gap: 8 }}>
            {COVERAGE.map((o) => (
              <Chip key={o} label={o} selected={a.coverage === o} onPress={() => set({ coverage: o })} />
            ))}
          </View>
          <Text style={[Type.headline, { color: c.text }]}>Is there a regular doctor or clinic?</Text>
          <View style={{ gap: 8 }}>
            {DOCTOR.map((o) => (
              <Chip key={o} label={o} selected={a.doctor === o} onPress={() => set({ doctor: o })} />
            ))}
          </View>
          {nav}
        </>
      ) : null}

      {s === 'money' ? (
        <>
          {header('Money can get in the way of care', 'This decides if you may qualify for free coverage, hospital discounts or cheaper medicine. It stays on this phone.')}
          {isMe ? (
            <>
              <Text style={[Type.headline, { color: c.text }]}>People in your household</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <Chip key={n} label={n === 8 ? '8+' : String(n)} selected={a.size === n} onPress={() => set({ size: n })} />
                ))}
              </View>
              <Text style={[Type.headline, { color: c.text }]}>Household income, before taxes, per year</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {INCOME.map(([l]) => (
                  <Chip key={l} label={l} selected={a.income === l} onPress={() => set({ income: l })} />
                ))}
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={[Type.headline, { color: c.text }]}>State</Text>
                <TextInput value={a.state} onChangeText={(t) => set({ state: t.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2) })} autoCapitalize="characters" style={[field, { width: 70, textAlign: 'center' }]} />
              </View>
            </>
          ) : null}
          <Text style={[Type.headline, { color: c.text }]}>Any of these worries?</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {WORRIES.map((w) => (
              <Chip key={w} label={w} selected={a.worries.includes(w)} onPress={() => toggle('worries', w)} />
            ))}
          </View>
          {nav}
        </>
      ) : null}

      {s === 'conditions' ? (
        <>
          {header(`Any health conditions ${isMe ? 'you' : person.name} know${isMe ? '' : 's'} about?`, 'Tap what fits. Not sure, or haven’t been checked in a while? That’s common, and I can help with that too.')}
          {chips(CONDS)}
          <Text style={[Type.headline, { color: c.text }]}>Anything else? Say it in your own words</Text>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TextInput value={a.conditionsMore} onChangeText={(t) => set({ conditionsMore: t })} placeholder="e.g. asthma, back surgery last year" placeholderTextColor={c.textSecondary} multiline style={[field, { flex: 1, minHeight: 56 }]} />
            {say('conditionsMore')}
          </View>
          {nav}
        </>
      ) : null}

      {s === 'meds' ? (
        <>
          {header(`What medicines or supplements ${isMe ? 'do you' : `does ${person.name}`} take?`, 'Just say them, like “metformin and a baby aspirin”. Names are enough; I’ll check for risky mixes and cheaper options.')}
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TextInput testID="iv-meds" value={a.meds} onChangeText={(t) => set({ meds: t, noMeds: false })} placeholder="Medicines, separated by commas" placeholderTextColor={c.textSecondary} multiline style={[field, { flex: 1, minHeight: 56 }]} />
            {say('meds')}
          </View>
          <Chip label="None" selected={a.noMeds} onPress={() => set({ noMeds: !a.noMeds, meds: '' })} />
          <Text style={[Type.headline, { color: c.text }]}>Allergies to medicines or foods?</Text>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TextInput value={a.allergy} onChangeText={(t) => set({ allergy: t })} placeholder="e.g. penicillin, peanuts" placeholderTextColor={c.textSecondary} style={[field, { flex: 1 }]} />
            {say('allergy')}
          </View>
          {nav}
        </>
      ) : null}

      {s === 'family' ? (
        <>
          {header('Family and habits', 'Parents, brothers or sisters with any of these? It can mean starting some checkups earlier.')}
          {chips(FAMILY)}
          <Text style={[Type.headline, { color: c.text }]}>Habits (no judgment)</Text>
          {chips(HABITS)}
          {nav}
        </>
      ) : null}

      {s === 'goals' ? (
        <>
          {header('What would you like help with?', 'Pick any. This shapes what I show you first.')}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {GOALS.map((g) => (
              <Chip key={g} label={g} selected={a.goals.includes(g)} onPress={() => toggle('goals', g)} />
            ))}
          </View>
          <Text style={[Type.headline, { color: c.text }]}>In your own words: what would make the biggest difference for {your} health right now?</Text>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TextInput value={a.ownWords} onChangeText={(t) => set({ ownWords: t })} placeholder="Tap the mic and just talk" placeholderTextColor={c.textSecondary} multiline style={[field, { flex: 1, minHeight: 72 }]} />
            {say('ownWords')}
          </View>
          <GlassButton testID="iv-finish" title="Finish" size="lg" onPress={next} />
        </>
      ) : null}

      {s === 'done' ? (
        <>
          <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
            Thanks{isMe && a.name ? `, ${a.name}` : ''}! Here’s where I’d start
          </Text>
          <Muted>Based on what {you} told me. It’s all saved on this phone, and the AI helper will use it from now on.</Muted>
          {firstSteps().map((f) => (
            <PressableScale key={f.id} accessibilityRole="button" accessibilityLabel={`${f.title}, ${f.tagline}`} haptic="selection" onPress={() => router.push(f.route as never)}>
              <GlassCard interactive padding={14} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <IconBadge sf={f.sf} emoji={f.icon} size={40} />
                <View style={{ flex: 1 }}>
                  <Text style={[Type.headline, { color: c.text }]}>{f.title}</Text>
                  <Text style={[Type.footnote, { color: c.textSecondary }]}>{f.tagline}</Text>
                </View>
                <Text style={{ color: c.textSecondary, fontSize: 22 }}>›</Text>
              </GlassCard>
            </PressableScale>
          ))}
          <GlassButton testID="iv-talk" title="Talk to my AI helper" icon="mic.fill" size="lg" onPress={() => router.replace({ pathname: '/tools/chat', params: { q: 'Based on what you know about me, what are the 3 most important things I should do for my health and my wallet this month?' } })} />
          <GlassButton testID="iv-home" title="Go to Today" variant="glass" onPress={() => router.replace('/')} />
          <GlassButton title="See everything I know" variant="glass" onPress={() => router.replace('/tools/memory' as never)} />
        </>
      ) : null}
    </Screen>
  );
}
