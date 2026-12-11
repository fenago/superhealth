import { Stack } from 'expo-router';

import { useTheme } from '@/hooks/use-theme';
import { t, useLang } from '@/lib/i18n';

export const unstable_settings = { anchor: 'index' };

export default function HomeLayout() {
  const { lang } = useLang();
  const c = useTheme();
  return (
    <Stack
      screenOptions={{
        headerTintColor: c.accent,
        headerStyle: { backgroundColor: c.background },
        headerTitleStyle: { color: c.text },
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
      }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: t('home', lang) }} />
      <Stack.Screen name="tools/index" options={{ title: 'Features' }} />
      <Stack.Screen name="tools/steps" options={{ title: 'Steps' }} />
      <Stack.Screen name="tools/scan" options={{ title: 'Scan a medicine' }} />
      <Stack.Screen name="tools/reminders" options={{ title: 'Reminders' }} />
      <Stack.Screen name="tools/health" options={{ title: 'Apple Health' }} />
      <Stack.Screen name="tools/nearby" options={{ title: 'Care near me' }} />
      <Stack.Screen name="tools/ask" options={{ title: 'Ask about my list' }} />
      <Stack.Screen name="tools/label" options={{ title: 'Medicine label reader' }} />
      <Stack.Screen name="tools/plate" options={{ title: 'What’s on my plate' }} />
      <Stack.Screen name="tools/lab-photo" options={{ title: 'Lab report reader' }} />
      <Stack.Screen name="tools/ai-settings" options={{ title: 'AI settings' }} />
    </Stack>
  );
}
