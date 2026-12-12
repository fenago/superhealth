import { Stack } from 'expo-router';
import { Platform } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { t, useLang } from '@/lib/i18n';

export const unstable_settings = { anchor: 'index' };

export default function HomeLayout() {
  const { lang } = useLang();
  const c = useTheme();
  return (
    <Stack
      screenOptions={{
        headerTintColor: '#FFFFFF',
        ...(Platform.OS === 'ios'
          ? { headerTransparent: true, headerBlurEffect: 'systemUltraThinMaterialDark' as const }
          : { headerStyle: { backgroundColor: c.meshBase } }),
        headerTitleStyle: { color: c.text },
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
      }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: t('home', lang) }} />
      <Stack.Screen name="need/[id]" options={{ title: '' }} />
      <Stack.Screen name="tools/index" options={{ title: 'Everything it can do' }} />
      <Stack.Screen name="tools/steps" options={{ title: 'Steps' }} />
      <Stack.Screen name="tools/scan" options={{ title: 'Scan a medicine' }} />
      <Stack.Screen name="tools/reminders" options={{ title: 'Reminders' }} />
      <Stack.Screen name="tools/health" options={{ title: 'Apple Health' }} />
      <Stack.Screen name="tools/nearby" options={{ title: 'Care near me' }} />
      <Stack.Screen name="tools/insights" options={{ title: 'Personal picks' }} />
      <Stack.Screen name="tools/memory" options={{ title: 'Health memory' }} />
      <Stack.Screen name="tools/interview" options={{ title: 'Get to know you' }} />
      <Stack.Screen name="tools/persona" options={{ title: 'AI personality' }} />
      <Stack.Screen name="tools/admin" options={{ title: 'Admin' }} />
      <Stack.Screen name="tools/chat" options={{ title: 'Chat' }} />
      <Stack.Screen name="tools/ask" options={{ title: 'Ask about my list' }} />
      <Stack.Screen name="tools/label" options={{ title: 'Medicine label reader' }} />
      <Stack.Screen name="tools/plate" options={{ title: 'What’s on my plate' }} />
      <Stack.Screen name="tools/menu" options={{ title: 'Restaurant menu helper' }} />
      <Stack.Screen name="tools/took" options={{ title: 'Did I take it?' }} />
      <Stack.Screen name="tools/night" options={{ title: 'Overnight cough and snore check' }} />
      <Stack.Screen name="tools/hearing" options={{ title: 'Hearing screen' }} />
      <Stack.Screen name="tools/vision" options={{ title: 'Vision check' }} />
      <Stack.Screen name="tools/mood" options={{ title: 'Voice mood journal' }} />
      <Stack.Screen name="tools/pharmacy" options={{ title: 'Pharmacy arrival tip' }} />
      <Stack.Screen name="tools/lab-photo" options={{ title: 'Lab report reader' }} />
      <Stack.Screen name="tools/ai-settings" options={{ title: 'AI settings' }} />
      <Stack.Screen name="tools/coverage" options={{ title: 'Coverage checker' }} />
      <Stack.Screen name="tools/aid" options={{ title: 'Hospital financial help' }} />
      <Stack.Screen name="tools/bill" options={{ title: 'Bill decoder' }} />
      <Stack.Screen name="tools/appeal" options={{ title: 'Insurance appeal' }} />
      <Stack.Screen name="tools/card" options={{ title: 'Insurance card' }} />
      <Stack.Screen name="tools/call" options={{ title: 'Call scripts' }} />
      <Stack.Screen name="tools/triage" options={{ title: 'Where should I go?' }} />
      <Stack.Screen name="tools/visit" options={{ title: 'Doctor visit notes' }} />
      <Stack.Screen name="tools/doctor-report" options={{ title: 'Doctor report' }} />
      <Stack.Screen name="tools/alerts" options={{ title: 'Heat, storm and air' }} />
      <Stack.Screen name="tools/interactions" options={{ title: 'Interaction checker' }} />
      <Stack.Screen name="tools/cheaper" options={{ title: 'Cheaper medicine' }} />
      <Stack.Screen name="tools/refills" options={{ title: 'Smart refills' }} />
      <Stack.Screen name="tools/explain" options={{ title: 'Explain a paper' }} />
      <Stack.Screen name="tools/meter" options={{ title: 'Meter reader' }} />
      <Stack.Screen name="tools/snap" options={{ title: 'Magic Snap' }} />
      <Stack.Screen name="tools/wins" options={{ title: 'Wins and savings' }} />
      <Stack.Screen name="tools/week" options={{ title: 'Your week' }} />
      <Stack.Screen name="tools/walk-test" options={{ title: 'Walk test' }} />
      <Stack.Screen name="tools/journal" options={{ title: 'Skin journal' }} />
      <Stack.Screen name="tools/translate" options={{ title: 'Talk with my doctor' }} />
      <Stack.Screen name="tools/graph" options={{ title: 'Deep memory' }} />
      <Stack.Screen name="tools/progress" options={{ title: 'My progress' }} />
      <Stack.Screen name="tools/wrapped" options={{ title: 'Health Wrapped' }} />
      <Stack.Screen name="tools/pulse" options={{ title: 'Pulse check' }} />
      <Stack.Screen name="tools/emergency" options={{ title: 'Emergency card' }} />
      <Stack.Screen name="tools/pill-scan" options={{ title: 'Pill bottle scanner' }} />
      <Stack.Screen name="tools/checkin" options={{ title: 'Evening check-in' }} />
      <Stack.Screen name="tools/visit-prep" options={{ title: 'Visit prep' }} />
      <Stack.Screen name="tools/fall" options={{ title: 'Fall check-in' }} />
      <Stack.Screen name="tools/updates" options={{ title: 'Updates' }} />
      <Stack.Screen name="tools/history" options={{ title: 'History' }} />
      <Stack.Screen name="feature/[id]" options={{ title: '' }} />
    </Stack>
  );
}
