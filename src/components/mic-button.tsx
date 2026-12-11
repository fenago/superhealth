import { Pressable, Text } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { useDictation } from '@/lib/voice';

/** A round mic button that types what you say. Hidden where voice input isn't available (Expo Go, web). */
export function MicButton({ onText, lang }: { onText: (t: string) => void; lang?: string }) {
  const c = useTheme();
  const d = useDictation(onText, lang);
  if (!d.available) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={d.listening ? 'Stop listening' : 'Speak instead of typing'}
      onPress={d.listening ? d.stop : d.start}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: d.listening ? c.human : c.surface,
        borderWidth: 1,
        borderColor: d.listening ? c.human : c.line,
        opacity: pressed ? 0.75 : 1,
      })}>
      <Text style={{ fontSize: 20 }}>{d.listening ? '⏹' : '🎙️'}</Text>
    </Pressable>
  );
}
