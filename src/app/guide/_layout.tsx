import { Stack } from 'expo-router';

import { useTheme } from '@/hooks/use-theme';
import { t, useLang } from '@/lib/i18n';

export const unstable_settings = { anchor: 'index' };

export default function GuideLayout() {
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
      <Stack.Screen name="index" options={{ headerShown: false, title: t('guide', lang) }} />
      <Stack.Screen name="[id]" options={{ title: '' }} />
      <Stack.Screen name="search" options={{ title: t('search', lang) }} />
    </Stack>
  );
}
