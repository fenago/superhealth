import { I18nManager, type ViewStyle } from 'react-native';

/**
 * Right-to-left helpers (Arabic, Hebrew, Farsi, Urdu, Pashto). The layout itself flips through
 * I18nManager.forceRTL (src/lib/i18n.tsx) plus start/end styles; these handle what doesn't flip by itself:
 * arrows and chevrons that point a direction.
 */
export const rtl = () => I18nManager.isRTL;

/** "Forward" and "back" chevrons as text. */
export const fwd = () => (I18nManager.isRTL ? '‹' : '›');
export const back = () => (I18nManager.isRTL ? '›' : '‹');

/** SF Symbol names that point left or right (chevron.right, arrow.left, arrowshape.turn.up.left…). */
export const isDirectionalIcon = (name: unknown) =>
  typeof name === 'string' && /(chevron|arrow|arrowshape|arrowtriangle)[\w.]*\.(left|right|forward|backward)|\.(forward|backward)(\.|$)/.test(name);

/** Mirror a directional icon in right-to-left layouts. */
export function mirrorIf(name: unknown): ViewStyle | undefined {
  return I18nManager.isRTL && isDirectionalIcon(name) ? { transform: [{ scaleX: -1 }] } : undefined;
}
