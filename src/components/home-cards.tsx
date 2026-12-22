import { router } from 'expo-router';
import { useState, useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { toolName, toolTagline } from '@/components/feature-ui';
import { FirstSteps, HealthCard } from '@/components/first-steps';
import { PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { useT, type MessageKey } from '@/i18n';
import { getFeature, mainTools, type Feature } from '@/lib/features';
import { useLang } from '@/lib/i18n';
import { useMemory } from '@/lib/memory';
import { startProgress, START_STEPS, usePlan, useStart, type StartStep } from '@/lib/onboarding';
import { usePeople } from '@/lib/people';
import { usePins } from '@/lib/pins';
import { snoozeCheckIn } from '@/lib/profile-checkin';
import { quiet, useQuiet } from '@/lib/quiet';
import { useCare } from '@/lib/use-care';

const STEP_NAME: Record<StartStep, MessageKey> = {
  lang: 'home.finishLang',
  insurance: 'home.finishInsurance',
  meds: 'home.finishMeds',
  conditions: 'home.finishConditions',
  zip: 'home.finishZip',
  care: 'home.finishCare',
};

/** "Not now" hides the card now and quiets profile asks everywhere for two weeks (lib/quiet.ts). */
let finishHidden = false;
const hideSubs = new Set<() => void>();
const hideFinish = () => {
  finishHidden = true;
  hideSubs.forEach((f) => f());
  quiet('profile').catch(() => {});
};
const useFinishHidden = () =>
  useSyncExternalStore(
    (l) => {
      hideSubs.add(l);
      return () => hideSubs.delete(l);
    },
    () => finishHidden,
  );

/**
 * Home's "Finish your profile": how many of the six basics are known (3 of 6 done), what's next,
 * and two ways to finish: answer the next questions (the short story, missing steps only) or just
 * talk. Gone once all six are known.
 */
export function FinishProfileCard() {
  const t = useT();
  const { lang } = useLang();
  const mem = useMemory();
  const start = useStart();
  const hidden = useFinishHidden();
  const quietNow = useQuiet('profile');
  if (hidden || quietNow || !start.loaded || !mem.loaded) return null;
  const { done, missing } = startProgress(mem, start, lang);
  if (!missing.length) return null;
  const total = START_STEPS.length;
  const progress = t('home.finishProgress', { done: done.length, total });
  return (
    <Frost radius={24} style={{ padding: 16, gap: 12 }}>
      <View testID="finish-profile" style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Icon sf="person.crop.circle.badge.plus" size={22} color={OnScene.text} />
          <Text accessibilityRole="header" style={{ flex: 1, color: OnScene.text, fontSize: 18, fontWeight: '700', ...sceneShadow }}>
            {t('home.finishTitle')}
          </Text>
          <Text style={{ color: OnScene.soft, fontSize: 14, fontWeight: '600', ...sceneShadow }}>{progress}</Text>
        </View>
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={t('home.finishTitle')}
          accessibilityValue={{ min: 0, max: total, now: done.length, text: progress }}
          style={{ flexDirection: 'row', gap: 4 }}>
          {START_STEPS.map((s) => (
            <View key={s} style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: done.includes(s) ? '#FFFFFF' : 'rgba(255,255,255,0.25)' }} />
          ))}
        </View>
        <Text style={{ color: OnScene.soft, fontSize: 15, lineHeight: 21, ...sceneShadow }}>
          {t('home.finishWhy')} {t('home.finishNext', { step: t(STEP_NAME[missing[0]]) })}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <PressableScale
            testID="finish-go"
            accessibilityRole="button"
            accessibilityHint={t('home.finishGoHint')}
            haptic="selection"
            onPress={() => router.push('/start?resume=1' as never)}
            style={{ minHeight: 44, paddingHorizontal: 18, justifyContent: 'center', borderRadius: 999, backgroundColor: '#FFFFFF' }}>
            <Text style={{ color: '#14161F', fontSize: 16, fontWeight: '700' }}>{t('home.finishGo')}</Text>
          </PressableScale>
          <PressableScale
            testID="finish-talk"
            accessibilityRole="button"
            accessibilityHint={t('home.finishTalkHint')}
            haptic="selection"
            onPress={() => router.push('/you/tell' as never)}
            style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)' }}>
            <Icon sf="mic.fill" size={15} color={OnScene.text} />
            <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: '600', ...sceneShadow }}>{t('home.finishTalk')}</Text>
          </PressableScale>
          <View style={{ flex: 1 }} />
          <PressableScale testID="finish-later" accessibilityRole="button" hitSlop={6} haptic="selection" onPress={hideFinish} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 }}>
            <Text style={{ color: OnScene.soft, fontSize: 15, fontWeight: '600', ...sceneShadow }}>{t('home.finishLater')}</Text>
          </PressableScale>
        </View>
      </View>
    </Frost>
  );
}

/**
 * Home's check-in card, once the first profile is done: "3 quick questions for you", every couple
 * of days when there's something worth asking (profile-checkin.ts). Start, Just tell me, or Not now
 * (back in 2 days).
 */
export function CheckInHomeCard() {
  const t = useT();
  const { lang } = useLang();
  const mem = useMemory();
  const start = useStart();
  const { active } = usePeople();
  const { care, reload } = useCare(active);
  const [later, setLater] = useState(false);
  const quietNow = useQuiet('profile');
  if (later || quietNow || !start.loaded || !start.done || !mem.loaded || !care?.checkInDue || !care.questions.length) return null;
  // The first profile comes first: this waits until "Finish your profile" is done.
  if (startProgress(mem, start, lang).missing.length) return null;
  return (
    <Frost radius={24} style={{ padding: 16, gap: 12 }}>
      <View testID="home-checkin" style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Icon sf="checklist" size={22} color={OnScene.text} />
          <Text accessibilityRole="header" style={{ flex: 1, color: OnScene.text, fontSize: 18, fontWeight: '700', ...sceneShadow }}>
            {t('care.ciHomeTitle', { count: care.questions.length })}
          </Text>
        </View>
        <Text style={{ color: OnScene.soft, fontSize: 15, lineHeight: 21, ...sceneShadow }}>{t('care.ciHomeSub')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <PressableScale
            testID="home-checkin-start"
            accessibilityRole="button"
            haptic="selection"
            onPress={() => router.push('/you/checkin' as never)}
            style={{ minHeight: 44, paddingHorizontal: 18, justifyContent: 'center', borderRadius: 999, backgroundColor: '#FFFFFF' }}>
            <Text style={{ color: '#14161F', fontSize: 16, fontWeight: '700' }}>{t('care.ciStart')}</Text>
          </PressableScale>
          <PressableScale
            testID="home-checkin-talk"
            accessibilityRole="button"
            accessibilityHint={t('home.finishTalkHint')}
            haptic="selection"
            onPress={() => router.push('/you/tell' as never)}
            style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)' }}>
            <Icon sf="mic.fill" size={15} color={OnScene.text} />
            <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: '600', ...sceneShadow }}>{t('home.finishTalk')}</Text>
          </PressableScale>
          <View style={{ flex: 1 }} />
          <PressableScale
            testID="home-checkin-later"
            accessibilityRole="button"
            hitSlop={6}
            haptic="selection"
            onPress={() => {
              setLater(true);
              quiet('profile').catch(() => {});
              snoozeCheckIn(active).then(reload);
            }}
            style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 }}>
            <Text style={{ color: OnScene.soft, fontSize: 15, fontWeight: '600', ...sceneShadow }}>{t('home.finishLater')}</Text>
          </PressableScale>
        </View>
      </View>
    </Frost>
  );
}

type Pick = { f: Feature; why?: MessageKey };

/** The tools that fit what Super Health knows about the person, each with the reason. */
function personalPicks(mem: ReturnType<typeof useMemory>): Pick[] {
  const f = mem.form;
  const has = (k: string, re?: RegExp) => mem.facts.some((x) => x.kind === k && (!re || re.test(x.text)));
  const out: [string[], MessageKey][] = [];
  if (f.on.includes('i_none') || has('insurance', /^No insurance|Not sure/)) out.push([['coverage', 'nearby', 'aid'], 'home.tryNoIns']);
  if (f.meds || has('med', /^(?!Takes no)/)) out.push([['cheaper', 'refills', 'interactions', 'pillscan'], 'home.tryMeds']);
  if (f.on.some((x) => ['c_sugar', 'c_bp', 'c_chol', 'c_kidney', 'c_heart'].includes(x))) out.push([['labtests', 'labphoto', 'explain'], 'home.tryConditions']);
  if (f.on.includes('s_kids') || f.on.includes('s_care') || has('life', /care/i)) out.push([['reminders', 'visitprep'], 'home.tryCare']);
  return out.flatMap(([ids, why]) => ids.flatMap((id) => (getFeature(id) ? [{ f: getFeature(id)!, why }] : [])));
}

const GENERAL = (['doctor', 'medicine', 'labs', 'bills'] as const).flatMap((p) => mainTools().filter((f) => f.promise === p));
const dayIndex = () => Math.floor(Date.now() / 86_400_000);

/**
 * "Try this": one useful tool at a time, so people discover more than the three doors without a
 * wall of tiles. Picked from what the app knows about them first (with the reason), then the rest
 * of the main tools. A new one each day; "Show another" moves on. Pinned tools are left out.
 */
export function TryThisCard() {
  const t = useT();
  const { lang } = useLang();
  const mem = useMemory();
  const pins = usePins();
  const [offset, setOffset] = useState(0);
  const personal = personalPicks(mem);
  const seen = new Set<string>(pins);
  const list: Pick[] = [];
  for (const p of [...personal, ...GENERAL.map((f) => ({ f }))]) {
    if (p.f.mergedInto || seen.has(p.f.id)) continue;
    seen.add(p.f.id);
    list.push(p);
  }
  if (!list.length) return null;
  // Start among the personal picks when there are some, so the first card fits them.
  const base = personal.length ? dayIndex() % Math.min(personal.length, list.length) : dayIndex() % list.length;
  const pick = list[(base + offset) % list.length];
  const name = toolName(pick.f, lang);
  const tagline = toolTagline(pick.f, lang);
  const why = pick.why ? t(pick.why) : null;
  return (
    <Frost radius={22} style={{ padding: 14, gap: 10 }}>
      <PressableScale
        testID="try-this"
        accessibilityRole="button"
        accessibilityLabel={t('home.tryLabel', { name, tagline })}
        accessibilityHint={why ?? undefined}
        haptic="selection"
        onPress={() => router.push(pick.f.route as never)}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' }}>
            <Icon sf={pick.f.sf ?? 'sparkles'} size={20} color={OnScene.text} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: OnScene.soft, fontSize: 13, fontWeight: '600', ...sceneShadow }}>{why ? `${t('home.tryKicker')} · ${why}` : t('home.tryKicker')}</Text>
            <Text style={{ color: OnScene.text, fontSize: 17, fontWeight: '700', ...sceneShadow }}>{name}</Text>
            <Text style={{ color: OnScene.soft, fontSize: 14, lineHeight: 19, ...sceneShadow }}>{tagline}</Text>
          </View>
          <Icon sf="chevron.right" size={15} color={OnScene.soft} />
        </View>
      </PressableScale>
      {list.length > 1 ? (
        <PressableScale testID="try-another" accessibilityRole="button" haptic="selection" onPress={() => setOffset((x) => x + 1)} style={{ alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 }}>
          <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '600', ...sceneShadow }}>{t('home.tryAnother')}</Text>
        </PressableScale>
      ) : null}
    </Frost>
  );
}

/**
 * Home's start cards, right under the doors: "Your first three steps" (after the story, until put
 * away) and "Connect Apple Health" (iPhone, until connected; then what came in, for a week).
 */
export function HomeStartCards() {
  const start = useStart();
  const plan = usePlan();
  if (!start.loaded || !start.done) return null;
  return (
    <>
      {plan.loaded && !plan.hidden ? <FirstSteps home /> : null}
      <HealthCard />
    </>
  );
}
