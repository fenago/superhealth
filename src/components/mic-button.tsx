import { useCallback, useEffect, useRef } from 'react';
import { Alert, Linking, Modal, Pressable, Text, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { useLang } from '@/lib/i18n';
import { announce, press, success } from '@/lib/haptics';
import { useMotion } from '@/lib/motion-pref';
import { detectRedFlags, type RedFlag } from '@/lib/red-flags';
import { useDictation } from '@/lib/voice';

/**
 * A round mic button that types what you say. Hidden where voice input isn't available (Expo Go, web).
 * Reusable anywhere:
 *
 *   <MicButton onText={(said) => setQ(said)} lang={lang} />
 *
 * Props: onText(text) (required, each finished phrase), lang (an app language like 'vi' or a locale; default: the app's language),
 * autoStart, big (64 pt instead of 44), onRedFlag(flag, text), onLongPress (the Ask tab uses it to start
 * hands-free voice; VoiceOver users get it as the "long press" action).
 *
 * While listening: a haptic on start and stop, a pulsing ring around the mic (a still, bold ring when
 * Reduce Motion or "Moving backgrounds" is off), and a sheet with a live "Listening…" label, the words
 * as they are heard, and a big Stop button. VoiceOver hears "Listening" and the final words.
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
  onLongPress,
  longPressHint,
}: {
  onText: (t: string) => void;
  lang?: string;
  autoStart?: boolean;
  big?: boolean;
  onRedFlag?: (flag: RedFlag, text: string) => void;
  onLongPress?: () => void;
  longPressHint?: string;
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
      announce(text);
      onText(text);
    },
    [onText, onRedFlag, t],
  );

  const app = useLang().lang;
  const d = useDictation(heard, lang ?? app);
  const started = useRef(false);
  const start = useCallback(() => {
    press();
    announce(t('ai.micListening'));
    d.start();
  }, [d, t]);
  const manual = useRef(false);
  const stop = useCallback(() => {
    manual.current = true;
    success();
    d.stop();
  }, [d]);

  useEffect(() => {
    if (autoStart && d.available && !started.current) {
      started.current = true;
      start();
    }
  }, [autoStart, d.available, start]);

  // A gentle haptic when listening ends on its own (the person stopped talking).
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !d.listening && !manual.current) press();
    if (!d.listening) manual.current = false;
    was.current = d.listening;
  }, [d.listening]);

  if (!d.available) return null;
  const size = big ? 64 : 44;
  return (
    <>
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <PulseRing size={size} on={d.listening} color={c.human} />
        <Pressable
          testID="mic-button"
          accessibilityRole="button"
          accessibilityLabel={d.listening ? t('ai.micStop') : t('ai.micSpeak')}
          accessibilityState={{ selected: d.listening }}
          accessibilityHint={onLongPress ? longPressHint : undefined}
          accessibilityActions={onLongPress ? [{ name: 'activate' }, { name: 'longpress' }] : undefined}
          onAccessibilityAction={(e) => {
            if (e.nativeEvent.actionName === 'longpress') onLongPress?.();
            else if (d.listening) stop();
            else start();
          }}
          onPress={d.listening ? stop : start}
          onLongPress={
            onLongPress
              ? () => {
                  if (d.listening) d.stop();
                  press();
                  onLongPress();
                }
              : undefined
          }
          hitSlop={6}
          style={({ pressed }) => ({
            width: size,
            height: size,
            borderRadius: size / 2,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: d.listening ? c.human : c.surface,
            borderWidth: 1,
            borderColor: d.listening ? c.human : c.line,
            opacity: pressed ? 0.75 : 1,
          })}>
          <Text style={{ fontSize: big ? 28 : 20 }}>{d.listening ? '⏹' : '🎙️'}</Text>
        </Pressable>
      </View>
      <Modal visible={d.listening} transparent animationType="fade" onRequestClose={stop} statusBarTranslucent>
        <Pressable accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onPress={stop} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.25)' }} />
        <View
          testID="mic-sheet"
          accessibilityViewIsModal
          style={{
            backgroundColor: c.background,
            borderTopStartRadius: 24,
            borderTopEndRadius: 24,
            paddingTop: 24,
            paddingBottom: 40,
            paddingHorizontal: 24,
            alignItems: 'center',
            gap: 16,
            borderTopWidth: 1,
            borderColor: c.line,
          }}>
          <View style={{ width: 96, height: 96, alignItems: 'center', justifyContent: 'center' }}>
            <PulseRing size={96} on color={c.human} />
            <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: c.human, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 40 }} accessibilityElementsHidden>
                🎙️
              </Text>
            </View>
          </View>
          <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 22, fontWeight: '700' }}>
            {t('ai.micListening')}
          </Text>
          <Text
            testID="mic-live"
            accessibilityLiveRegion="polite"
            style={{ color: d.partial ? c.text : c.textSecondary, fontSize: 18, lineHeight: 26, textAlign: 'center', minHeight: 52 }}>
            {d.partial || t('ai.micHint')}
          </Text>
          <Pressable
            testID="mic-stop"
            accessibilityRole="button"
            accessibilityLabel={t('ai.micStop')}
            onPress={stop}
            style={({ pressed }) => ({
              minHeight: 56,
              alignSelf: 'stretch',
              borderRadius: 28,
              backgroundColor: c.human,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? 0.8 : 1,
            })}>
            <Text style={{ color: '#fff', fontSize: 18, fontWeight: '700' }}>⏹ {t('ai.micStop')}</Text>
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

/**
 * The listening ring: grows and fades on a loop. With Reduce Motion (the phone's setting) or
 * "Moving backgrounds" off, it is a still, bold ring instead.
 */
function PulseRing({ size, on, color }: { size: number; on: boolean; color: string }) {
  const reduce = useReducedMotion();
  const motion = useMotion();
  const still = reduce || !motion;
  const p = useSharedValue(0);
  useEffect(() => {
    if (on && !still) p.value = withRepeat(withTiming(1, { duration: 1100, easing: Easing.out(Easing.quad) }), -1, false);
    else {
      cancelAnimation(p);
      p.value = 0;
    }
  }, [on, still, p]);
  const style = useAnimatedStyle(() => ({
    opacity: on ? (still ? 1 : 0.55 * (1 - p.value)) : 0,
    transform: [{ scale: still ? 1.18 : 1 + p.value * 0.6 }],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2, borderWidth: still ? 4 : 3, borderColor: color, backgroundColor: still ? 'transparent' : color }, style]}
    />
  );
}
