import { Stack } from 'expo-router';
import { Platform } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { t, useLang } from '@/lib/i18n';

export const unstable_settings = { anchor: 'index' };

export default function GuideLayout() {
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
      <Stack.Screen name="index" options={{ headerShown: false, title: t('guide', lang) }} />
      <Stack.Screen name="[id]" options={{ title: '' }} />
      <Stack.Screen name="full-list" options={{ headerShown: false, title: t('fullList', lang) }} />
      <Stack.Screen name="search" options={{ title: t('search', lang) }} />
    </Stack>
  );
}
