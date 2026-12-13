import { LinearGradient } from 'expo-linear-gradient';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/calm';
import { ReliefEdge } from '@/components/celebrate';
import { toolName } from '@/components/feature-ui';
import { LanguageChips } from '@/components/first-run';
import { FadeIn, GlassButton, PressableScale } from '@/components/glass';
import { MicButton } from '@/components/mic-button';
import { Frost, OnScene, Scene, sceneShadow, timeOfDay } from '@/components/scene';
import { BottomTabInset, Colors } from '@/constants/theme';
import { LAB_TESTS, type LabTestId } from '@/data/lab-tests';
import { useT, type MessageKey } from '@/i18n';
import { CARE_COSTS } from '@/lib/care-costs';
import { getFeature, mainTools, type Feature } from '@/lib/features';
import { announce } from '@/lib/haptics';
import { loadHousehold, saveHousehold } from '@/lib/household';
import { useLang } from '@/lib/i18n';
import { addFacts, applyProfile, useMemory } from '@/lib/memory';
import { saveBasics } from '@/lib/profile';
import { setNeeds, useNeeds, type NeedId } from '@/lib/needs';
import { markAnswered, markStartDone, saveZip, START_STEPS, startProgress, useStart, type StartStep } from '@/lib/onboarding';
import { isPinned, togglePin } from '@/lib/pins';
import { money, priceCard } from '@/lib/prices';
import { PROMISES, type PromiseId } from '@/lib/promises';
import { normalize, splitMeds } from '@/lib/rx';
import { celebrate } from '@/lib/wins';

type Screen = StartStep | 'features' | 'reveal';
type Ins = '' | 'none' | 'some' | 'notsure';

const INS: { id: Exclude<Ins, ''>; key: MessageKey; sf: string }[] = [
  { id: 'none', key: 'onboarding.stInsNone', sf: 'heart' },
  { id: 'some', key: 'onboarding.stInsSome', sf: 'dollarsign.circle' },
  { id: 'notsure', key: 'onboarding.stInsNotSure', sf: 'questionmark.circle' },
];
const CONDS: [string, MessageKey][] = [
  ['c_bp', 'onboarding.condBp'],
  ['c_sugar', 'onboarding.condSugar'],
  ['c_chol', 'onboarding.condChol'],
  ['c_heart', 'onboarding.stCondHeart'],
  ['c_kidney', 'onboarding.stCondKidney'],
  ['c_mood', 'onboarding.stCondMood'],
];
const CARE: { id: string; key: MessageKey; sf: string }[] = [
  { id: 'me', key: 'onboarding.stCareMe', sf: 'person' },
  { id: 'kids', key: 'onboarding.stCareKids', sf: 'figure.and.child.holdinghands' },
  { id: 'parent', key: 'onboarding.stCareParent', sf: 'figure.2' },
  { id: 'partner', key: 'onboarding.stCarePartner', sf: 'heart.circle' },
  { id: 'other', key: 'onboarding.stCareOther', sf: 'person.2' },
];
const CARE_FACT: Record<string, string> = {
  kids: 'Cares for their children',
  parent: 'Helps care for an aging parent or relative',
  partner: 'Helps care for their partner',
  other: 'Helps care for someone else',
};
const LAB_CONDS = ['c_sugar', 'c_bp', 'c_chol', 'c_kidney', 'c_heart'];
const LAB_NAME: Partial<Record<LabTestId, MessageKey>> = { a1c: 'onboarding.stLabA1c', lipid: 'onboarding.stLabLipid', cmp: 'onboarding.stLabCmp' };
/** The video-visit shortcut (opens the doctor hub's telehealth card). */
const TELE_ID = 'telehealth';
/** The tools people can pick: the main grid for the three promises and bills, in that order, with a video visit first. */
const PICKABLE: Feature[] = [
  ...[getFeature(TELE_ID)].filter((f): f is Feature => !!f),
  ...(['doctor', 'medicine', 'labs', 'bills'] as const).flatMap((p) =>
    mainTools()
      .filter((f) => f.promise === p)
      .sort((a, b) => (a.tier === 'start' ? -1 : b.tier === 'start' ? 1 : (a.order ?? 99) - (b.order ?? 99))),
  ),
];

type MedPrice = { state: 'none' } | { state: 'loading'; med: string } | { state: 'nope'; med: string } | { state: 'ok'; med: string; low: number; high: number; qty: number };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * "Let's make Super Health yours": the first-run story. One question per screen over the scene,
 * each with why it matters, always skippable. Ends on a reveal of what changed: a real price for
 * their medicine, what a doctor visit costs today, the lab test that fits, and the tools pinned to
 * Home. `?resume=1` (from Home's "Finish your profile") asks only what's still missing.
 */
export default function Start() {
  const t = useT();
  const { lang } = useLang();
  const insets = useSafeAreaInsets();
  const mem = useMemory();
  const start = useStart();
  const savedNeeds = useNeeds();
  const { resume } = useLocalSearchParams<{ resume?: string }>();
  // The screens are fixed when the story opens, so answering one doesn't reshuffle the rest.
  const [screens] = useState<Screen[]>(() => {
    if (resume !== '1') return [...START_STEPS, 'features', 'reveal'];
    const missing = startProgress(mem, start, lang).missing;
    return [...(missing.length ? missing : START_STEPS), 'reveal'];
  });
  const [i, setI] = useState(0);
  const s = screens[Math.min(i, screens.length - 1)];
  const total = screens.filter((x) => x !== 'reveal' && x !== 'features').length;
  const qn = screens.slice(0, i + 1).filter((x) => x !== 'reveal' && x !== 'features').length;

  const [ins, setIns] = useState<Ins>('');
  const [meds, setMeds] = useState('');
  const medsRef = useRef('');
  const [noMeds, setNoMeds] = useState(false);
  const [conds, setConds] = useState<string[]>([]);
  const [zip, setZip] = useState(start.zip);
  const [care, setCare] = useState<string[]>([]);
  const [feats, setFeats] = useState<string[] | null>(null);
  const [pinned, setPinned] = useState<string[]>([]);
  // While the keyboard is up, the footer sits right on top of it (no tab-bar inset).
  const [kb, setKb] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKb(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKb(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const toggle = (list: string[], v: string, only?: string) =>
    list.includes(v) ? list.filter((x) => x !== v) : v === only ? [v] : [...list.filter((x) => x !== only), v];

  /** Tools that fit the answers so far, picked for them up front (they can change it). */
  const suggested = () => {
    const ids: string[] = [];
    // No insurance, or not enough: a low-cost video visit comes first.
    if (ins === 'none' || ins === 'some') ids.push(TELE_ID);
    if (ins === 'none' || ins === 'notsure') ids.push('triage', 'nearby', 'coverage');
    if (ins === 'some') ids.push('cheaper', 'bill');
    if (meds.trim()) ids.push('cheaper', 'refills');
    if (conds.some((c) => LAB_CONDS.includes(c))) ids.push('labtests');
    if (care.some((c) => c !== 'me')) ids.push('reminders');
    if (!ids.length) ids.push('triage', 'cheaper', 'labtests');
    // A few, not everything: Home stays calm.
    return [...new Set(ids)].filter((id) => PICKABLE.some((f) => f.id === id)).slice(0, 4);
  };

  /** Save this screen's answer (nothing if it was left empty). */
  async function save(x: Screen) {
    if (x === 'lang') {
      // The person's language, so You doesn't still ask for it.
      await saveBasics({ lang });
      markAnswered('lang');
    }
    if (x === 'insurance' && ins) {
      // Coverage only (people.insurance, the insurance note): never a condition.
      if (ins === 'none') await applyProfile({ on: ['i_none'] });
      if (ins === 'some') await applyProfile({ on: ['i_under'] });
      if (ins === 'notsure') await saveBasics({ insurance: 'unknown' });
      const text = ins === 'none' ? 'No insurance' : ins === 'some' ? 'Insurance, but high deductibles or copays' : 'Not sure what coverage they have';
      await addFacts([{ kind: 'insurance', text }], 'interview');
      markAnswered('insurance');
    }
    if (x === 'meds') {
      const text = medsRef.current.trim();
      if (text) await applyProfile({ meds: splitMeds(text) });
      else if (noMeds) await addFacts([{ kind: 'med', text: 'Takes no regular medicines' }], 'interview');
      if (text || noMeds) markAnswered('meds');
    }
    if (x === 'conditions' && conds.length) {
      const real = conds.filter((c) => c !== 'none');
      if (real.length) await applyProfile({ on: real });
      markAnswered('conditions');
    }
    if (x === 'zip') saveZip(zip);
    if (x === 'care' && care.length) {
      const ticks = [care.includes('kids') ? 's_kids' : '', care.includes('parent') ? 's_care' : ''].filter(Boolean);
      if (ticks.length) await applyProfile({ on: ticks });
      const facts = care.filter((c) => CARE_FACT[c]).map((c) => ({ kind: 'life', text: CARE_FACT[c] }));
      if (facts.length) await addFacts(facts, 'interview');
      if (care.includes('kids')) {
        const h = await loadHousehold();
        await saveHousehold({ ...h, kids: true });
      }
      markAnswered('care');
    }
    if (x === 'features' && feats) {
      for (const id of [...feats].reverse()) if (!isPinned(id)) await togglePin(id);
      setPinned(feats);
    }
  }

  const finish = () => {
    // Put the right help first on Home and in the hubs.
    const n = new Set<NeedId>(savedNeeds);
    if (ins) n.add('bills');
    if (ins === 'none') n.add('care');
    if (meds.trim()) n.add('medicine');
    if (conds.some((c) => LAB_CONDS.includes(c))) n.add('labs');
    if (n.size !== savedNeeds.length) setNeeds([...n]);
    markStartDone();
  };

  const busy = useRef(false);
  // Each answer is saved once, so Back then Next doesn't write the same fact twice.
  const saved = useRef(new Set<Screen>());
  const go = async (saveIt: boolean) => {
    if (busy.current) return;
    busy.current = true;
    try {
      Keyboard.dismiss();
      // Let the keyboard's last text (dictation, autocorrect) land first.
      await new Promise((r) => setTimeout(r, 100));
      if (saveIt && !saved.current.has(s)) {
        saved.current.add(s);
        await save(s).catch(() => {});
      }
      const next = screens[i + 1];
      if (next === 'features' && feats === null) setFeats(suggested());
      if (next === 'reveal') finish();
      setI((x) => Math.min(x + 1, screens.length - 1));
    } finally {
      busy.current = false;
    }
  };
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const skipAll = () => {
    markStartDone();
    leave();
  };

  const bottom = insets.bottom + BottomTabInset + 12;
  const canNext =
    (s === 'insurance' && !!ins) ||
    (s === 'meds' && (!!meds.trim() || noMeds)) ||
    (s === 'conditions' && conds.length > 0) ||
    (s === 'zip' && zip.length === 5) ||
    (s === 'care' && care.length > 0) ||
    s === 'lang' ||
    s === 'features';

  return (
    <View style={{ flex: 1, backgroundColor: '#2A2229' }}>
      <Stack.Screen options={{ headerShown: false }} />
      <Scene kind={timeOfDay()} />
      {/* The footer is its own area under the scroll view (never over the content) and rides up with the keyboard. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          key={s}
          style={{ flex: 1 }}
          contentInsetAdjustmentBehavior="never"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 20, paddingTop: insets.top + 12, paddingBottom: s === 'reveal' ? bottom + 24 : 24, gap: 18 }}>
          {s !== 'reveal' ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View
                accessible
                accessibilityRole="progressbar"
                accessibilityLabel={s === 'features' ? t('onboarding.stFeatQ') : t('onboarding.stProgress', { n: qn, total })}
                style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.22)', overflow: 'hidden' }}>
                <View style={{ width: `${(Math.min(qn, total) / total) * 100}%`, height: '100%', backgroundColor: '#FFFFFF' }} />
              </View>
              <PressableScale testID="st-skip-all" accessibilityRole="button" accessibilityHint={t('onboarding.stSkipAllHint')} hitSlop={8} haptic="selection" onPress={skipAll} style={{ minHeight: 44, justifyContent: 'center' }}>
                <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '600', ...sceneShadow }}>{t('onboarding.stSkipAll')}</Text>
              </PressableScale>
            </View>
          ) : null}

          {s === 'reveal' ? (
            <Reveal ins={ins} medsText={meds.trim() || mem.form.meds} conds={conds.length ? conds : mem.form.on} pinned={pinned} onHome={leave} />
          ) : (
            <FadeIn style={{ gap: 18 }}>
              {s === 'lang' && i === 0 && resume !== '1' ? (
                <View style={{ gap: 10 }}>
                  <Text style={{ color: OnScene.soft, fontSize: 15, fontWeight: '600', ...sceneShadow }}>{t('onboarding.stKicker')}</Text>
                  <Text style={{ color: OnScene.soft, fontSize: 17, lineHeight: 24, ...sceneShadow }}>{t('onboarding.stIntroBody')}</Text>
                </View>
              ) : null}
              <Question s={s} />
              {s === 'lang' ? (
                <View style={{ gap: 16 }}>
                  <LanguageChips />
                  <Text style={{ color: OnScene.soft, fontSize: 14, lineHeight: 20, ...sceneShadow }}>{t('safety.emergencyLine')}</Text>
                </View>
              ) : null}
              {s === 'insurance' ? (
                <View style={{ gap: 10 }}>
                  {INS.map((o) => (
                    <Option key={o.id} testID={`st-ins-${o.id}`} radio label={t(o.key)} sf={o.sf} on={ins === o.id} onPress={() => setIns(ins === o.id ? '' : o.id)} />
                  ))}
                </View>
              ) : null}
              {s === 'meds' ? (
                <View style={{ gap: 12 }}>
                  <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    <TextInput
                      testID="st-meds"
                      accessibilityLabel={t('onboarding.stMedsQ')}
                      value={meds}
                      onChangeText={(x) => {
                        medsRef.current = x;
                        setMeds(x);
                        if (x) setNoMeds(false);
                      }}
                      onEndEditing={(e) => {
                        if (typeof e.nativeEvent.text !== 'string') return;
                        medsRef.current = e.nativeEvent.text;
                        setMeds(e.nativeEvent.text);
                      }}
                      placeholder={t('onboarding.stMedsPh')}
                      placeholderTextColor={OnScene.faint}
                      autoCapitalize="none"
                      autoCorrect={false}
                      // One line: Return goes on to the next question instead of adding a new line.
                      returnKeyType={meds.trim() ? 'next' : 'done'}
                      submitBehavior="blurAndSubmit"
                      onSubmitEditing={(e) => {
                        const v = e.nativeEvent.text ?? medsRef.current;
                        medsRef.current = v;
                        setMeds(v);
                        if (v.trim()) go(true);
                        else Keyboard.dismiss();
                      }}
                      style={[field, { flex: 1, minHeight: 56 }]}
                    />
                    <MicButton
                      lang={lang}
                      onText={(x) => {
                        const v = meds ? `${meds}, ${x}` : x;
                        medsRef.current = v;
                        setMeds(v);
                        setNoMeds(false);
                      }}
                    />
                  </View>
                  <Option
                    testID="st-meds-none"
                    label={t('onboarding.stMedsNone')}
                    on={noMeds}
                    onPress={() => {
                      setNoMeds(!noMeds);
                      medsRef.current = '';
                      setMeds('');
                    }}
                  />
                </View>
              ) : null}
              {s === 'conditions' ? (
                <View style={{ gap: 10 }}>
                  {CONDS.map(([id, key]) => (
                    <Option key={id} testID={`st-${id}`} label={t(key)} on={conds.includes(id)} onPress={() => setConds(toggle(conds, id, 'none'))} />
                  ))}
                  <Option testID="st-cond-none" label={t('onboarding.stCondNone')} on={conds.includes('none')} onPress={() => setConds(toggle(conds, 'none', 'none'))} />
                </View>
              ) : null}
              {s === 'zip' ? (
                <TextInput
                  testID="st-zip"
                  accessibilityLabel={t('onboarding.stZipLabel')}
                  value={zip}
                  onChangeText={(x) => setZip(x.replace(/\D/g, '').slice(0, 5))}
                  keyboardType="number-pad"
                  returnKeyType="done"
                  maxLength={5}
                  autoComplete="postal-code"
                  textContentType="postalCode"
                  placeholder="33101"
                  placeholderTextColor={OnScene.faint}
                  onSubmitEditing={() => zip.length === 5 && go(true)}
                  style={[field, { width: 180, alignSelf: 'center', textAlign: 'center', fontSize: 32, fontWeight: '600', letterSpacing: 2 }]}
                />
              ) : null}
              {s === 'care' ? (
                <View style={{ gap: 10 }}>
                  {CARE.map((o) => (
                    <Option key={o.id} testID={`st-care-${o.id}`} label={t(o.key)} sf={o.sf} on={care.includes(o.id)} onPress={() => setCare(toggle(care, o.id, 'me'))} />
                  ))}
                </View>
              ) : null}
              {s === 'features' && feats ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 }}>
                  {PICKABLE.map((f) => {
                    const on = feats.includes(f.id);
                    const color = f.promise === 'bills' ? OnScene.text : Colors.dark[PROMISES[f.promise as PromiseId].color];
                    return (
                      <PressableScale
                        key={f.id}
                        testID={`st-feat-${f.id}`}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on }}
                        accessibilityLabel={toolName(f, lang)}
                        haptic="selection"
                        onPress={() => setFeats(toggle(feats, f.id))}
                        style={{ width: '48.5%' }}>
                        <Tile on={on}>
                          <Icon sf={on ? 'checkmark.circle.fill' : (f.sf ?? 'sparkles')} size={20} color={on ? '#14161F' : color} />
                          <Text style={{ color: on ? '#14161F' : OnScene.text, fontSize: 15, fontWeight: '600', lineHeight: 20 }}>{toolName(f, lang)}</Text>
                        </Tile>
                      </PressableScale>
                    );
                  })}
                </View>
              ) : null}
              {s !== 'lang' && s !== 'features' ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Icon sf="lock.fill" size={13} color={OnScene.soft} />
                  <Text style={{ color: OnScene.soft, fontSize: 13, ...sceneShadow }}>{t('onboarding.stPrivate')}</Text>
                </View>
              ) : null}
            </FadeIn>
          )}
        </ScrollView>

        {s !== 'reveal' ? (
          <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: kb ? 12 : bottom, gap: 6 }}>
            <LinearGradient colors={['rgba(8,10,18,0.35)', 'rgba(8,10,18,0.72)']} style={[StyleSheet.absoluteFill, { pointerEvents: 'none' }]} />
            <GlassButton
              testID="st-next"
              title={s === 'lang' && i === 0 && resume !== '1' ? t('onboarding.stGo') : screens[i + 1] === 'reveal' ? t('onboarding.stFinish') : t('onboarding.ivNext')}
              size="lg"
              disabled={!canNext}
              onPress={() => go(true)}
            />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
              {i > 0 ? (
                <PressableScale testID="st-back" accessibilityRole="button" hitSlop={10} haptic="selection" onPress={() => setI((x) => Math.max(0, x - 1))} style={{ minHeight: 44, justifyContent: 'center' }}>
                  <Text style={{ color: OnScene.soft, fontSize: 16, ...sceneShadow }}>{t('onboarding.ivBack')}</Text>
                </PressableScale>
              ) : (
                <View />
              )}
              {s !== 'lang' ? (
                <PressableScale testID="st-skip" accessibilityRole="button" hitSlop={10} haptic="selection" onPress={() => go(false)} style={{ minHeight: 44, justifyContent: 'center' }}>
                  <Text style={{ color: OnScene.soft, fontSize: 16, ...sceneShadow }}>{t('onboarding.ivSkip')}</Text>
                </PressableScale>
              ) : null}
            </View>
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </View>
  );
}

const field = {
  minHeight: 52,
  borderRadius: 16,
  borderWidth: 1,
  borderColor: 'rgba(255,255,255,0.45)',
  backgroundColor: 'rgba(14,16,26,0.46)',
  paddingHorizontal: 14,
  paddingVertical: 12,
  color: OnScene.text,
  fontSize: 18,
} as const;

const Q: Record<Exclude<Screen, 'reveal'>, [MessageKey, MessageKey | null]> = {
  lang: ['onboarding.stLangQ', null],
  insurance: ['onboarding.stInsQ', 'onboarding.stInsWhy'],
  meds: ['onboarding.stMedsQ', 'onboarding.stMedsWhy'],
  conditions: ['onboarding.stCondQ', 'onboarding.stCondWhy'],
  zip: ['onboarding.stZipQ', 'onboarding.stZipWhy'],
  care: ['onboarding.stCareQ', 'onboarding.stCareWhy'],
  features: ['onboarding.stFeatQ', 'onboarding.stFeatWhy'],
};

/** The question, big and light, with its one-line reason. VoiceOver lands on it as a header. */
function Question({ s }: { s: Exclude<Screen, 'reveal'> }) {
  const t = useT();
  const [q, why] = Q[s];
  useEffect(() => {
    announce(t(q));
  }, [q, t]);
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 30, lineHeight: 36, fontWeight: '300', letterSpacing: -0.3, ...sceneShadow }}>
        {t(q)}
      </Text>
      {why ? <Text style={{ color: OnScene.soft, fontSize: 16, lineHeight: 22, ...sceneShadow }}>{t(why)}</Text> : null}
    </View>
  );
}

/** Frosted when off, solid white with dark text when on. */
function Tile({ on, children }: { on: boolean; children: React.ReactNode }) {
  const inner = <View style={{ minHeight: 76, padding: 14, gap: 8, justifyContent: 'space-between' }}>{children}</View>;
  return on ? <View style={{ borderRadius: 20, backgroundColor: '#FFFFFF' }}>{inner}</View> : <Frost radius={20}>{inner}</Frost>;
}

/** One full-width answer. `radio`: one of a set; otherwise a checkbox. */
function Option({ label, sf, on, onPress, radio, testID }: { label: string; sf?: string; on: boolean; onPress: () => void; radio?: boolean; testID?: string }) {
  const fg = on ? '#14161F' : OnScene.text;
  const inner = (
    <View style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 16 }}>
      {sf ? <Icon sf={sf} size={20} color={fg} /> : null}
      <Text style={{ flex: 1, color: fg, fontSize: 17, fontWeight: '600', lineHeight: 22 }}>{label}</Text>
      {on ? <Icon sf="checkmark" size={16} color={fg} /> : null}
    </View>
  );
  return (
    <PressableScale testID={testID} accessibilityRole={radio ? 'radio' : 'checkbox'} accessibilityState={radio ? { selected: on, checked: on } : { checked: on }} accessibilityLabel={label} haptic="selection" onPress={onPress}>
      {on ? <View style={{ borderRadius: 18, backgroundColor: '#FFFFFF' }}>{inner}</View> : <Frost radius={18}>{inner}</Frost>}
    </PressableScale>
  );
}

/**
 * The Disney moment: what changed because they answered. A real (fair cash) price for their first
 * medicine, what a doctor visit costs today, the lab test that fits their conditions, and what got
 * pinned. Every number comes from the app's own price tables or the federal NADAC list; when a
 * price can't be found, it says so honestly and offers the next step instead.
 */
function Reveal({ ins, medsText, conds, pinned, onHome }: { ins: Ins; medsText: string; conds: string[]; pinned: string[]; onHome: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const firstMed = useMemo(() => splitMeds(medsText ?? '')[0] ?? '', [medsText]);
  const [med, setMed] = useState<MedPrice>(firstMed ? { state: 'loading', med: cap(firstMed) } : { state: 'none' });

  useEffect(() => {
    celebrate(t('onboarding.stCelebrate'), '✨');
    // Celebrate once, when the reveal opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!firstMed) return;
    let live = true;
    const timeout = new Promise<null>((r) => setTimeout(() => r(null), 8000));
    const look = (async () => {
      const n = await normalize(firstMed);
      if (!n.ok) return null;
      const product = n.med.chosen ?? n.med.products[0];
      if (!product) return null;
      const card = await priceCard(product, 30);
      if (!card.genericFair || card.perVolume || card.perPack) return null;
      return { med: cap(n.med.ingredient), ...card.genericFair, qty: card.qty };
    })().catch(() => null);
    Promise.race([look, timeout]).then((r) => {
      if (!live) return;
      setMed(r ? { state: 'ok', ...r } : { state: 'nope', med: cap(firstMed) });
      if (r) announce(t('onboarding.stRevealMedPrice', { med: r.med, low: money(r.low), high: money(r.high), qty: r.qty }));
    });
    return () => {
      live = false;
    };
  }, [firstMed, t]);

  const tele = CARE_COSTS.tele;
  const chc = CARE_COSTS.chc;
  const labId: LabTestId = conds.includes('c_sugar') ? 'a1c' : conds.includes('c_kidney') ? 'cmp' : 'lipid';
  const lab = LAB_TESTS.find((x) => x.id === labId);
  const labPrice = lab ? Math.min(...lab.offers.map((o) => o.price)) : 0;
  const pinNames = pinned.map((id) => PICKABLE.find((f) => f.id === id)).flatMap((f) => (f ? [toolName(f, lang)] : []));

  const medLine =
    med.state === 'ok'
      ? t('onboarding.stRevealMedPrice', { med: med.med, low: money(med.low), high: money(med.high), qty: med.qty })
      : med.state === 'loading'
        ? t('onboarding.stRevealMedLooking', { med: med.med })
        : med.state === 'nope'
          ? t('onboarding.stRevealMedNoPrice', { med: med.med })
          : t('onboarding.stRevealMedNone');

  return (
    <View style={{ gap: 14 }}>
      {/* Room for the "Super Health is now yours" banner (drawn at the top of the screen) so it never covers the title. */}
      <FadeIn index={0} style={{ gap: 8, marginTop: 112 }}>
        <Text style={{ color: OnScene.soft, fontSize: 15, fontWeight: '600', ...sceneShadow }}>{t('onboarding.stRevealKicker')}</Text>
        <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 32, lineHeight: 38, fontWeight: '300', letterSpacing: -0.3, ...sceneShadow }}>
          {t('onboarding.stRevealTitle')}
        </Text>
      </FadeIn>
      <FadeIn index={1}>
        <Found id="medicine" testID="st-found-medicine" line={medLine} sub={med.state === 'ok' ? t('onboarding.stRevealMedSub') : undefined} />
      </FadeIn>
      <FadeIn index={2}>
        <Found
          id="doctor"
          testID="st-found-doctor"
          line={t('onboarding.stRevealDoctor', { low: money(tele.low), high: money(tele.high) })}
          sub={ins === 'none' || ins === 'notsure' ? t('onboarding.stRevealDoctorChc', { low: money(chc.low), high: money(chc.high) }) : undefined}
        />
      </FadeIn>
      {lab && LAB_NAME[labId] ? (
        <FadeIn index={3}>
          <Found id="labs" testID="st-found-labs" line={t('onboarding.stRevealLab', { test: t(LAB_NAME[labId]!), price: money(labPrice) })} />
        </FadeIn>
      ) : null}
      {pinNames.length ? (
        <FadeIn index={4}>
          <Frost radius={22} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 }}>
            <Icon sf="pin.fill" size={18} color={OnScene.text} />
            <Text style={{ flex: 1, color: OnScene.text, fontSize: 15, lineHeight: 21, ...sceneShadow }}>{t('onboarding.stRevealPinned', { list: pinNames.join(', ') })}</Text>
          </Frost>
        </FadeIn>
      ) : null}
      <FadeIn index={5} style={{ gap: 10, marginTop: 6 }}>
        <GlassButton testID="st-home" title={t('onboarding.stRevealHome')} size="lg" onPress={onHome} />
        <GlassButton testID="st-interview" title={t('onboarding.stRevealMore')} variant="glass" onPress={() => router.replace('/tools/interview' as never)} />
      </FadeIn>
    </View>
  );
}

/** One "here's what we found" card in the promise's color, opening that promise's hub. */
function Found({ id, line, sub, testID }: { id: PromiseId; line: string; sub?: string; testID?: string }) {
  const p = PROMISES[id];
  const accent = Colors.dark[p.color];
  return (
    <PressableScale testID={testID} accessibilityRole="button" accessibilityLabel={[line, sub].filter(Boolean).join('. ')} haptic="selection" onPress={() => router.push(`/need/${id}` as never)}>
      <Frost radius={22} style={{ position: 'relative', overflow: 'hidden' }}>
        <ReliefEdge color={accent} trigger={line} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 16, paddingLeft: 20, paddingRight: 14 }}>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: Colors.dark[p.soft], alignItems: 'center', justifyContent: 'center' }}>
            <Icon sf={p.sf} size={21} color={accent} />
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ color: OnScene.text, fontSize: 17, fontWeight: '700', lineHeight: 23, ...sceneShadow }}>{line}</Text>
            {sub ? <Text style={{ color: OnScene.soft, fontSize: 14, lineHeight: 19, ...sceneShadow }}>{sub}</Text> : null}
          </View>
          <Icon sf="chevron.right" size={15} color={OnScene.soft} />
        </View>
      </Frost>
    </PressableScale>
  );
}
