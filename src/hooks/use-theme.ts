import { Colors } from '@/constants/theme';
import { useThemePref } from '@/lib/theme-pref';

/** The current palette: light or dark, from the user's choice in More (Light, Dark or System). */
export function useTheme() {
  return Colors[useThemePref().scheme];
}
