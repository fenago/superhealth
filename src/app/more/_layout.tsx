import { Stack } from 'expo-router';
import { Platform } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { t, useLang } from '@/lib/i18n';

export const unstable_settings = { anchor: 'index' };

export default function MoreLayout() {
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
      <Stack.Screen name="index" options={{ headerShown: false, title: t('more', lang) }} />
      <Stack.Screen name="[id]" options={{ title: '' }} />
      <Stack.Screen name="report" options={{ title: 'Report a mistake' }} />
      <Stack.Screen name="account" options={{ title: 'Account' }} />
      <Stack.Screen name="sign-in" options={{ title: 'Sign in', presentation: 'modal' }} />
      <Stack.Screen name="plus" options={{ title: 'Plus' }} />
    </Stack>
  );
}
