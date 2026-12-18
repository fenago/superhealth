import { useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useEffect } from 'react';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatPanel } from '@/components/chat-panel';
import { BottomTabInset } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { setUseProfile } from '@/lib/chat';

/**
 * The chat as a page (/ask and /tools/chat): the same conversation as the chat button on every screen.
 * ?q= asks at once, ?talk=1 starts the mic, ?profile=0 is a private chat that ignores the saved records.
 */
export default function Chat() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const header = useHeaderHeight();
  const { q, talk, profile } = useLocalSearchParams<{ q?: string; talk?: string; profile?: string }>();
  useEffect(() => {
    if (profile === '0') setUseProfile(false);
  }, [profile]);
  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
      {/* iPhone headers are see-through, so the messages start under them; Android's takes its own room. */}
      <ChatPanel top={Platform.OS === 'ios' ? header : 0} bottom={insets.bottom + BottomTabInset} q={q} talk={!!talk} />
    </View>
  );
}
