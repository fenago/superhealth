import * as AppIntents from 'expo-app-intents';
import { router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';

/**
 * "Hey Siri, ask Super Health…", Spotlight, the Shortcuts app and the Action Button (iPhone, through
 * the Swift intents in app-intents/). Android gets the same screens from a long-press on the app icon
 * (plugins/with-android-shortcuts.js), which open superhealth:// links Expo Router already understands.
 */
export const SHORTCUT_ROUTES: Record<string, string> = {
  chat: '/tools/chat',
  translate: '/tools/translate',
  'walk-test': '/tools/walk-test',
  'pill-scan': '/tools/pill-scan',
  emergency: '/tools/emergency',
  pulse: '/tools/pulse',
  checkin: '/tools/checkin',
  snap: '/tools/snap',
};

export function ShortcutHandler() {
  const handled = useRef(new Set<string>());
  AppIntents.useAppIntents(async (pending) => {
    for (const inv of pending) {
      if (!handled.current.has(inv.id)) {
        handled.current.add(inv.id);
        const p = (inv.params ?? {}) as Record<string, unknown>;
        const route = SHORTCUT_ROUTES[String(p.route ?? '')];
        if (inv.name === 'open' && route) {
          const q = typeof p.q === 'string' && p.q.trim() ? p.q.trim() : undefined;
          // Let the app finish mounting its navigator before moving.
          setTimeout(() => router.push({ pathname: route as never, params: q ? { q } : route === '/tools/chat' ? { talk: '1' } : {} }), 250);
        }
      }
      await AppIntents.removePendingInvocationAsync(inv.id).catch(() => {});
    }
  });

  // Keep widgets and visit reminders fresh whenever the app comes to the front.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const refresh = () => {
      import('@/lib/widget-sync').then((m) => m.syncWidgets()).catch(() => {});
      import('@/lib/visit-prep').then((m) => m.scheduleVisitPrep()).catch(() => {});
    };
    const t = setTimeout(refresh, 1500);
    const sub = AppState.addEventListener('change', (st) => st === 'active' && refresh());
    return () => {
      clearTimeout(t);
      sub.remove();
    };
  }, []);
  return Platform.OS === 'web' ? null : <NotificationRouter />;
}

/** Tapping a notification that carries a screen (visit prep, refills…) opens that screen. Phones only. */
function NotificationRouter() {
  const seen = useRef(new Set<string>());
  const last = Notifications.useLastNotificationResponse();
  useEffect(() => {
    const url = last?.notification.request.content.data?.url;
    const id = last?.notification.request.identifier;
    if (typeof url === 'string' && url.startsWith('/') && id && !seen.current.has(id)) {
      seen.current.add(id);
      setTimeout(() => router.push(url as never), 250);
    }
  }, [last]);
  return null;
}
