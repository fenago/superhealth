/**
 * The app ships with the light theme for now (a dark palette is ready in constants/theme.ts).
 * To follow the phone's setting later, read useColorScheme() here and set
 * "userInterfaceStyle": "automatic" in app.json.
 */
import { Colors } from '@/constants/theme';

export function useTheme() {
  return Colors.light;
}
