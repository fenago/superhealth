import { usePathname } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/calm';
import { ChatPanel } from '@/components/chat-panel';
import { ReportProblem } from '@/components/report-problem';
import { EmergencyLink } from '@/components/safety-bar';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { useFloatShown } from '@/lib/float-buttons';
import { useChatLearning } from '@/lib/ai-learn';
import { chatForPerson, setChatEnd, useChat } from '@/lib/chat';
import { press } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { usePeople } from '@/lib/people';
import { closeVoiceMode, openVoiceMode, takeListenFirst, useVoiceOpen, useVoicePrefs } from '@/lib/voice-mode';

/**
 * Always mounted (root layout). A chat button floats on every screen except Ask (More can turn it off). It
 * opens the same chat as the Ask tab, full screen over the page you are on; closing it brings you back to
 * the same place. The mic buttons in screen corners open it listening.
 */
export function VoiceModeHost() {
  const open = useVoiceOpen();
  const { fab } = useVoicePrefs();
  const path = usePathname();
  // Home has its own ask box with a mic, so the floating chat button stays off it too: one way in per screen.
  const onAsk = path === '/' || path === '/ask' || path.startsWith('/ask/') || path.startsWith('/tools/chat');
  const shown = useFloatShown();
  const { active } = usePeople();
  const { lang } = useLang();
  const chat = useChat();

  // When a chat ends, unanswered "remember this?" items and a short summary go to the "I noticed" inbox.
  // Only what the person said and the AI answered, not the app's own lists and prices.
  const talk = useMemo(() => chat.msgs.filter((m) => m.role === 'me' || m.by === 'ai'), [chat.msgs]);
  const { endChat } = useChatLearning(chat.personId, talk, lang);
  useEffect(() => setChatEnd(endChat));
  useEffect(() => chatForPerson(active), [active]);

  return (
    <>
      {fab && !open && !onAsk && shown ? <VoiceFab /> : null}
      {open ? <ChatSheet /> : null}
    </>
  );
}

function VoiceFab() {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', right: 16, bottom: insets.bottom + (Platform.OS === 'android' ? 92 : 62) }}>
      <Pressable
        testID="voice-fab"
        accessibilityRole="button"
        accessibilityLabel={t('voice.chatFab')}
        accessibilityHint={t('voice.chatFabHint')}
        onPress={() => {
          press();
          openVoiceMode();
        }}
        hitSlop={8}
        style={({ pressed }) => ({
          width: 56,
          height: 56,
          borderRadius: 28,
          backgroundColor: c.primary,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 1,
          borderColor: c.glassStroke,
          opacity: pressed ? 0.85 : 1,
          shadowColor: '#000',
          shadowOpacity: 0.3,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 4 },
          elevation: 6,
        })}>
        <Icon sf="sparkles" size={24} color={c.onPrimary} />
      </Pressable>
    </View>
  );
}

function ChatSheet() {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const reduce = useReducedMotion();
  const [talk] = useState(takeListenFirst);
  // Anything in the chat that opens a screen closes the chat, so the screen is what you see.
  const path = usePathname();
  const from = useRef(path);
  useEffect(() => {
    if (path !== from.current) closeVoiceMode();
  }, [path]);
  return (
    <Modal visible animationType={reduce ? 'none' : 'slide'} onRequestClose={closeVoiceMode} statusBarTranslucent navigationBarTranslucent>
      <View accessibilityViewIsModal style={{ flex: 1, backgroundColor: c.background, paddingTop: insets.top }}>
        <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 }}>
          <Pressable testID="voice-close" accessibilityRole="button" accessibilityLabel={t('voice.close')} onPress={closeVoiceMode} style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
            <Icon sf="xmark" size={18} color={c.text} />
          </Pressable>
          <Text accessibilityRole="header" numberOfLines={1} style={[Type.headline, { color: c.text, flex: 1, textAlign: 'center' }]}>
            {t('voice.chatTitle')}
          </Text>
          <ReportProblem header />
          <EmergencyLink compact />
        </View>
        <ChatPanel sheet bottom={insets.bottom} talk={talk} />
      </View>
    </Modal>
  );
}
