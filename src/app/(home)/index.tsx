import AsyncStorage from '@react-native-async-storage/async-storage';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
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
import { BottomTabInset } from '@/constants/theme';
import { getFeature } from '@/lib/features';
import { displayName, useMemory } from '@/lib/memory';
import { usePins } from '@/lib/pins';
import { useSimple } from '@/lib/simple-mode';

const TILES: { sf: string; title: string; route: string }[] = [
  { sf: 'sparkles', title: 'Magic Snap', route: '/tools/snap' },
  { sf: 'pills', title: 'Pill bottle', route: '/tools/pill-scan' },
  { sf: 'waveform.path.ecg', title: 'Pulse', route: '/tools/pulse' },
  { sf: 'moon.stars', title: 'Check-in', route: '/tools/checkin' },
  { sf: 'cross.case', title: 'Emergency card', route: '/tools/emergency' },
  { sf: 'square.grid.2x2', title: 'Everything', route: '/tools' },
];

/** Pinned tools first, then the defaults (no duplicates). */
function nowTiles(pins: string[]) {
  const pinned = pins.map(getFeature).flatMap((f) => (f ? [{ sf: f.sf ?? 'sparkles', title: f.title, route: f.route }] : []));
  return [...pinned, ...TILES.filter((t) => !pinned.some((p) => p.route === t.route))];
}

/** S M T W T F S like the phone's calendar; a dot marks each day you checked in this week. */
function useWeek() {
  const [done, setDone] = useState<boolean[]>(Array(7).fill(false));
  useFocusEffect(
    useCallback(() => {
      AsyncStorage.getItem('hsl-checkins')
        .then((raw) => {
          const days = new Set((JSON.parse(raw ?? '[]') as { day: string }[]).map((x) => x.day));
          const now = new Date();
          const start = new Date(now);
          start.setDate(now.getDate() - now.getDay());
          setDone(
            Array.from({ length: 7 }, (_, i) => {
              const d = new Date(start);
              d.setDate(start.getDate() + i);
              return days.has(d.toISOString().slice(0, 10));
            }),
          );
        })
        .catch(() => {});
    }, []),
  );
  return done;
}

/**
 * Home, in the TIDE look: a moving scene that follows the time of day, a greeting in white,
 * the week, the one thing that matters now, and frosted tiles along the bottom.
 */
export default function Home() {
  const mem = useMemory();
  const insets = useSafeAreaInsets();
  const simple = useSimple();
  const week = useWeek();
  const pins = usePins();
  const [today] = useState(() => new Date().getDay());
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
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, height: 26, alignSelf: 'flex-start', paddingHorizontal: 12, marginLeft: -12, borderRadius: 999, backgroundColor: 'rgba(8,10,18,0.38)' }} accessible accessibilityLabel={`Checked in ${week.filter(Boolean).length} days this week`}>
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) =>
              week[i] ? (
                <View key={i} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: OnScene.text }} />
              ) : (
                <Text key={i} style={{ width: 10, textAlign: 'center', color: i === today ? OnScene.text : OnScene.soft, fontSize: 12, fontWeight: i === today ? '800' : '700', ...sceneShadow }}>
                  {d}
                </Text>
              ),
            )}
          </View>
          <SetupChecklist scene />
        </FadeIn>

        <View style={{ flex: 1, minHeight: 120 }} />

        <FadeIn index={1} style={{ paddingHorizontal: 20, gap: 12 }}>
          <DockedSession />
          <NowCard scene />
          <PressableScale accessibilityRole="button" accessibilityLabel="Ask anything" haptic="selection" onPress={() => router.push('/tools/chat')}>
            <Frost radius={999} style={{ flexDirection: 'row', alignItems: 'center', height: 56, paddingLeft: 20, paddingRight: 5 }}>
              <Text style={{ flex: 1, color: OnScene.soft, fontSize: 16 }}>Ask anything</Text>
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

        <FadeIn index={2} style={{ gap: 10, marginTop: 18 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 20 }}>
            <Icon sf="sparkles" size={12} color={OnScene.soft} />
            <Text style={{ color: OnScene.soft, fontSize: 13, fontWeight: '500', ...sceneShadow }}>Now for you</Text>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingHorizontal: 20 }}>
            {nowTiles(pins).map((t) => (
              <PressableScale key={t.route} accessibilityRole="button" accessibilityLabel={t.title} haptic="selection" onPress={() => router.push(t.route as never)}>
                <Frost dark radius={18} style={{ width: 116, height: 96, padding: 14, justifyContent: 'space-between' }}>
                  <Icon sf={t.sf} size={20} color={OnScene.text} />
                  <Text style={{ color: OnScene.text, fontSize: 14, fontWeight: '600', ...sceneShadow }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
                    {t.title}
                  </Text>
                </Frost>
              </PressableScale>
            ))}
          </ScrollView>
          <PressableScale testID="emergency" accessibilityRole="button" onPress={() => openLink('tel:911')} style={{ alignItems: 'center', paddingTop: 8 }}>
            <Text style={{ color: OnScene.soft, fontSize: 13, fontWeight: '500', ...sceneShadow }}>Emergency? Call 911</Text>
          </PressableScale>
        </FadeIn>
      </ScrollView>
    </View>
  );
}
