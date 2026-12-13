import { useCallback, useEffect, useRef } from 'react';
import { Alert, Linking, Pressable, Text } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { detectRedFlags, type RedFlag } from '@/lib/red-flags';
import { useDictation } from '@/lib/voice';

/**
 * A round mic button that types what you say. Hidden where voice input isn't available (Expo Go, web).
 *
 * Safety: every finished phrase is checked by src/lib/red-flags.ts. On emergency or crisis words,
 * `onRedFlag` is called so the screen can pin its 911/988 card. Screens that don't pass `onRedFlag`
 * get a system alert with Call 911 or Call/Text 988 buttons, so no mic in the app misses it.
 */
export function MicButton({
  onText,
  lang,
  autoStart,
  big,
  onRedFlag,
}: {
  onText: (t: string) => void;
  lang?: string;
  autoStart?: boolean;
  big?: boolean;
  onRedFlag?: (flag: RedFlag, text: string) => void;
}) {
  const c = useTheme();
  const t = useT();

  const heard = useCallback(
    (text: string) => {
      const flag = detectRedFlags(text);
      if (flag.level) {
        if (onRedFlag) onRedFlag(flag, text);
        else {
          const call911 = { text: t('safety.call911'), onPress: () => Linking.openURL('tel:911').catch(() => {}) };
          const call988 = { text: t('safety.call988'), onPress: () => Linking.openURL('tel:988').catch(() => {}) };
          const text988 = { text: t('safety.text988'), onPress: () => Linking.openURL('sms:988').catch(() => {}) };
          const close = { text: t('safety.close'), style: 'cancel' as const };
          if (flag.level === '911') Alert.alert(t('safety.rf911Title'), t('safety.rf911Body'), flag.crisis ? [call911, call988, text988, close] : [call911, close]);
          else Alert.alert(t('safety.rf988Title'), t('safety.rf988Body'), [call988, text988, call911, close]);
        }
      }
      onText(text);
    },
    [onText, onRedFlag, t],
  );

  const d = useDictation(heard, lang);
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
