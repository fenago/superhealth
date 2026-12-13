/**
 * Feedback you can feel or hear: haptics, and spoken announcements for screen readers.
 */
import * as Haptics from 'expo-haptics';
import { AccessibilityInfo, Platform } from 'react-native';

const on = Platform.OS !== 'web';

/** Light tick for taps on chips, checkboxes and toggles. */
export const tick = () => {
  if (on) Haptics.selectionAsync().catch(() => {});
};
/** Firmer feedback for main buttons. */
export const press = () => {
  if (on) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
};
/** Success buzz, e.g. reaching the step goal or saving a reminder. */
export const success = () => {
  if (on) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
};

/**
 * Say something out loud to VoiceOver or TalkBack users without moving their focus, e.g. "Saved" or
 * "Best choice: telehealth, about $30 to $90". Does nothing when no screen reader is running.
 * On iOS it waits for the current sentence instead of cutting it off. (WCAG 4.1.3 Status Messages)
 */
export function announce(text: string) {
  const s = text.trim();
  if (!s || Platform.OS === 'web') return;
  if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibilityWithOptions(s, { queue: true });
  else AccessibilityInfo.announceForAccessibility(s);
}
