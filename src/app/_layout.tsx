import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import AppTabs from '@/components/app-tabs';
import { FirstRun } from '@/components/first-run';
import { useTheme } from '@/hooks/use-theme';
import { LanguageProvider } from '@/lib/i18n';
import { ThemePrefProvider, useThemePref } from '@/lib/theme-pref';

SplashScreen.preventAutoHideAsync();


export default function RootLayout() {
  useEffect(() => {
    SplashScreen.hideAsync();
  }, []);
  return (
    <ThemePrefProvider>
      <LanguageProvider>
        <Themed />
      </LanguageProvider>
    </ThemePrefProvider>
  );
}

function Themed() {
  const { scheme } = useThemePref();
  const c = useTheme();
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, primary: c.accent, background: c.background, card: c.surface, text: c.text, border: c.line },
  };
  return (
    <ThemeProvider value={theme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <AppTabs />
      <FirstRun />
    </ThemeProvider>
  );
}
