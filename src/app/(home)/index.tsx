import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AddRecordSheet } from '@/components/add-record';
import { ImportingLine } from '@/components/import-ui';
import { GraphHomeCard } from '@/components/graph-tools/home-card';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Breathe, Icon } from '@/components/calm';
import { onFloatScroll, useFloatSpace } from '@/lib/float-buttons';
import { openVoiceMode } from '@/lib/voice-mode';
import { CareCheckIn } from '@/components/care-check-in';
import { DueChecksCard } from '@/components/due-checks-card';
import { EggGreeting, HomeEggs } from '@/components/easter-eggs';
import { Entrance, ProfileInvite, useInviteAsking } from '@/components/first-run';
import { ForYou } from '@/components/for-you';
import { toolName } from '@/components/feature-ui';
import { PressableScale } from '@/components/glass';
import { CheckInHomeCard, FinishProfileCard, HomeStartCards, TryThisCard } from '@/components/home-cards';
import { MapHighlight, NextStepCard } from '@/components/next-step';
import { NowCard } from '@/components/now-card';
import { SafetyBar } from '@/components/safety-bar';
import { StatusBarBackdrop } from '@/components/ui';
import { Frost, OnScene, Scene, sceneShadow } from '@/components/scene';
import { DockedSession } from '@/components/session';
import { greetingT, SimpleHome } from '@/components/simple-home';
import { SetupChecklist } from '@/components/today';
import { WeekCard } from '@/components/weekly-ui';
import { BottomTabInset, Colors } from '@/constants/theme';
import { useT, type MessageKey } from '@/i18n';
import { ACK, useAck } from '@/lib/consent';
import { getFeature } from '@/lib/features';
import { useLang, type Lang } from '@/lib/i18n';
import { getNeed, type NeedId } from '@/lib/needs';
import { useHighlight, useNextSteps } from '@/lib/next-steps/use-next-steps';
import { PROMISES, promiseName, promiseSubline, type PromiseId } from '@/lib/promises';
import { displayName, useMemory } from '@/lib/memory';
import { useStart } from '@/lib/onboarding';
import { usePins } from '@/lib/pins';
import { useSimple } from '@/lib/simple-mode';
import { money, startOfYear, totalSaved, useWins } from '@/lib/wins';

/** The three big doors on Home: the main reasons people open Super Health. Everything else is one tap behind them. */
const DOORS: PromiseId[] = ['doctor', 'medicine', 'labs'];
/** One honest, typical self-pay price per door, so people see a real number before they tap. */
const NO_NEEDS: NeedId[] = [];
const HINT: Record<PromiseId, MessageKey> = { doctor: 'home.hintDoctor', medicine: 'home.hintMedicine', labs: 'home.hintLabs' };

/** Tools the person pinned, shown as a small row of shortcuts. Nothing pinned: nothing shown. */
function pinnedTiles(pins: string[], lang: Lang) {
  return pins.map(getFeature).flatMap((f) => (f ? [{ sf: f.sf ?? 'sparkles', title: toolName(f, lang), route: f.route }] : []));
}

/** The first-run story opens by itself once per launch, only on a fresh install. */
let startOpened = false;

/**
 * Home: a greeting, one clear question and three big doors (see a doctor, pay for medicines,
 * get lab tests), each with an honest price. Below them, ask anything, anything due now, and the
 * way to everything else. First launch: the "Let's make Super Health yours" story (/start) opens
 * on top as a normal screen (never a modal), skippable on every step. Until the six profile basics
 * are in, "Finish your profile" sits near the top with its progress, and under it "Your next step": the one
 * thing from their own record most worth doing (next-steps/). Further down, one true thing from their
 * health map, then "For you" and "Try this" under "More ideas for you". The three blocks fade up in turn
 * (Entrance always lands visible; none with Reduce Motion).
 */
export default function Home() {
  const [addOpen, setAddOpen] = useState(false);
  const [ideas, setIdeas] = useState(false);
  const mem = useMemory();
  const insets = useSafeAreaInsets();
  const simple = useSimple();
  const pins = usePins();
  const { lang } = useLang();
  const t = useT();
  const wins = useWins();
  const asking = useInviteAsking();
  const start = useStart();
  const firstRun = useAck(ACK.firstRun).done;
  const [opened, setOpened] = useState(startOpened);
  const fabSpace = useFloatSpace();
  const next = useNextSteps('home');
  const highlight = useHighlight();
  // The model's ideas the next-step card is already showing: "For you" doesn't say them twice.
  const shown = next.steps.slice(0, 3).flatMap((s) => (s.pick ? [s.pick.id] : []));
  // What the next-step card already knows about: the heads-up card shows something else.
  const skipNow = next.built.flatMap((s) => (s.source === 'refill' ? [`refill-${s.id.slice(7)}-`] : s.id.startsWith('care:followup:') ? [`fu-${s.id.slice(14)}`] : [])).join('|');
  // Fresh install: open the story once the flags are read and Home is on screen.
  useEffect(() => {
    if (startOpened || !start.loaded || start.done || firstRun !== false) return;
    // A moment for the navigator to be ready; Home's brand background shows meanwhile (see below).
    const id = setTimeout(() => {
      if (startOpened) return;
      startOpened = true;
      setOpened(true);
      router.push('/start' as never);
    }, 50);
    return () => clearTimeout(id);
  }, [start.loaded, start.done, firstRun]);
  const saved = totalSaved(wins, startOfYear());
  // At large text sizes the bottom of Home is screens away, so 911/988 moves to the top.
  const bigText = useWindowDimensions().fontScale > 1.3;
  const greeting = greetingT(t, displayName(mem));
  // Until we know whether this is a first launch, and while the story is about to open, show only the
  // brand background, never Home for a moment before the story covers it. Reads flags already loading.
  if (!start.loaded || firstRun === null || (!opened && !start.done && firstRun === false))
    return (
      <View testID="home-waiting" style={{ flex: 1, backgroundColor: '#2A2229' }}>
        <Scene />
      </View>
    );
  if (simple) return <SimpleHome />;

  return (
    <View style={{ flex: 1, backgroundColor: '#2A2229' }}>
      <Scene />
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={onFloatScroll}
        contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 16, paddingBottom: insets.bottom + BottomTabInset + 24 + fabSpace }}>
        <Entrance index={0} style={{ paddingHorizontal: 20, gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {/* Every button has its name under it (owner: icons alone didn't say what they do). */}
            <Frost radius={24} style={{ flex: 1, flexDirection: 'row', alignItems: 'stretch', paddingHorizontal: 4 }}>
              <TopButton testID="home-add" sf="plus" name={t('home.topAdd')} label={t('care.addTitle')} hint={t('care.addSub')} onPress={() => setAddOpen(true)} />
              <TopButton testID="home-talk" sf="mic.fill" name={t('home.topAsk')} label={t('voice.fab')} hint={t('voice.fabHint')} onPress={() => openVoiceMode(true)} />
              <TopButton testID="home-snap" sf="camera.fill" name={t('home.topSnap')} label={t('screens.tileSnap')} hint={t('screens.tileSnapSub')} onPress={() => router.push('/tools/snap' as never)} />
              <TopButton testID="home-body" sf="scalemass" name={t('home.topBody')} label={t('home.topBodyLabel')} hint={t('home.topBodyHint')} onPress={() => router.push('/you/profile' as never)} />
              <TopButton testID="home-search" sf="magnifyingglass" name={t('home.topSearch')} label={t('search.title')} hint={t('search.hint')} onPress={() => router.push('/search' as never)} />
              <TopButton testID="home-all" sf="square.grid.2x2" name={t('home.topAll')} label={t('home.everything')} onPress={() => router.push('/tools')} />
            </Frost>
            <AddRecordSheet visible={addOpen} onClose={() => setAddOpen(false)} />
            <PressableScale accessibilityRole="button" accessibilityLabel={t('home.settings')} hitSlop={6} haptic="selection" onPress={() => router.push('/more' as never)}>
              <LinearGradient colors={['#61D8FE', '#544AE9', '#FF5CAD']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: 38, height: 38, borderRadius: 19, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.6)' }} />
            </PressableScale>
          </View>
          {/* The greeting has its own full-width line under the buttons, so it never breaks mid-word. */}
          {/* Held for 5 seconds: a minute of calm breathing (a hidden surprise, components/easter-eggs.tsx). */}
          <EggGreeting text={greeting} />
          <HomeEggs />
          <DockedSession />
          <ImportingLine />
          <GraphHomeCard />
          <FinishProfileCard />
          <NextStepCard next={next} scene />
          <DueChecksCard skip={next.steps[0]?.source === 'number' ? next.steps[0].id.slice(7) : undefined} />
          <CheckInHomeCard />
        </Entrance>

        <View style={{ flex: 1, minHeight: 28 }} />

        <Entrance index={1} style={{ paddingHorizontal: 20, gap: 12 }}>
          {bigText ? <SafetyBar /> : null}
          {saved > 0 ? (
            <PressableScale testID="home-saved" accessibilityRole="button" accessibilityHint={t('home.savedYearHint')} haptic="selection" onPress={() => router.push('/tools/wins' as never)} style={{ alignSelf: 'flex-start' }}>
              <Frost radius={999} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, paddingHorizontal: 14 }}>
                <Icon sf="dollarsign.circle" size={18} color={OnScene.text} />
                <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: '600', flexShrink: 1, ...sceneShadow }}>{t('home.savedYear', { amount: money(saved) })}</Text>
              </Frost>
            </PressableScale>
          ) : null}
          <CareCheckIn />
          <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 22, fontWeight: '600', ...sceneShadow }}>
            {t('home.question')}
          </Text>
          {DOORS.map((id) => {
            if (!getNeed(id)) return null;
            const p = PROMISES[id];
            const name = promiseName(id, lang);
            const sub = promiseSubline(id, lang);
            const hint = t(HINT[id]);
            return (
              <PressableScale key={id} testID={`door-${id}`} accessibilityRole="button" accessibilityLabel={`${name}. ${hint}`} accessibilityHint={sub} haptic="selection" onPress={() => router.push(`/need/${id}` as never)}>
                <Frost radius={22} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 16, paddingHorizontal: 16 }}>
                  <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: Colors.dark[p.soft], alignItems: 'center', justifyContent: 'center' }}>
                    <Icon sf={p.sf} size={22} color={Colors.dark[p.color]} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: OnScene.text, fontSize: 19, fontWeight: '700', ...sceneShadow }}>{name}</Text>
                    <Text style={{ color: OnScene.soft, fontSize: 14, ...sceneShadow }}>{sub}</Text>
                    <View style={{ alignSelf: 'flex-start', marginTop: 4, borderRadius: 999, paddingVertical: 3, paddingHorizontal: 10, backgroundColor: 'rgba(255,255,255,0.16)' }}>
                      <Text testID={`door-${id}-price`} style={{ color: OnScene.text, fontSize: 13, fontWeight: '600', ...sceneShadow }}>{hint}</Text>
                    </View>
                  </View>
                  <Icon sf="chevron.right" size={15} color={OnScene.soft} />
                </Frost>
              </PressableScale>
            );
          })}
          {/* Two sibling buttons, so VoiceOver can reach the mic (it was nested inside "Ask"). */}
          <Frost radius={999} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingStart: 4, paddingEnd: 5, gap: 4 }}>
            <PressableScale
              testID="home-ask"
              accessibilityRole="button"
              accessibilityLabel={t('home.askLabel')}
              haptic="selection"
              onPress={() => router.push('/tools/chat')}
              style={{ flex: 1, minHeight: 48, justifyContent: 'center', paddingStart: 16 }}>
              <Text style={{ color: OnScene.soft, fontSize: 16 }}>{t('home.askQuestion')}</Text>
            </PressableScale>
            <PressableScale
              testID="home-talk"
              accessibilityRole="button"
              accessibilityLabel={t('home.talkLabel')}
              haptic="selection"
              onPress={() => router.push({ pathname: '/tools/chat', params: { talk: '1' } })}
              style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
              <Breathe size={46} color="#FFFFFF" />
              <Icon sf="mic.fill" size={20} color="#1B2033" />
            </PressableScale>
          </Frost>
        </Entrance>

        <Entrance index={2} style={{ gap: 12, marginTop: 14 }}>
          <View style={{ paddingHorizontal: 20, gap: 12 }}>
            <WeekCard />
            <HomeStartCards />
            <ProfileInvite />
            <NowCard scene skip={skipNow} />
            {/* One ask per visit, and none before the first win. */}
            {wins.length > 0 && !asking ? <SetupChecklist scene /> : null}
            <MapHighlight h={highlight} />
            {/* One tap away, so Home stays short: the links on each medicine, result and reading do most of this now. */}
            <PressableScale testID="home-ideas" accessibilityRole="button" accessibilityState={{ expanded: ideas }} haptic="selection" onPress={() => setIdeas((x) => !x)}>
              <Frost radius={22} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 16, paddingVertical: 12 }}>
                <Icon sf="lightbulb.fill" size={18} color={OnScene.text} />
                <Text style={{ flex: 1, color: OnScene.text, fontSize: 16, fontWeight: '600', ...sceneShadow }}>{t(ideas ? 'home.moreIdeasHide' : 'home.moreIdeas')}</Text>
                <Icon sf={ideas ? 'chevron.up' : 'chevron.down'} size={14} color={OnScene.soft} />
              </Frost>
            </PressableScale>
            {ideas ? <ForYou needs={NO_NEEDS} scene noAsk shown={shown} /> : null}
            {ideas ? <TryThisCard /> : null}
          </View>
          {pinnedTiles(pins, lang).length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingHorizontal: 20 }}>
              {pinnedTiles(pins, lang).map((t) => (
                <PressableScale key={t.route} accessibilityRole="button" accessibilityLabel={t.title} haptic="selection" onPress={() => router.push(t.route as never)}>
                  <Frost dark radius={18} style={{ width: 116, height: 84, padding: 12, justifyContent: 'space-between' }}>
                    <Icon sf={t.sf} size={18} color={OnScene.text} />
                    <Text style={{ color: OnScene.text, fontSize: 14, fontWeight: '600', ...sceneShadow }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
                      {t.title}
                    </Text>
                  </Frost>
                </PressableScale>
              ))}
            </ScrollView>
          ) : null}
          <PressableScale testID="home-everything" accessibilityRole="button" haptic="selection" onPress={() => router.push('/tools')} style={{ alignSelf: 'center' }}>
            <Frost dark radius={999} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, paddingHorizontal: 16 }}>
              <Icon sf="square.grid.2x2" size={15} color={OnScene.text} />
              <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '600', ...sceneShadow }}>{t('home.moreWays')}</Text>
            </Frost>
          </PressableScale>
          {bigText ? null : <SafetyBar style={{ marginHorizontal: 20, marginTop: 6 }} />}
        </Entrance>
      </ScrollView>
      <StatusBarBackdrop color="#2A2229" />
    </View>
  );
}

/** One button of the top row: the picture with its short name; VoiceOver hears the full name. */
function TopButton({ testID, sf, name, label, hint, onPress }: { testID: string; sf: string; name: string; label: string; hint?: string; onPress: () => void }) {
  return (
    <PressableScale testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} haptic="selection" onPress={onPress} style={{ flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: 3, paddingVertical: 7 }}>
      <Icon sf={sf} size={18} color={OnScene.text} />
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} maxFontSizeMultiplier={1.2} style={{ color: OnScene.text, fontSize: 11, fontWeight: '600', ...sceneShadow }}>
        {name}
      </Text>
    </PressableScale>
  );
}
