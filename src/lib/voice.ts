/* eslint-disable @typescript-eslint/no-require-imports */
import { useEffect, useRef, useState } from 'react';

import { inExpoGo } from '@/lib/native';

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

const LOCALES: Record<string, string> = { en: 'en-US', es: 'es-US', ht: 'fr-FR' };
/** A short app language (en/es/ht) or a full locale like vi-VN. */
const localeOf = (lang: string) => LOCALES[lang] ?? (lang.includes('-') ? lang : 'en-US');

export function useDictation(onText: (text: string) => void, lang = 'en') {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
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
        if (t && e.isFinal) cb.current(t);
      }),
      m.addListener('end', () => setListening(false)),
      m.addListener('error', (e: any) => {
        setListening(false);
        setError(e.message || 'Voice input stopped.');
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
    m.start({ lang: locale, interimResults: false, continuous: false, addsPunctuation: false, requiresOnDeviceRecognition: m.supportsOnDeviceRecognition?.() ?? false });
    setListening(true);
  };
  const stop = () => {
    m?.stop();
    setListening(false);
  };

  return { available: !!m, listening, error, start, stop };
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
