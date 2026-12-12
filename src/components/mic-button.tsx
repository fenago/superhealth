import { useEffect, useRef } from 'react';
import { Pressable, Text } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { useDictation } from '@/lib/voice';

/** A round mic button that types what you say. Hidden where voice input isn't available (Expo Go, web). */
export function MicButton({ onText, lang, autoStart, big }: { onText: (t: string) => void; lang?: string; autoStart?: boolean; big?: boolean }) {
  const c = useTheme();
  const d = useDictation(onText, lang);
  const started = useRef(false);
  useEffect(() => {
    if (autoStart && d.available && !started.current) {
      started.current = true;
      d.start();
    }
  }, [autoStart, d]);
  if (!d.available) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={d.listening ? 'Stop listening' : 'Speak instead of typing'}
      onPress={d.listening ? d.stop : d.start}
      style={({ pressed }) => ({
        width: big ? 64 : 44,
        height: big ? 64 : 44,
        borderRadius: big ? 32 : 22,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: d.listening ? c.human : c.surface,
        borderWidth: 1,
        borderColor: d.listening ? c.human : c.line,
        opacity: pressed ? 0.75 : 1,
      })}>
      <Text style={{ fontSize: big ? 28 : 20 }}>{d.listening ? '⏹' : '🎙️'}</Text>
    </Pressable>
  );
}
