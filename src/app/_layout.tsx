import { DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import AppTabs from '@/components/app-tabs';
import { FirstRun } from '@/components/first-run';
import { Brand, Colors } from '@/constants/theme';
import { LanguageProvider } from '@/lib/i18n';

SplashScreen.preventAutoHideAsync();

const theme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: Brand.indigo,
    background: Colors.light.background,
    card: Colors.light.surface,
    text: Colors.light.text,
    border: Colors.light.line,
  },
};

export default function RootLayout() {
  useEffect(() => {
    SplashScreen.hideAsync();
  }, []);
  return (
    <LanguageProvider>
      <ThemeProvider value={theme}>
        <StatusBar style="dark" />
        <AppTabs />
        <FirstRun />
      </ThemeProvider>
    </LanguageProvider>
  );
}
