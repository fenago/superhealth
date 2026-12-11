import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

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
