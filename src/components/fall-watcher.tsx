import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import * as SMS from 'expo-sms';
import * as Speech from 'expo-speech';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Modal, Pressable, Text, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { useT, type TFn } from '@/i18n';
import { useLang } from '@/lib/i18n';
import { loadIce } from '@/lib/emergency';
import { fallOn, fallSupported, onFallSetting, setTestHandler, watchFalls } from '@/lib/fall';

const WAIT = 30;

/** Voice for spoken prompts. Creole has no iOS voice, so it's read with a French one (as in Explain). */
const VOICE = { en: 'en-US', es: 'es-US', ht: 'fr-FR' } as const;

/**
 * Always mounted. While fall check-in is on and the app is open, watches for a fall and asks
 * "Are you OK?" out loud. No answer in 30 seconds: opens a text to the emergency contacts with
 * the location, and offers a big Call 911 button. Phones don't let apps send texts on their own,
 * so the screen never says help is on the way: it says what was (or wasn't) actually sent.
 */
export function FallWatcher() {
  const c = useTheme();
  const [on, setOn] = useState(false);
  const [asking, setAsking] = useState(false);
  const [left, setLeft] = useState(WAIT);
  const [helpReady, setHelpReady] = useState(false);
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const t = useT();
  const { lang } = useLang();
  // start() and getHelp() run from listeners set up once, so they read the language through refs.
  const tRef = useRef<TFn>(t);
  const langRef = useRef(lang);
  useEffect(() => {
    tRef.current = t;
    langRef.current = lang;
  }, [t, lang]);
  const T: TFn = (key, vars) => tRef.current(key, vars);
  const say = (text: string) => Speech.speak(text, { rate: 0.9, language: VOICE[langRef.current] });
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
    setSent(false);
    setLeft(WAIT);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    say(T('safety.fallSpeakAsk'));
    timer.current = setInterval(() => {
      setLeft((n) => {
        if (n % 10 === 0 && n > 0 && n < WAIT) say(T('safety.fallAreYouOk'));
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
    setSent(false);
    say(T('safety.fallSpeakNobody'));
    const ice = await loadIce();
    const phones = (ice?.contacts ?? []).map((x) => x.phone).filter(Boolean);
    let where = '';
    try {
      const perm = await Location.getForegroundPermissionsAsync();
      if (perm.granted) {
        const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        where = ` ${T('safety.fallHere', { url: `https://maps.google.com/?q=${p.coords.latitude.toFixed(5)},${p.coords.longitude.toFixed(5)}` })}`;
      }
    } catch {}
    if (!phones.length) {
      setNote(T('safety.fallNoContacts'));
      return;
    }
    if (await SMS.isAvailableAsync()) {
      // iOS reports 'sent' or 'cancelled'; Android always reports 'unknown'. Only 'sent' counts as told.
      const { result } = await SMS.sendSMSAsync(phones, `${ice?.name ? ice.name + ': ' : ''}${T('safety.fallSmsBody')}${where}`).catch(() => ({ result: 'cancelled' as const }));
      setSent(result === 'sent');
      setNote(result === 'sent' ? T('safety.fallSent') : result === 'unknown' ? T('safety.fallUnknown') : T('safety.fallCancelled'));
    } else setNote(T('safety.fallNoSms', { name: ice?.contacts[0]?.name ?? '', phone: phones[0] }));
  }

  if (!asking) return null;
  return (
    <Modal visible animationType="fade" onRequestClose={ok}>
      <View style={{ flex: 1, backgroundColor: c.background, padding: 28, paddingTop: 90, gap: 24 }}>
        <Text accessibilityRole="header" style={{ color: c.text, fontSize: 40, fontWeight: '800' }}>
          {t('safety.fallAreYouOk')}
        </Text>
        <Text testID="fall-status" accessibilityLiveRegion="polite" style={{ color: c.textSecondary, fontSize: 20, lineHeight: 28 }}>
          {helpReady ? (sent ? t('safety.fallSent') : t('safety.fallNobodyTold')) : t('safety.fallCountdown', { n: left })}
        </Text>
        <Pressable accessibilityRole="button" onPress={ok} style={{ backgroundColor: c.primary, borderRadius: 22, paddingVertical: 30, alignItems: 'center' }}>
          <Text style={{ color: c.onPrimary, fontSize: 30, fontWeight: '800' }}>{t('safety.fallImOk')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityHint={t('safety.hint911')}
          onPress={() => Linking.openURL('tel:911')}
          style={{ backgroundColor: c.danger, borderRadius: 22, paddingVertical: 24, alignItems: 'center' }}>
          <Text style={{ color: c.onDanger, fontSize: 26, fontWeight: '800' }}>{t('safety.call911')}</Text>
        </Pressable>
        {!helpReady || (!sent && note) ? (
          <Pressable accessibilityRole="button" onPress={() => (clear(), setLeft(0), getHelp())} style={{ paddingVertical: 14, alignItems: 'center', minHeight: 48 }}>
            <Text style={{ color: c.text, fontSize: 19, fontWeight: '700', textDecorationLine: 'underline' }}>
              {helpReady ? t('safety.fallTryAgain') : t('safety.fallTextFamily')}
            </Text>
          </Pressable>
        ) : null}
        {note && note !== t('safety.fallSent') ? <Text style={{ color: c.text, fontSize: 17 }}>{note}</Text> : null}
      </View>
    </Modal>
  );
}
