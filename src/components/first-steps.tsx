import { router } from 'expo-router';
import { Fragment, useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';

import { AddToCalendar } from '@/components/add-to-calendar';
import { Icon } from '@/components/calm';
import { ReliefEdge } from '@/components/celebrate';
import { PressableScale, useReduceMotion } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { Colors } from '@/constants/theme';
import { LAB_TESTS, type LabTestId } from '@/data/lab-tests';
import { useT, type MessageKey, type TFn } from '@/i18n';
import { CARE_COSTS } from '@/lib/care-costs';
import { announce, success } from '@/lib/haptics';
import { isAvailable as healthAvailable } from '@/lib/health-source';
import { useMemory } from '@/lib/memory';
import { useNeeds, type NeedId } from '@/lib/needs';
import {
  checkStep,
  FIRST_STEPS,
  hidePlan,
  linkHealth,
  openStep,
  planComplete,
  refreshHealthLink,
  skipHealthCard,
  startPlan,
  useHealthLink,
  usePlan,
  type FirstStepId,
  type HealthKind,
} from '@/lib/onboarding';
import { money, priceCard } from '@/lib/prices';
import { PROMISES } from '@/lib/promises';
import { normalize, splitMeds } from '@/lib/rx';
import { quiet, useQuiet } from '@/lib/quiet';
import AsyncStorage from '@/lib/store';
import { celebrate, useWins } from '@/lib/wins';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What the plan knows about the person. The story passes its fresh answers; Home reads the profile. `lead`: the step to put first. */
export type PlanFacts = { uninsured?: boolean; meds?: string; conds?: string[]; lead?: FirstStepId };

/** The reason a person came, as a plan step (bills has no step of its own). */
const NEED_STEP: Partial<Record<NeedId, FirstStepId>> = { medicine: 'medicine', labs: 'labs', doctor: 'doctor', care: 'doctor', sick: 'doctor' };

/**
 * The person's own reason leads the plan (first-time audit: the medicine she typed was step 3 of 3).
 * A medicine they named comes first; else the first reason they picked; else the usual order.
 */
export function orderSteps<T extends { id: FirstStepId }>(steps: T[], lead: FirstStepId | undefined, hasMed: boolean, needs: NeedId[]): T[] {
  const first = lead ?? (hasMed ? 'medicine' : needs.map((n) => NEED_STEP[n]).find(Boolean));
  if (!first) return steps;
  return [...steps.filter((s) => s.id === first), ...steps.filter((s) => s.id !== first)];
}

function usePlanFacts(over: PlanFacts = {}) {
  const mem = useMemory();
  const f = mem.form;
  const fact = (k: string, re: RegExp) => mem.facts.some((x) => x.kind === k && re.test(x.text));
  const uninsured = over.uninsured ?? (f.on.includes('i_none') || fact('insurance', /^No insurance|^Not sure/));
  const medFact = mem.facts.find((x) => x.kind === 'med' && !/^Takes no/i.test(x.text))?.text ?? '';
  const meds = over.meds || f.meds || medFact;
  const conds = over.conds?.length ? over.conds : f.on;
  const age = parseInt(f.age, 10);
  return { uninsured, firstMed: splitMeds(meds ?? '')[0] ?? '', tests: labsFor(conds, Number.isFinite(age) ? age : undefined) };
}

/**
 * The blood tests that fit: A1C for blood sugar, cholesterol for heart, blood pressure or
 * cholesterol, a kidney and liver panel for kidney or blood pressure. With no conditions, the two
 * common adult checks (cholesterol, and A1C from 35). At most two, so the step stays short.
 * CLINICAL REVIEW: same mapping as the story's reveal, plus the age rule.
 */
export function labsFor(conds: string[], age?: number): LabTestId[] {
  const out: LabTestId[] = [];
  if (conds.includes('c_sugar')) out.push('a1c');
  if (conds.some((c) => ['c_chol', 'c_heart', 'c_bp'].includes(c))) out.push('lipid');
  if (conds.some((c) => ['c_kidney', 'c_bp'].includes(c))) out.push('cmp');
  if (!out.length) out.push('lipid', ...(age == null || age >= 35 ? (['a1c'] as LabTestId[]) : []));
  return out.slice(0, 2);
}

const lowest = (id: LabTestId) => Math.min(...(LAB_TESTS.find((x) => x.id === id)?.offers.map((o) => o.price) ?? [0]));

type MedAha = { state: 'none' } | { state: 'loading'; med: string } | { state: 'nope'; med: string } | { state: 'ok'; med: string; low: number; high: number; qty: number; brand?: number };
const AHA_KEY = 'hsl-first-med-v1';
const ahaCache = new Map<string, MedAha>();

/** A fair cash price for their first medicine (and the brand's, for the "aha"). Cached on the phone. */
function useMedAha(firstMed: string): MedAha {
  const key = firstMed.toLowerCase();
  const [res, setRes] = useState<{ key: string; aha: MedAha } | null>(null);
  useEffect(() => {
    if (!key || ahaCache.get(key)?.state === 'ok' || ahaCache.get(key)?.state === 'nope') return;
    let live = true;
    (async () => {
      const saved = await AsyncStorage.getItem(AHA_KEY).catch(() => null);
      const s = saved ? (JSON.parse(saved) as { key: string; aha: MedAha }) : null;
      if (s?.key === key && s.aha.state === 'ok') return s.aha;
      const look = (async (): Promise<MedAha> => {
        const n = await normalize(firstMed);
        if (!n.ok) return { state: 'nope', med: cap(firstMed) };
        const product = n.med.chosen ?? n.med.products[0];
        if (!product) return { state: 'nope', med: cap(firstMed) };
        const card = await priceCard(product, 30);
        if (!card.genericFair || card.perVolume || card.perPack) return { state: 'nope', med: cap(n.med.ingredient) };
        const brand = card.brandFair && card.brandFair.low > card.genericFair.high ? card.brandFair.low : undefined;
        return { state: 'ok', med: cap(n.med.ingredient), ...card.genericFair, qty: card.qty, brand };
      })().catch((): MedAha => ({ state: 'nope', med: cap(firstMed) }));
      const timeout = new Promise<MedAha>((r) => setTimeout(() => r({ state: 'nope', med: cap(firstMed) }), 8000));
      const r = await Promise.race([look, timeout]);
      if (r.state === 'ok') AsyncStorage.setItem(AHA_KEY, JSON.stringify({ key, aha: r })).catch(() => {});
      return r;
    })().then((aha) => {
      ahaCache.set(key, aha);
      if (live) setRes({ key, aha });
    });
    return () => {
      live = false;
    };
  }, [key, firstMed]);
  if (!key) return { state: 'none' };
  if (res?.key === key) return res.aha;
  return ahaCache.get(key) ?? { state: 'loading', med: cap(firstMed) };
}

type Step = { id: FirstStepId; title: string; line: string; sub?: string; href: string };

function buildSteps(t: TFn, facts: ReturnType<typeof usePlanFacts>, aha: MedAha): Step[] {
  const tele = CARE_COSTS.tele;
  const range = { low: money(tele.low), high: money(tele.high) };
  const tests = facts.tests;
  const price = Math.min(...tests.map(lowest));
  const medLine =
    aha.state === 'ok'
      ? t('steps.s3Price', { med: aha.med, low: money(aha.low), high: money(aha.high), qty: aha.qty })
      : aha.state === 'loading'
        ? t('steps.s3Looking', { med: aha.med })
        : aha.state === 'nope'
          ? t('steps.s3NoPrice', { med: aha.med })
          : t('steps.s3None');
  const medSub = aha.state === 'ok' ? [aha.brand ? t('steps.s3Brand', { brand: money(aha.brand) }) : '', t('steps.s3Aha')].filter(Boolean).join(' ') : undefined;
  const medName = aha.state === 'none' ? '' : aha.med;
  return [
    { id: 'doctor', title: t('steps.s1Title'), line: t(facts.uninsured ? 'steps.s1Uninsured' : 'steps.s1Insured', range), href: '/doctor?tele=1' },
    {
      id: 'labs',
      title: t('steps.s2Title'),
      line: t('steps.s2Tests', { tests: tests.map((id) => t(`labs.t_${id}` as MessageKey)).join(', '), price: money(price) }),
      href: `/tools/lab-tests?test=${tests[0]}`,
    },
    { id: 'medicine', title: t('steps.s3Title'), line: medLine, sub: medSub, href: medName ? `/tools/cheaper?q=${encodeURIComponent(medName)}` : '/tools/cheaper' },
  ];
}

/**
 * "Your first three steps": a checkable path, one step per promise, personalized from the profile.
 * Tapping a step opens the real flow (and marks it "opened", so it then asks "Did you do it?");
 * tapping the circle checks it off with a small celebration. Saved on the phone. The medicine step
 * also checks itself when a saving is recorded in Lower prices. Reduce Motion: no bounce or glow.
 */
export function FirstSteps({ facts: over, home }: { facts?: PlanFacts; home?: boolean }) {
  const t = useT();
  const plan = usePlan();
  const wins = useWins();
  const facts = usePlanFacts(over);
  const needs = useNeeds();
  const aha = useMedAha(facts.firstMed);
  const steps = orderSteps(buildSteps(t, facts, aha), over?.lead, !!facts.firstMed, needs);
  const doneCount = FIRST_STEPS.filter((s) => plan.done[s]).length;

  useEffect(() => {
    startPlan();
  }, [plan.loaded]);
  // A recorded medicine saving (Lower prices) after the plan started checks the medicine step.
  useEffect(() => {
    if (!plan.since || plan.done.medicine) return;
    if (wins.some((w) => w.t >= plan.since && w.emoji === '💊')) checkStep('medicine');
  }, [wins, plan.since, plan.done.medicine]);

  const toggle = (s: Step) => {
    const on = !plan.done[s.id];
    checkStep(s.id, on);
    if (on) {
      success();
      const all = doneCount + 1 === FIRST_STEPS.length;
      celebrate(all ? t('steps.planAllDone') : t('steps.stepCelebrate'), all ? '🌟' : '✅');
      announce(all ? t('steps.planAllDone') : t('steps.stepCelebrate'));
    }
  };

  const progress = t('steps.planProgress', { done: doneCount, total: FIRST_STEPS.length });
  return (
    <Frost radius={24} style={{ padding: 16, gap: 14 }}>
      <View testID="first-steps" style={{ gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: OnScene.soft, fontSize: 14, fontWeight: '600', ...sceneShadow }}>{t('steps.planKicker')}</Text>
            <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 22, fontWeight: '700', ...sceneShadow }}>
              {planComplete(plan) ? t('steps.planAllDone') : t('steps.planTitle')}
            </Text>
          </View>
          <Text
            accessibilityLabel={progress}
            style={{ color: OnScene.text, fontSize: 14, fontWeight: '700', paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.16)', ...sceneShadow }}>
            {progress}
          </Text>
        </View>
        {!planComplete(plan) ? <Text style={{ color: OnScene.soft, fontSize: 15, lineHeight: 21, ...sceneShadow }}>{t('steps.planWhy')}</Text> : null}
        <View>
          {steps.map((s, i) => (
            <Fragment key={s.id}>
            <StepRow
              n={i + 1}
              step={s}
              done={!!plan.done[s.id]}
              opened={!!plan.opened[s.id]}
              nextDone={i < steps.length - 1 ? !!plan.done[steps[i + 1].id] : undefined}
              onToggle={() => toggle(s)}
              onOpen={() => {
                openStep(s.id);
                router.push(s.href as never);
              }}
            />
            {/* Once a lab or visit step is opened (and probably booked), offer to put it on the calendar. */}
            {(s.id === 'labs' || s.id === 'doctor') && plan.opened[s.id] && !plan.done[s.id] ? (
              <View style={{ marginStart: 56, marginTop: -6, marginBottom: 8 }}>
                <AddToCalendar kind={s.id === 'labs' ? 'lab' : 'video'} pickTime variant="link" color={OnScene.text} testID={`first-step-cal-${s.id}`} />
              </View>
            ) : null}
            </Fragment>
          ))}
        </View>
        {home ? (
          <PressableScale
            testID="first-steps-hide"
            accessibilityRole="button"
            accessibilityHint={t('steps.planHideHint')}
            haptic="selection"
            onPress={() => hidePlan()}
            style={{ alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 }}>
            <Text style={{ color: OnScene.soft, fontSize: 15, fontWeight: '600', ...sceneShadow }}>{t('steps.planHide')}</Text>
          </PressableScale>
        ) : null}
      </View>
    </Frost>
  );
}

/** One stop on the path: the check circle (its own button) on a line to the next stop, then the step. */
function StepRow({ n, step, done, opened, nextDone, onToggle, onOpen }: { n: number; step: Step; done: boolean; opened: boolean; nextDone?: boolean; onToggle: () => void; onOpen: () => void }) {
  const t = useT();
  const reduce = useReduceMotion();
  const p = PROMISES[step.id];
  const accent = Colors.dark[p.color];
  const pop = useSharedValue(1);
  const fill = useSharedValue(done ? 1 : 0);
  useEffect(() => {
    if (reduce) {
      fill.set(done ? 1 : 0);
      return;
    }
    fill.set(withTiming(done ? 1 : 0, { duration: 420, easing: Easing.out(Easing.cubic) }));
    if (done) pop.set(withSequence(withTiming(1.22, { duration: 140 }), withSpring(1, { damping: 9, stiffness: 220 })));
  }, [done, reduce, pop, fill]);
  const circle = useAnimatedStyle(() => ({ transform: [{ scale: pop.get() }] }));
  const line = useAnimatedStyle(() => ({ height: `${fill.get() * 100}%` }));
  const isLast = nextDone === undefined;

  return (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      {/* The path: circle, then a line down to the next step that fills in white when this one is done. */}
      <View style={{ width: 44, alignItems: 'center' }}>
        <PressableScale
          testID={`first-step-check-${step.id}`}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: done }}
          accessibilityLabel={t('steps.stepCheck', { step: step.title })}
          haptic="selection"
          onPress={onToggle}
          style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Animated.View
            style={[
              { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: done ? '#FFFFFF' : accent, backgroundColor: done ? '#FFFFFF' : Colors.dark[p.soft] },
              circle,
            ]}>
            {done ? <Icon sf="checkmark" size={17} color="#14161F" /> : <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: '800' }}>{n}</Text>}
          </Animated.View>
        </PressableScale>
        {!isLast ? (
          <View accessible={false} style={{ flex: 1, width: 3, minHeight: 18, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.22)', overflow: 'hidden' }}>
            <Animated.View style={[{ width: '100%', backgroundColor: '#FFFFFF' }, line]} />
          </View>
        ) : null}
      </View>
      <PressableScale
        testID={`first-step-${step.id}`}
        accessibilityRole="button"
        accessibilityLabel={[step.title, done ? t('steps.stepDone') : '', step.line, step.sub].filter(Boolean).join('. ')}
        accessibilityHint={t('steps.stepHint')}
        haptic="selection"
        onPress={onOpen}
        style={{ flex: 1, marginBottom: isLast ? 0 : 12 }}>
        <View style={{ position: 'relative', overflow: 'hidden', borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.08)' }}>
          {done ? <ReliefEdge color={accent} trigger={String(done)} width={4} /> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingStart: 14, paddingEnd: 10 }}>
            <View style={{ flex: 1, gap: 3 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon sf={p.sf} size={15} color={accent} />
                <Text style={{ flex: 1, color: OnScene.text, fontSize: 17, fontWeight: '700', lineHeight: 22, opacity: done ? 0.75 : 1, textDecorationLine: done ? 'line-through' : 'none', ...sceneShadow }}>
                  {step.title}
                </Text>
              </View>
              <Text style={{ color: OnScene.text, fontSize: 15, lineHeight: 21, ...sceneShadow }}>{step.line}</Text>
              {step.sub ? <Text style={{ color: OnScene.soft, fontSize: 14, lineHeight: 19, fontWeight: '600', ...sceneShadow }}>{step.sub}</Text> : null}
              {opened && !done ? <Text style={{ color: OnScene.soft, fontSize: 13.5, lineHeight: 18, fontStyle: 'italic', ...sceneShadow }}>{t('steps.stepDid')}</Text> : null}
            </View>
            <Icon sf="chevron.right" size={14} color={OnScene.soft} />
          </View>
        </View>
      </PressableScale>
    </View>
  );
}

const KIND_KEY: Record<HealthKind, MessageKey> = {
  steps: 'steps.kSteps',
  heart: 'steps.kHeart',
  bp: 'steps.kBp',
  weight: 'steps.kWeight',
  sleep: 'steps.kSleep',
  glucose: 'steps.kGlucose',
};
export const kindList = (t: TFn, kinds: HealthKind[]) => kinds.map((k) => t(KIND_KEY[k])).join(', ');
/** The icons shown under "Connect Apple Health" (Health Connect on Android), one per kind of number it brings in. */
export const HEALTH_ICONS: [string, MessageKey][] = [
  ['figure.walk', 'steps.kSteps'],
  ['heart.fill', 'steps.kHeart'],
  ['waveform.path.ecg', 'steps.kBp'],
  ['scalemass', 'steps.kWeight'],
  ['bed.double.fill', 'steps.kSleep'],
  ['drop.fill', 'steps.kGlucose'],
];

/** A row of small labeled icons: what Apple Health or Health Connect brings in. */
export function HealthKinds() {
  const t = useT();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {HEALTH_ICONS.map(([sf, key]) => (
        <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.14)' }}>
          <Icon sf={sf} size={14} color={OnScene.text} />
          <Text style={{ color: OnScene.text, fontSize: 14, fontWeight: '600', ...sceneShadow }}>{t(key)}</Text>
        </View>
      ))}
    </View>
  );
}

const WEEK = 7 * 86_400_000;

/**
 * Home's "Connect Apple Health": until it's connected, what it brings in and one button. After
 * connecting here or in the story, for a week: what actually came in, and a way to see the numbers.
 * iPhone (Apple Health) and Android (Health Connect); the catalog words say the right name.
 * Not shown on web or Expo Go.
 */
export function HealthCard() {
  const t = useT();
  const hl = useHealthLink();
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());
  const available = healthAvailable();
  const quietNow = useQuiet('health');
  const recent = hl.linked && hl.at > 0 && now - hl.at < WEEK;
  useEffect(() => {
    if (recent) refreshHealthLink().catch(() => {});
    // Read once when Home shows it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!available || !hl.loaded || hl.skipped) return null;
  if (hl.linked && !recent) return null;
  if (!hl.linked && quietNow) return null;

  if (hl.linked) {
    return (
      <PressableScale testID="health-connected" accessibilityRole="button" haptic="selection" onPress={() => router.push('/tools/health' as never)}>
        <Frost radius={22} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
          <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,90,110,0.22)', alignItems: 'center', justifyContent: 'center' }}>
            <Icon sf="heart.fill" size={19} color="#FF6B81" />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: '700', ...sceneShadow }}>{t('steps.hConnected')}</Text>
            <Text style={{ color: OnScene.soft, fontSize: 14, lineHeight: 19, ...sceneShadow }}>{hl.got.length ? t('steps.hGot', { list: kindList(t, hl.got) }) : t('steps.hNothing')}</Text>
            <Text style={{ color: OnScene.text, fontSize: 14, fontWeight: '600', ...sceneShadow }}>{t('steps.hSee')} ›</Text>
          </View>
        </Frost>
      </PressableScale>
    );
  }

  return (
    <Frost radius={22} style={{ padding: 16, gap: 12 }}>
      <View testID="health-card" style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Icon sf="heart.fill" size={20} color="#FF6B81" />
          <Text accessibilityRole="header" style={{ flex: 1, color: OnScene.text, fontSize: 18, fontWeight: '700', ...sceneShadow }}>
            {t('steps.hTitle')}
          </Text>
        </View>
        <Text style={{ color: OnScene.soft, fontSize: 15, lineHeight: 21, ...sceneShadow }}>{t('steps.hWhat')}</Text>
        <HealthKinds />
        <Text style={{ color: OnScene.soft, fontSize: 13.5, lineHeight: 19, ...sceneShadow }}>{t('steps.hPrivate')}</Text>
        {Platform.OS === 'ios' ? <Text style={{ color: OnScene.soft, fontSize: 13.5, lineHeight: 19, ...sceneShadow }}>{t('steps.hHow')}</Text> : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <PressableScale
            testID="health-connect"
            accessibilityRole="button"
            haptic="selection"
            disabled={busy}
            onPress={async () => {
              setBusy(true);
              try {
                const got = await linkHealth();
                success();
                announce(got.length ? t('steps.hGot', { list: kindList(t, got) }) : t('steps.hConnected'));
              } finally {
                setBusy(false);
              }
            }}
            style={{ minHeight: 44, paddingHorizontal: 18, justifyContent: 'center', borderRadius: 999, backgroundColor: '#FFFFFF', opacity: busy ? 0.6 : 1 }}>
            <Text style={{ color: '#14161F', fontSize: 16, fontWeight: '700' }}>{t('steps.hConnect')}</Text>
          </PressableScale>
          <View style={{ flex: 1 }} />
          <PressableScale testID="health-later" accessibilityRole="button" hitSlop={6} haptic="selection" onPress={() => { skipHealthCard(); quiet('health').catch(() => {}); }} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 }}>
            <Text style={{ color: OnScene.soft, fontSize: 15, fontWeight: '600', ...sceneShadow }}>{t('steps.hNotNow')}</Text>
          </PressableScale>
        </View>
      </View>
    </Frost>
  );
}
