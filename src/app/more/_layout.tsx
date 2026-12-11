import { Stack } from 'expo-router';

import { Brand, Colors } from '@/constants/theme';
import { t, useLang } from '@/lib/i18n';

export const unstable_settings = { initialRouteName: 'index' };

export default function MoreLayout() {
  const { lang } = useLang();
  return (
    <Stack
      screenOptions={{
        headerTintColor: Brand.indigo,
        headerStyle: { backgroundColor: Colors.light.background },
        headerTitleStyle: { color: Colors.light.text },
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
      }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: t('more', lang) }} />
      <Stack.Screen name="[id]" options={{ title: '' }} />
      <Stack.Screen name="report" options={{ title: 'Report a mistake' }} />
    </Stack>
  );
}
