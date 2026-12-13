import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Breathe, Icon } from '@/components/calm';
import { CareCheckIn } from '@/components/care-check-in';
import { FadeIn, PressableScale } from '@/components/glass';
import { NowCard } from '@/components/now-card';
import { SafetyBar } from '@/components/safety-bar';
import { Frost, OnScene, Scene, sceneShadow } from '@/components/scene';
import { DockedSession } from '@/components/session';
import { SimpleHome } from '@/components/simple-home';
import { greeting, SetupChecklist } from '@/components/today';
import { BottomTabInset, Colors } from '@/constants/theme';
import { useT } from '@/i18n';
import { getFeature } from '@/lib/features';
import { useLang } from '@/lib/i18n';
import { getNeed } from '@/lib/needs';
import { PROMISES, promiseName, promiseSubline, type PromiseId } from '@/lib/promises';
import { displayName, useMemory } from '@/lib/memory';
import { usePins } from '@/lib/pins';
import { useSimple } from '@/lib/simple-mode';

/** The three big doors on Home: the main reasons people open Super Health. Everything else is one tap behind them. */
const DOORS: PromiseId[] = ['doctor', 'medicine', 'labs'];

/** Tools the person pinned, shown as a small row of shortcuts. Nothing pinned: nothing shown. */
function pinnedTiles(pins: string[]) {
  return pins.map(getFeature).flatMap((f) => (f ? [{ sf: f.sf ?? 'sparkles', title: f.title, route: f.route }] : []));
}

/**
 * Home: a greeting, one clear question and three big doors (see a doctor, pay for medicines,
 * get lab tests). Below them, ask anything, anything due now, and the way to everything else.
 */
export default function Home() {
  const mem = useMemory();
  const insets = useSafeAreaInsets();
  const simple = useSimple();
  const pins = usePins();
  const { lang } = useLang();
  const t = useT();
  // At large text sizes the bottom of Home is screens away, so 911/988 moves to the top.
  const bigText = useWindowDimensions().fontScale > 1.3;
  if (simple) return <SimpleHome />;

  return (
    <View style={{ flex: 1, backgroundColor: '#2A2229' }}>
      <Scene />
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 16, paddingBottom: insets.bottom + BottomTabInset + 24 }}>
        <FadeIn index={0} style={{ paddingHorizontal: 20, gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text accessibilityRole="header" numberOfLines={2} style={{ flex: 1, color: OnScene.text, fontSize: 30, fontWeight: '600', letterSpacing: -0.4, ...sceneShadow }}>
              {greeting(displayName(mem))}
            </Text>
            <Frost radius={999} style={{ flexDirection: 'row', alignItems: 'center' }}>
              <PressableScale testID="home-search" accessibilityRole="button" accessibilityLabel={t('home.askLabel')} hitSlop={4} haptic="selection" onPress={() => router.push('/tools/chat')} style={{ paddingVertical: 9, paddingHorizontal: 12 }}>
                <Icon sf="magnifyingglass" size={17} color={OnScene.text} />
              </PressableScale>
              <PressableScale accessibilityRole="button" accessibilityLabel={t('home.everything')} hitSlop={4} haptic="selection" onPress={() => router.push('/tools')} style={{ paddingVertical: 9, paddingHorizontal: 12 }}>
                <Icon sf="square.grid.2x2" size={17} color={OnScene.text} />
              </PressableScale>
            </Frost>
            <PressableScale accessibilityRole="button" accessibilityLabel={t('home.settings')} hitSlop={6} haptic="selection" onPress={() => router.push('/more' as never)}>
              <LinearGradient colors={['#61D8FE', '#544AE9', '#FF5CAD']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: 38, height: 38, borderRadius: 19, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.6)' }} />
            </PressableScale>
          </View>
          <DockedSession />
        </FadeIn>

        <View style={{ flex: 1, minHeight: 28 }} />

        <FadeIn index={1} style={{ paddingHorizontal: 20, gap: 12 }}>
          {bigText ? <SafetyBar /> : null}
          <CareCheckIn />
          <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 22, fontWeight: '600', ...sceneShadow }}>
            {t('home.question')}
          </Text>
          {DOORS.map((id) => {
            if (!getNeed(id)) return null;
            const p = PROMISES[id];
            const name = promiseName(id, lang);
            const sub = promiseSubline(id, lang);
            return (
              <PressableScale key={id} testID={`door-${id}`} accessibilityRole="button" accessibilityLabel={name} accessibilityHint={sub} haptic="selection" onPress={() => router.push(`/need/${id}` as never)}>
                <Frost radius={22} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 16, paddingHorizontal: 16 }}>
                  <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: Colors.dark[p.soft], alignItems: 'center', justifyContent: 'center' }}>
                    <Icon sf={p.sf} size={22} color={Colors.dark[p.color]} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: OnScene.text, fontSize: 19, fontWeight: '700', ...sceneShadow }}>{name}</Text>
                    <Text style={{ color: OnScene.soft, fontSize: 14, ...sceneShadow }}>{sub}</Text>
                  </View>
                  <Icon sf="chevron.right" size={15} color={OnScene.soft} />
                </Frost>
              </PressableScale>
            );
          })}
          {/* Two sibling buttons, so VoiceOver can reach the mic (it was nested inside "Ask"). */}
          <Frost radius={999} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingLeft: 4, paddingRight: 5, gap: 4 }}>
            <PressableScale
              testID="home-ask"
              accessibilityRole="button"
              accessibilityLabel={t('home.askLabel')}
              haptic="selection"
              onPress={() => router.push('/tools/chat')}
              style={{ flex: 1, minHeight: 48, justifyContent: 'center', paddingLeft: 16 }}>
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
        </FadeIn>

        <FadeIn index={2} style={{ gap: 12, marginTop: 14 }}>
          <View style={{ paddingHorizontal: 20, gap: 12 }}>
            <NowCard scene />
            <SetupChecklist scene />
          </View>
          {pinnedTiles(pins).length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingHorizontal: 20 }}>
              {pinnedTiles(pins).map((t) => (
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
        </FadeIn>
      </ScrollView>
    </View>
  );
}
