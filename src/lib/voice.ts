/* eslint-disable @typescript-eslint/no-require-imports */
import { useEffect, useRef, useState } from 'react';

import { inExpoGo } from '@/lib/native';
import { languageInfo, sttLocale } from '@/lib/languages';

/** Speech-to-text, on the phone when the language allows it. Lazily loaded so Expo Go doesn't crash. */
function mod(): any | null {
  if (inExpoGo) return null;
  try {
    const m = require('expo-speech-recognition').ExpoSpeechRecognitionModule;
    return m?.isRecognitionAvailable?.() ? m : null;
  } catch {
    return null;
  }
}

/** An app language from src/lib/languages.ts ('vi', 'zh-Hans'…) or a full locale like vi-VN. */
const localeOf = (lang: string) => (languageInfo(lang) ? sttLocale(lang) : lang.includes('-') ? lang : 'en-US');

export function useDictation(onText: (text: string) => void, lang = 'en') {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  /** What has been heard so far in this phrase (live, before it is final). */
  const [partial, setPartial] = useState('');
  const cb = useRef(onText);
  useEffect(() => {
    cb.current = onText;
  }, [onText]);
  const m = mod();

  useEffect(() => {
    if (!m) return;
    const subs = [
      m.addListener('result', (e: any) => {
        const t = e.results?.[0]?.transcript;
        if (t && e.isFinal) {
          setPartial('');
          cb.current(t);
        } else if (t) setPartial(t);
      }),
      m.addListener('end', () => {
        setListening(false);
        setPartial('');
      }),
      m.addListener('error', (e: any) => {
        setListening(false);
        setPartial('');
        if (e.error !== 'aborted') setError(e.message || 'Voice input stopped.');
      }),
    ];
    return () => subs.forEach((s: any) => s.remove());
  }, [m]);

  const start = async () => {
    if (!m) return;
    setError('');
    const p = await m.requestPermissionsAsync();
    if (!p.granted) return setError('Microphone or speech access is off. You can allow it in Settings.');
    const locale = localeOf(lang);
    setPartial('');
    m.start({ lang: locale, interimResults: true, continuous: false, addsPunctuation: false, requiresOnDeviceRecognition: m.supportsOnDeviceRecognition?.() ?? false });
    setListening(true);
  };
  const stop = () => {
    m?.stop();
    setListening(false);
  };

  return { available: !!m, listening, partial, error, start, stop };
}

/** Long, continuous transcription (doctor visit recorder). Keeps everything said until stopped. */
export function useTranscriber(lang = 'en') {
  const [listening, setListening] = useState(false);
  const [text, setText] = useState('');
  const [partial, setPartial] = useState('');
  const [error, setError] = useState('');
  const m = mod();

  useEffect(() => {
    if (!m) return;
    const subs = [
      m.addListener('result', (e: any) => {
        const t = e.results?.[0]?.transcript ?? '';
        if (e.isFinal) {
          setText((x) => (x ? x + ' ' : '') + t);
          setPartial('');
        } else setPartial(t);
      }),
      m.addListener('end', () => setListening(false)),
      m.addListener('error', (e: any) => {
        if (e.error === 'no-speech') return;
        setListening(false);
        setError(e.message || 'Recording stopped.');
      }),
    ];
    return () => subs.forEach((s: any) => s.remove());
  }, [m]);

  const start = async (locale?: string) => {
    if (!m) return;
    setError('');
    const p = await m.requestPermissionsAsync();
    if (!p.granted) return setError('Microphone or speech access is off. You can allow it in Settings.');
    m.start({
      lang: localeOf(locale ?? lang),
      interimResults: true,
      continuous: true,
      addsPunctuation: true,
      requiresOnDeviceRecognition: m.supportsOnDeviceRecognition?.() ?? false,
      iosTaskHint: 'dictation',
    });
    setListening(true);
  };
  const stop = () => {
    m?.stop();
    setListening(false);
  };
  return { available: !!m, listening, text, partial, error, start, stop, setText };
}
