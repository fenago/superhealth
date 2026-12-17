/**
 * Shared pieces for the motion and vibration checks (sit-stand, tug, scg, foot-feel): recording the
 * accelerometer, speaking a cue, a big tap target and a +/- fixer. Math is in lib/motion-checks-math.ts.
 */
import { Accelerometer } from 'expo-sensors';
import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { speakCue } from '@/lib/voice-cues';
import type { Sample } from '@/lib/motion-checks-math';
import { loadForm } from '@/lib/profile';

/** Is the accelerometer there? null while checking. */
export function useAccelAvailable() {
  const [avail, setAvail] = useState<boolean | null>(null);
  useEffect(() => {
    (Platform.OS === 'web' ? Promise.resolve(false) : Accelerometer.isAvailableAsync()).then(setAvail).catch(() => setAvail(false));
  }, []);
  return avail;
}

/**
 * Starts recording the accelerometer (g) about every `intervalMs`. Times are the phone's own sensor
 * times in ms (steady spacing), or the clock when missing.
 */
export function recordAccel(intervalMs = 10) {
  const samples: Sample[] = [];
  Accelerometer.setUpdateInterval(intervalMs);
  const sub = Accelerometer.addListener((m) => samples.push({ t: m.timestamp && m.timestamp > 0 ? m.timestamp * 1000 : Date.now(), x: m.x, y: m.y, z: m.z }));
  return { samples, stop: () => sub.remove() };
}

/** The spoken coach (lib/voice-cues.ts): respects the voice switch and the screen reader. */
export function say(text: string, lang: string) {
  speakCue(text, lang, { now: true });
}

/** Age and sex from the person's profile (the graph), for norms. */
export function useAgeSex() {
  const [v, setV] = useState<{ age: number | null; sex: 'M' | 'F' | '' }>({ age: null, sex: '' });
  useEffect(() => {
    loadForm()
      .then((f) => {
        const age = f?.age ? parseInt(f.age, 10) : NaN;
        setV({ age: Number.isFinite(age) ? age : null, sex: f?.sex ?? '' });
      })
      .catch(() => {});
  }, []);
  return v;
}

/** A very large tap target (helpers and people with eyes closed). No haptic of its own. */
export function BigTap({ label, onPress, testID, hint }: { label: string; onPress: () => void; testID?: string; hint?: string }) {
  const c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({ minHeight: 140, borderRadius: 24, backgroundColor: pressed ? c.text : c.primary, alignItems: 'center', justifyContent: 'center', padding: 16 })}>
      {({ pressed }) => <Text style={{ fontSize: 28, fontWeight: '800', color: pressed ? c.background : c.onPrimary, textAlign: 'center' }}>{label}</Text>}
    </Pressable>
  );
}

/** "- value +" to fix a count or time before saving. */
export function Fixer({ value, onLess, onMore, lessLabel, moreLabel, a11yValue, testID }: { value: string; onLess: () => void; onMore: () => void; lessLabel: string; moreLabel: string; a11yValue: string; testID?: string }) {
  const c = useTheme();
  const btn = (label: string, sign: string, on: () => void, id: string) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={on} hitSlop={8} testID={id} style={{ width: 56, height: 56, borderRadius: 28, borderWidth: 1.5, borderColor: c.line, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontSize: 28, fontWeight: '700', color: c.text }}>{sign}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18 }} testID={testID}>
      {btn(lessLabel, '−', onLess, `${testID}-less`)}
      <Text accessibilityLabel={a11yValue} style={[Type.title1, { color: c.text, minWidth: 90, textAlign: 'center' }]}>
        {value}
      </Text>
      {btn(moreLabel, '+', onMore, `${testID}-more`)}
    </View>
  );
}

/** The big countdown or timer number. */
export function BigNumber({ n, label }: { n: number | string; label: string }) {
  const c = useTheme();
  return (
    <Text accessibilityRole="timer" accessibilityLabel={label} style={{ fontSize: 64, fontWeight: '800', color: c.text, textAlign: 'center' }}>
      {n}
    </Text>
  );
}
