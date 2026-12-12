import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Text, View } from 'react-native';

import { PressableScale } from '@/components/glass';
import { NowCard, Panel, QuickTiles } from '@/components/now-card';
import { openLink } from '@/components/rich-text';
import { SimpleHome } from '@/components/simple-home';
import { greeting, SetupChecklist } from '@/components/today';
import { Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { displayName, useMemory } from '@/lib/memory';
import { useSimple } from '@/lib/simple-mode';

/**
 * Home: a greeting, one place to ask, the one thing that matters now, four everyday tools.
 * Everything else is one tap away. Nothing slow (AI, Health, weather) runs here on open.
 */
export default function Home() {
  const c = useTheme();
  const mem = useMemory();
  const simple = useSimple();
  if (simple) return <SimpleHome />;

  return (
    <Screen backdrop={false} style={{ backgroundColor: c.background }}>
      <View style={{ gap: 4, marginTop: 12 }}>
        <Text style={{ color: c.textSecondary, fontSize: 15, fontWeight: '500' }}>
          {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
        </Text>
        <Text accessibilityRole="header" style={{ color: c.text, fontSize: 32, fontWeight: '700', letterSpacing: -0.5 }}>
          {greeting(displayName(mem))}
        </Text>
      </View>

      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        <PressableScale
          testID="home-search"
          accessibilityRole="search"
          accessibilityLabel="Ask anything"
          haptic="selection"
          onPress={() => router.push('/tools/chat')}
          style={{ flex: 1, height: 54, borderRadius: 27, backgroundColor: c.surface, borderWidth: 0.5, borderColor: c.glassStroke, justifyContent: 'center', paddingHorizontal: 20 }}>
          <Text style={{ color: c.textSecondary, fontSize: 17 }}>Ask anything</Text>
        </PressableScale>
        <PressableScale
          testID="home-talk"
          accessibilityRole="button"
          accessibilityLabel="Talk to your AI helper"
          haptic="selection"
          onPress={() => router.push({ pathname: '/tools/chat', params: { talk: '1' } })}
          style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}>
          <SymbolView name={{ ios: 'mic.fill', android: 'mic' }} size={24} tintColor={c.onPrimary} />
        </PressableScale>
      </View>

      <NowCard />
      <QuickTiles />
      <SetupChecklist />

      <Panel gap={0} padding={0}>
        <LinkRow title="Updates for you" onPress={() => router.push('/tools/updates' as never)} />
        <View style={{ height: 0.5, backgroundColor: c.line, marginLeft: 18 }} />
        <LinkRow title="Everything Super Health can do" onPress={() => router.push('/tools')} />
      </Panel>

      <PressableScale testID="emergency" accessibilityRole="button" onPress={() => openLink('tel:911')} style={{ alignItems: 'center', paddingVertical: 8 }}>
        <Text style={{ color: c.danger, fontSize: 15, fontWeight: '600' }}>Emergency? Call 911</Text>
      </PressableScale>
    </Screen>
  );
}

function LinkRow({ title, onPress }: { title: string; onPress: () => void }) {
  const c = useTheme();
  return (
    <PressableScale accessibilityRole="button" haptic="selection" onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 16, paddingHorizontal: 18 }}>
      <Text style={{ flex: 1, color: c.text, fontSize: 16, fontWeight: '500' }}>{title}</Text>
      <Text style={{ color: c.textSecondary, fontSize: 20 }}>›</Text>
    </PressableScale>
  );
}
