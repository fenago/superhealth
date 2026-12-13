import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Breathe, Icon } from '@/components/calm';
import { FadeIn, PressableScale } from '@/components/glass';
import { NowCard } from '@/components/now-card';
import { openLink } from '@/components/rich-text';
import { Frost, OnScene, Scene, sceneShadow } from '@/components/scene';
import { DockedSession } from '@/components/session';
import { SimpleHome } from '@/components/simple-home';
import { greeting, SetupChecklist } from '@/components/today';
import { BottomTabInset, Colors } from '@/constants/theme';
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
              <PressableScale testID="home-search" accessibilityRole="search" accessibilityLabel="Ask anything" haptic="selection" onPress={() => router.push('/tools/chat')} style={{ paddingVertical: 9, paddingHorizontal: 12 }}>
                <Icon sf="magnifyingglass" size={17} color={OnScene.text} />
              </PressableScale>
              <PressableScale accessibilityRole="button" accessibilityLabel="Everything Super Health can do" haptic="selection" onPress={() => router.push('/tools')} style={{ paddingVertical: 9, paddingHorizontal: 12 }}>
                <Icon sf="square.grid.2x2" size={17} color={OnScene.text} />
              </PressableScale>
            </Frost>
            <PressableScale accessibilityRole="button" accessibilityLabel="Settings" haptic="selection" onPress={() => router.push('/more' as never)}>
              <LinearGradient colors={['#61D8FE', '#544AE9', '#FF5CAD']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: 38, height: 38, borderRadius: 19, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.6)' }} />
            </PressableScale>
          </View>
          <DockedSession />
        </FadeIn>

        <View style={{ flex: 1, minHeight: 28 }} />

        <FadeIn index={1} style={{ paddingHorizontal: 20, gap: 12 }}>
          <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 22, fontWeight: '600', ...sceneShadow }}>
            What do you need help with?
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
          <PressableScale accessibilityRole="button" accessibilityLabel="Ask anything" haptic="selection" onPress={() => router.push('/tools/chat')}>
            <Frost radius={999} style={{ flexDirection: 'row', alignItems: 'center', height: 56, paddingLeft: 20, paddingRight: 5 }}>
              <Text style={{ flex: 1, color: OnScene.soft, fontSize: 16 }}>Or ask anything</Text>
              <PressableScale
                testID="home-talk"
                accessibilityRole="button"
                accessibilityLabel="Talk to your AI helper"
                haptic="selection"
                onPress={() => router.push({ pathname: '/tools/chat', params: { talk: '1' } })}
                style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
                <Breathe size={46} color="#FFFFFF" />
                <Icon sf="mic.fill" size={20} color="#1B2033" />
              </PressableScale>
            </Frost>
          </PressableScale>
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
              <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '600', ...sceneShadow }}>Everything else Super Health can do</Text>
            </Frost>
          </PressableScale>
          <PressableScale testID="emergency" accessibilityRole="button" onPress={() => openLink('tel:911')} style={{ alignItems: 'center', paddingTop: 8 }}>
            <Text style={{ color: OnScene.soft, fontSize: 13, fontWeight: '500', ...sceneShadow }}>Emergency? Call 911</Text>
          </PressableScale>
        </FadeIn>
      </ScrollView>
    </View>
  );
}
