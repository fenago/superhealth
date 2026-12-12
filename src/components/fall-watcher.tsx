import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import * as SMS from 'expo-sms';
import * as Speech from 'expo-speech';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Modal, Pressable, Text, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { loadIce } from '@/lib/emergency';
import { fallOn, fallSupported, onFallSetting, setTestHandler, watchFalls } from '@/lib/fall';

const WAIT = 30;

/**
 * Always mounted. While fall check-in is on and the app is open, watches for a fall and asks
 * "Are you OK?" out loud. No answer in 30 seconds: opens a text to the emergency contacts with
 * the location, and offers a big Call 911 button. Phones don't let apps send texts on their own.
 */
export function FallWatcher() {
  const c = useTheme();
  const [on, setOn] = useState(false);
  const [asking, setAsking] = useState(false);
  const [left, setLeft] = useState(WAIT);
  const [helpReady, setHelpReady] = useState(false);
  const [note, setNote] = useState('');
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const read = () => fallOn().then(setOn);
    read();
    const off = onFallSetting(read);
    setTestHandler(() => start());
    return () => {
      off();
      setTestHandler(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!on || !fallSupported) return;
    let stop = watchFalls(() => start());
    const sub = AppState.addEventListener('change', (s) => {
      stop();
      if (s === 'active') stop = watchFalls(() => start());
      else stop = () => {};
    });
    return () => {
      stop();
      sub.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);

  const clear = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };

  function start() {
    clear();
    setAsking(true);
    setHelpReady(false);
    setNote('');
    setLeft(WAIT);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Speech.speak('Are you OK? Tap I am OK if you are fine. If not, I will get help ready.', { rate: 0.9 });
    timer.current = setInterval(() => {
      setLeft((n) => {
        if (n % 10 === 0 && n > 0 && n < WAIT) Speech.speak('Are you OK?');
        if (n <= 1) {
          clear();
          getHelp();
          return 0;
        }
        return n - 1;
      });
    }, 1000);
  }

  const ok = () => {
    clear();
    Speech.stop();
    setAsking(false);
  };

  async function getHelp() {
    setHelpReady(true);
    Speech.speak('Getting help ready. Tap call 9 1 1 or send the text to your family.');
    const ice = await loadIce();
    const phones = (ice?.contacts ?? []).map((x) => x.phone).filter(Boolean);
    let where = '';
    try {
      const perm = await Location.getForegroundPermissionsAsync();
      if (perm.granted) {
        const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        where = ` I am here: https://maps.google.com/?q=${p.coords.latitude.toFixed(5)},${p.coords.longitude.toFixed(5)}`;
      }
    } catch {}
    if (!phones.length) {
      setNote('No emergency contacts yet. Add them in the Emergency card.');
      return;
    }
    if (await SMS.isAvailableAsync()) {
      await SMS.sendSMSAsync(phones, `${ice?.name ? ice.name + ': ' : ''}I may have fallen and did not answer my phone's check-in. Please call me.${where}`);
      setNote('Text opened. Tap send if it did not go.');
    } else setNote(`Call ${ice?.contacts[0]?.name ?? 'your contact'}: ${phones[0]}`);
  }

  if (!asking) return null;
  return (
    <Modal visible animationType="fade" onRequestClose={ok}>
      <View style={{ flex: 1, backgroundColor: c.background, padding: 28, paddingTop: 90, gap: 24 }}>
        <Text style={{ color: c.text, fontSize: 40, fontWeight: '800' }}>Are you OK?</Text>
        <Text style={{ color: c.textSecondary, fontSize: 20, lineHeight: 28 }}>
          {helpReady ? 'Help is ready. Call 911 or send the text to your family.' : `It looked like a fall. If we don’t hear from you in ${left} seconds, we’ll get help ready.`}
        </Text>
        <Pressable accessibilityRole="button" onPress={ok} style={{ backgroundColor: c.primary, borderRadius: 22, paddingVertical: 30, alignItems: 'center' }}>
          <Text style={{ color: c.onPrimary, fontSize: 30, fontWeight: '800' }}>I’m OK</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => Linking.openURL('tel:911')} style={{ backgroundColor: c.danger, borderRadius: 22, paddingVertical: 24, alignItems: 'center' }}>
          <Text style={{ color: '#fff', fontSize: 26, fontWeight: '800' }}>Call 911</Text>
        </Pressable>
        {!helpReady ? (
          <Pressable accessibilityRole="button" onPress={() => (clear(), setLeft(0), getHelp())} style={{ paddingVertical: 14, alignItems: 'center' }}>
            <Text style={{ color: c.text, fontSize: 19, fontWeight: '700', textDecorationLine: 'underline' }}>I need help: text my family</Text>
          </Pressable>
        ) : null}
        {note ? <Text style={{ color: c.text, fontSize: 17 }}>{note}</Text> : null}
      </View>
    </Modal>
  );
}
