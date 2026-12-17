import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import * as Speech from 'expo-speech';
import { SymbolView } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Linking, Platform, Pressable, ScrollView, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/hooks/use-theme';
import { useT, type TFn } from '@/i18n';
import { loadIce } from '@/lib/emergency';
import { useLang } from '@/lib/i18n';
import { MATERIAL } from '@/lib/icons';
import { displayName, useMemory } from '@/lib/memory';
import { pillsTakenToday, setPillsTaken } from '@/lib/widget-sync';
import { findNudges, type Nudge } from '@/lib/proactive';
import { setSimple } from '@/lib/simple-mode';
import { ttsLocale } from '@/lib/languages';

/** "Good evening, Rosa" in the app's language. */
export function greetingT(t: TFn, name: string) {
  const h = new Date().getHours();
  const part = t(h < 12 ? 'home.goodMorning' : h < 18 ? 'home.goodAfternoon' : 'home.goodEvening');
  return name ? t('home.greetName', { part, name }) : part;
}


type Big = { label: string; say: string; sf: string; bg: string; fg: string; onPress: () => void };

/** Four big buttons, read aloud. For grandparents, or anyone on a hard day. */
export function SimpleHome() {
  const c = useTheme();
  const mem = useMemory();
  const insets = useSafeAreaInsets();
  const [family, setFamily] = useState<{ name: string; phone: string } | null>(null);
  const [pills, setPills] = useState(0);
  const [urgent, setUrgent] = useState<Nudge | null>(null);
  const name = displayName(mem);
  const t = useT();
  const { lang } = useLang();
  // Speak in the app's language, and never talk over VoiceOver.
  const speak = (text: string) =>
    AccessibilityInfo.isScreenReaderEnabled()
      .then((sr) => {
        if (!sr) Speech.speak(text, { rate: 0.9, language: ttsLocale(lang) });
      })
      .catch(() => {});

  useEffect(() => {
    loadIce().then((i) => {
      const f = i?.contacts.find((x) => x.phone);
      if (f) setFamily({ name: f.name || f.relation || t('home.simpleFamily'), phone: f.phone });
    });
    findNudges()
      .then((all) => setUrgent(all.find((x) => x.urgent) ?? null))
      .catch(() => {});
    pillsTakenToday().then(setPills).catch(() => {});
    const h = new Date().getHours();
    speak(`${greetingT(t, name)}. ${h < 12 ? t('home.simpleMorningSay') : t('home.simpleTapSay')}`);
    return () => void Speech.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const go = (b: Big) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    Speech.stop();
    speak(b.say);
    b.onPress();
  };

  const buttons: Big[] = [
    { label: t('home.simpleTalk'), say: t('home.simpleTalkSay'), sf: 'mic.fill', bg: c.primary, fg: c.onPrimary, onPress: () => router.push({ pathname: '/tools/chat', params: { talk: '1' } }) },
    {
      label: pills ? t('home.simplePillsTaken') : t('home.simpleTookPills'),
      say: t('home.simplePillsSay'),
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
      label: family ? t('home.simpleCallName', { name: family.name }) : t('home.simpleCallFamily'),
      say: family ? t('home.simpleCallingSay', { name: family.name }) : t('home.simpleNoFamilySay'),
      sf: 'phone.fill',
      bg: c.humanSoft,
      fg: c.text,
      onPress: () => (family ? Linking.openURL(`tel:${family.phone.replace(/[^\d+]/g, '')}`) : router.push('/tools/emergency')),
    },
    { label: t('home.simpleEmergency'), say: t('home.simpleEmergencySay'), sf: 'cross.case.fill', bg: c.danger, fg: c.onDanger, onPress: () => router.push('/tools/emergency') },
  ];

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.background }} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 100, gap: 16 }}>
      <Text accessibilityRole="header" style={{ color: c.text, fontSize: 36, fontWeight: '800', lineHeight: 42 }}>
        {greetingT(t, name)}
      </Text>
      {/* Only what can't wait, such as a very high blood pressure. */}
      {urgent ? (
        <Pressable testID="simple-urgent" accessibilityRole="button" accessibilityHint={urgent.label} onPress={() => router.push(urgent.route as never)} style={{ backgroundColor: c.surface, borderColor: c.danger, borderWidth: 3, borderRadius: 26, padding: 20, gap: 8 }}>
          <Text style={{ color: c.danger, fontSize: 24, fontWeight: '800' }}>{urgent.title}</Text>
          <Text style={{ color: c.text, fontSize: 20, lineHeight: 27 }}>{urgent.body}</Text>
          <Text style={{ color: c.link, fontSize: 20, fontWeight: '700' }}>{urgent.label}</Text>
        </Pressable>
      ) : null}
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
        <Text style={{ color: c.textSecondary, fontSize: 18, textDecorationLine: 'underline' }}>{t('home.simpleShowFull')}</Text>
      </Pressable>
    </ScrollView>
  );
}
