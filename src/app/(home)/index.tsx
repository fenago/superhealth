import { router } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Breathe, CalmBackdrop, CalmCard, Icon, useCalm } from '@/components/calm';
import { FadeIn, PressableScale } from '@/components/glass';
import { NowCard, QuickTiles } from '@/components/now-card';
import { openLink } from '@/components/rich-text';
import { SimpleHome } from '@/components/simple-home';
import { greeting, SetupChecklist } from '@/components/today';
import { BottomTabInset, MaxContentWidth } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { displayName, useMemory } from '@/lib/memory';
import { useSimple } from '@/lib/simple-mode';

/**
 * Home, in the calm look: a greeting, one place to ask, the one thing that matters now, four tiles.
 * Everything else is one tap away. Nothing slow (AI, Health, weather) runs here on open.
 */
export default function Home() {
  const c = useTheme();
  const k = useCalm();
  const mem = useMemory();
  const insets = useSafeAreaInsets();
  const simple = useSimple();
  if (simple) return <SimpleHome />;

  return (
    <View style={{ flex: 1 }}>
      <CalmBackdrop />
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          paddingTop: insets.top + 28,
          paddingBottom: insets.bottom + BottomTabInset + 40,
          paddingHorizontal: 20,
          gap: 18,
          width: '100%',
          maxWidth: MaxContentWidth,
          alignSelf: 'center',
        }}
      >
        <FadeIn index={0} style={{ gap: 6, marginBottom: 6 }}>
          <Text
            style={{
              color: k.soft,
              fontSize: 15,
              fontWeight: '500',
              letterSpacing: 0.2,
            }}
          >
            {new Date().toLocaleDateString(undefined, {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
            })}
          </Text>
          <Text
            accessibilityRole="header"
            style={{
              color: k.ink,
              fontSize: 34,
              fontWeight: '600',
              letterSpacing: -0.6,
              lineHeight: 40,
            }}
          >
            {greeting(displayName(mem))}
          </Text>
        </FadeIn>

        <FadeIn index={1}>
          <PressableScale
            testID="home-search"
            accessibilityRole="search"
            accessibilityLabel="Ask anything"
            haptic="selection"
            onPress={() => router.push('/tools/chat')}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              height: 60,
              borderRadius: 30,
              backgroundColor: k.card,
              borderWidth: 1,
              borderColor: k.edge,
              paddingLeft: 22,
              paddingRight: 6,
            }}
          >
            <Text style={{ flex: 1, color: k.soft, fontSize: 17 }}>Ask anything</Text>
            <PressableScale
              testID="home-talk"
              accessibilityRole="button"
              accessibilityLabel="Talk to your AI helper"
              haptic="selection"
              onPress={() => router.push({ pathname: '/tools/chat', params: { talk: '1' } })}
              style={{
                width: 48,
                height: 48,
                borderRadius: 24,
                backgroundColor: c.primary,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Breathe size={48} color={c.primary} />
              <Icon sf="mic.fill" size={22} color={c.onPrimary} />
            </PressableScale>
          </PressableScale>
        </FadeIn>

        <FadeIn index={2}>
          <NowCard />
        </FadeIn>
        <FadeIn index={3}>
          <QuickTiles />
        </FadeIn>
        <FadeIn index={4}>
          <SetupChecklist />
        </FadeIn>

        <FadeIn index={5}>
          <CalmCard gap={0} padding={0}>
            <LinkRow title="Updates for you" onPress={() => router.push('/tools/updates' as never)} />
            <View style={{ height: 1, backgroundColor: k.edge, marginLeft: 20 }} />
            <LinkRow title="Everything Super Health can do" onPress={() => router.push('/tools')} />
          </CalmCard>
        </FadeIn>

        <PressableScale testID="emergency" accessibilityRole="button" onPress={() => openLink('tel:911')} style={{ alignItems: 'center', paddingVertical: 6 }}>
          <Text style={{ color: c.danger, fontSize: 15, fontWeight: '600' }}>Emergency? Call 911</Text>
        </PressableScale>
      </ScrollView>
    </View>
  );
}

function LinkRow({ title, onPress }: { title: string; onPress: () => void }) {
  const k = useCalm();
  return (
    <PressableScale
      accessibilityRole="button"
      haptic="selection"
      onPress={onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 18,
        paddingHorizontal: 20,
      }}
    >
      <Text style={{ flex: 1, color: k.ink, fontSize: 16, fontWeight: '500' }}>{title}</Text>
      <Text style={{ color: k.soft, fontSize: 20 }}>›</Text>
    </PressableScale>
  );
}
