import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import * as Speech from 'expo-speech';
import { SymbolView } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { greeting } from '@/components/today';
import { useTheme } from '@/hooks/use-theme';
import { loadIce } from '@/lib/emergency';
import { MATERIAL } from '@/lib/icons';
import { displayName, useMemory } from '@/lib/memory';
import { pillsTakenToday, setPillsTaken } from '@/lib/widget-sync';
import { setSimple } from '@/lib/simple-mode';

type Big = { label: string; say: string; sf: string; bg: string; fg: string; onPress: () => void };

/** Four big buttons, read aloud. For grandparents, or anyone on a hard day. */
export function SimpleHome() {
  const c = useTheme();
  const mem = useMemory();
  const insets = useSafeAreaInsets();
  const [family, setFamily] = useState<{ name: string; phone: string } | null>(null);
  const [pills, setPills] = useState(0);
  const name = displayName(mem);

  useEffect(() => {
    loadIce().then((i) => {
      const f = i?.contacts.find((x) => x.phone);
      if (f) setFamily({ name: f.name || f.relation || 'family', phone: f.phone });
    });
    pillsTakenToday().then(setPills).catch(() => {});
    const h = new Date().getHours();
    Speech.speak(`${greeting(name)}. ${h < 12 ? 'Have you taken your morning pills?' : 'Tap a big button, or tap Talk and just ask me.'}`, { rate: 0.9 });
    return () => void Speech.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const go = (b: Big) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    Speech.stop();
    Speech.speak(b.say, { rate: 0.9 });
    b.onPress();
  };

  const buttons: Big[] = [
    { label: 'Talk to me', say: 'I am listening. Ask me anything.', sf: 'mic.fill', bg: c.primary, fg: c.onPrimary, onPress: () => router.push({ pathname: '/tools/chat', params: { talk: '1' } }) },
    {
      label: pills ? 'Pills taken' : 'I took my pills',
      say: 'Great. I wrote down that you took your pills.',
      sf: 'pills.fill',
      bg: c.accentSoft,
      fg: c.text,
      onPress: () => {
        const n = pills + 1;
        setPills(n);
        setPillsTaken(n).catch(() => {});
      },
    },
    {
      label: family ? `Call ${family.name}` : 'Call family',
      say: family ? `Calling ${family.name}.` : 'Ask your family to add their number in the emergency card.',
      sf: 'phone.fill',
      bg: c.humanSoft,
      fg: c.text,
      onPress: () => (family ? Linking.openURL(`tel:${family.phone.replace(/[^\d+]/g, '')}`) : router.push('/tools/emergency')),
    },
    { label: 'Emergency', say: 'Here is your emergency card. Call 9 1 1 if you need help now.', sf: 'cross.case.fill', bg: c.danger, fg: c.onDanger, onPress: () => router.push('/tools/emergency') },
  ];

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.background }} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 100, gap: 16 }}>
      <Text accessibilityRole="header" style={{ color: c.text, fontSize: 36, fontWeight: '800', lineHeight: 42 }}>
        {greeting(name)}
      </Text>
      {buttons.map((b) => (
        <Pressable
          key={b.label}
          accessibilityRole="button"
          accessibilityLabel={b.label}
          onPress={() => go(b)}
          style={({ pressed }) => ({ backgroundColor: b.bg, borderRadius: 26, minHeight: 112, paddingHorizontal: 24, flexDirection: 'row', alignItems: 'center', gap: 20, opacity: pressed ? 0.85 : 1 })}>
          {Platform.OS === 'ios' || MATERIAL[b.sf] ? <SymbolView name={{ ios: b.sf as never, android: MATERIAL[b.sf] as never }} size={44} tintColor={b.fg} /> : null}
          <Text style={{ color: b.fg, fontSize: 30, fontWeight: '800', flexShrink: 1 }}>{b.label}</Text>
        </Pressable>
      ))}
      <Pressable accessibilityRole="button" onPress={() => setSimple(false)} style={{ paddingVertical: 18, alignItems: 'center' }}>
        <Text style={{ color: c.textSecondary, fontSize: 18, textDecorationLine: 'underline' }}>Show the full app</Text>
      </Pressable>
    </ScrollView>
  );
}
