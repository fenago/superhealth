import * as AppIntents from 'expo-app-intents';
import { router } from 'expo-router';
import { useRef } from 'react';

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
  return null;
}
