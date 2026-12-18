import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import AppTabs from '@/components/app-tabs';
import { AmbientWatcher } from '@/components/ambient-watcher';
import { Celebrations } from '@/components/celebrate';
import { FallWatcher } from '@/components/fall-watcher';
import { FirstRun } from '@/components/first-run';
import { FixHost } from '@/components/graph-tools/fix-sheet';
import { ReportProblem, ScreenGuard } from '@/components/report-problem';
import { VoiceModeHost } from '@/components/voice-mode';
import { useTheme } from '@/hooks/use-theme';
import { LanguageProvider } from '@/lib/i18n';
import { LockProvider } from '@/lib/lock';
import { initAuth } from '@/lib/auth';
import { startErrorReports } from '@/lib/error-report';
import { defineLabDayTask } from '@/lib/lab-day-run';
import { definePharmacyTask } from '@/lib/pharmacy';
import { initPlus } from '@/lib/plus';
import { initNotifications } from '@/lib/reminders';
import { ShortcutHandler } from '@/lib/shortcuts';
import { useVoiceOpen } from '@/lib/voice-mode';
import { ThemePrefProvider, useThemePref } from '@/lib/theme-pref';
// Loads the saved "Learn about me" switches at start, so every learning gate sees them.
import '@/lib/learning';

// First, so anything that fails after this is seen.
startErrorReports();
initNotifications();
definePharmacyTask();
defineLabDayTask();
initPlus();
initAuth();

SplashScreen.preventAutoHideAsync();


export default function RootLayout() {
  // FirstRun hides the splash once it has read the welcome-seen flag. This is only the fallback.
  useEffect(() => {
    const id = setTimeout(() => SplashScreen.hideAsync().catch(() => {}), 2500);
    return () => clearTimeout(id);
  }, []);
  // A few seconds after start (never in the way of the first screen): purge old deleted rows and
  // their files, run the one-time backfills, then fold duplicate medicines, conditions and
  // allergies into one row each, for everyone on this phone.
  useEffect(() => {
    const id = setTimeout(() => {
      import('@/lib/repo/maintenance')
        .then((m) => m.runMaintenance())
        .catch((e) => console.warn('maintenance', e))
        .then(() => import('@/lib/you'))
        .then((m) => m.mergeAtStartup())
        .catch((e) => console.warn('startup merge', e));
    }, 4000);
    return () => clearTimeout(id);
  }, []);
  // "Your week in health": made when the app opens and 7+ days have passed, well after the first screen.
  useEffect(() => {
    const id = setTimeout(() => {
      import('@/lib/weekly-run').then((m) => m.weeklyAtStartup()).catch((e) => console.warn('weekly review', e));
    }, 8000);
    return () => clearTimeout(id);
  }, []);
  // New readings from Apple Health or Health Connect, when the person linked it, so they are in the record without a tap.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    const id = setTimeout(() => {
      import('@/lib/backup').then((m) => m.afterRestore()).catch((e) => console.warn('after restore', e));
      import('@/lib/health-import').then((m) => { if (!gone) stop = m.watchHealth(); }).catch((e) => console.warn('health at startup', e));
    }, 15000);
    return () => {
      gone = true;
      clearTimeout(id);
      stop?.();
    };
  }, []);
  // Medicine price and shortage lists: load the newest saved copy, then refresh whole lists on Wi-Fi when due.
  useEffect(() => {
    const id = setTimeout(() => {
      import('@/lib/drug-refresh-run').then((m) => m.drugDataAtStartup()).catch((e) => console.warn('drug data', e));
    }, 12000);
    // The health graph: move v1 Deep memory in, then bring the search index up to date (graph/migrate.ts).
    const g = setTimeout(() => {
      import('@/lib/graph/migrate').then((m) => m.graphAtStartup()).catch((e) => console.warn('graph', e));
    }, 20000);
    return () => {
      clearTimeout(id);
      clearTimeout(g);
    };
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
  const chatOpen = useVoiceOpen();
  const c = useTheme();
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, primary: c.accent, background: c.background, card: c.surface, text: c.text, border: c.line },
  };
  return (
    <ThemeProvider value={theme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <LockProvider>
        <ScreenGuard>
          <AppTabs />
        </ScreenGuard>
        <ScreenGuard quiet>
          <FirstRun />
        </ScreenGuard>
        <ScreenGuard quiet>
          <Celebrations />
          <FallWatcher />
          <AmbientWatcher />
          <ShortcutHandler />
        </ScreenGuard>
        <ScreenGuard quiet>
          <VoiceModeHost />
          <FixHost />
        </ScreenGuard>
        {/* The chat covers the screen, so it has its own report button (voice-mode.tsx). */}
        <ReportProblem active={!chatOpen} />
      </LockProvider>
    </ThemeProvider>
  );
}
