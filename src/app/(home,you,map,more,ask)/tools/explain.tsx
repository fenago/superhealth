import * as Speech from 'expo-speech';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { NextSteps } from '@/components/feature-ui';
import { AIAnswer, AIGate, PhotoButtons, PhotoPreview, type Photo } from '@/components/ai-ui';
import { Field, Label, useAIJson } from '@/components/tool-ui';
import { Button, Card, Chip, Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { useLang } from '@/lib/i18n';

const LANGS: [string, string, string][] = [
  ['English', 'en', 'en-US'],
  ['Spanish', 'es', 'es-US'],
  ['Haitian Creole', 'ht', 'fr-FR'],
  ['Portuguese', 'pt', 'pt-BR'],
  ['Vietnamese', 'vi', 'vi-VN'],
  ['Chinese', 'zh', 'zh-CN'],
  ['Arabic', 'ar', 'ar-SA'],
  ['Russian', 'ru', 'ru-RU'],
  ['French', 'fr', 'fr-FR'],
  ['Korean', 'ko', 'ko-KR'],
  ['Tagalog', 'tl', 'fil-PH'],
];
const LEVELS = ['Very simple (5th grade)', 'Simple', 'Detailed'];
/** On-screen names; the English values above go into the AI prompt. */
const LANG_KEYS: Record<string, MessageKey> = {
  'English': 'toolsa.explainLangEn',
  'Spanish': 'toolsa.explainLangEs',
  'Haitian Creole': 'toolsa.explainLangHt',
  'Portuguese': 'toolsa.explainLangPt',
  'Vietnamese': 'toolsa.explainLangVi',
  'Chinese': 'toolsa.explainLangZh',
  'Arabic': 'toolsa.explainLangAr',
  'Russian': 'toolsa.explainLangRu',
  'French': 'toolsa.explainLangFr',
  'Korean': 'toolsa.explainLangKo',
  'Tagalog': 'toolsa.explainLangTl',
};
const LEVEL_KEYS: Record<string, MessageKey> = {
  'Very simple (5th grade)': 'toolsa.explainLevelVerySimple',
  Simple: 'toolsa.explainLevelSimple',
  Detailed: 'toolsa.explainLevelDetailed',
};

/** Any medical paper (discharge papers, test results, a letter, an article) → plain words in your language, read aloud. */
export default function Explain() {
  const c = useTheme();
  const { lang } = useLang();
  const t = useT();
  const ai = useAIJson<unknown>();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [text, setText] = useState('');
  const [to, setTo] = useState(LANGS.find((l) => l[1] === lang)?.[0] ?? 'English');
  const [level, setLevel] = useState(LEVELS[0]);
  const [out, setOut] = useState('');
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => void Speech.stop(), []);

  const go = async (p?: Photo) => {
    const ph = p ?? photo;
    if (!ph && !text.trim()) return;
    setOut('');
    const instr = `Explain this medical document for a patient. Language: ${to}. Reading level: ${level}.
Start with one sentence saying what kind of paper it is. Then "What it says" in short bullet points, "Words to know" for any medical terms, and "Questions to ask your doctor" (2-4). Never add advice that isn't in the paper. Never give a diagnosis. If it mentions an emergency warning sign, put it first.
If it shows lab results: say "in, below or above the usual range" (never a disease name for their number), say ranges vary by lab, and if any result is marked critical or the lab called them, tell them first to follow the lab's advice or call their doctor now. Never convert units; repeat each number with the unit printed on the paper.`;
    const res = await ai.runText([...(ph ? [{ type: 'image' as const, path: ph.uri, base64: ph.base64 }] : []), { type: 'text', text: instr + (text.trim() ? `\n\nText:\n${text}` : '') }]);
    setOut(res);
  };

  const speak = () => {
    if (speaking) {
      Speech.stop();
      return setSpeaking(false);
    }
    const code = LANGS.find((l) => l[0] === to)?.[2] ?? 'en-US';
    setSpeaking(true);
    Speech.speak(out.replace(/[*#_`]/g, ''), { language: code, rate: 0.95, onDone: () => setSpeaking(false), onStopped: () => setSpeaking(false), onError: () => setSpeaking(false) });
  };

  return (
    <Screen noTopInset>
      {/* Lab numbers don't need the AI: the typed range view works for everyone. */}
      <Button title={t('labs.typeResult')} variant="ghost" onPress={() => router.push('/tools/lab-tests')} testID="explain-type-result" />
      <AIGate>
        <Muted>{t('toolsa.explainIntro')}</Muted>
        <Card>
          <Label>{t('toolsa.explainIn')}</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {LANGS.map(([l]) => (
              <Chip key={l} label={t(LANG_KEYS[l])} selected={to === l} onPress={() => setTo(l)} />
            ))}
          </View>
          <Label>{t('toolsa.explainHowSimple')}</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {LEVELS.map((l) => (
              <Chip key={l} label={t(LEVEL_KEYS[l])} selected={level === l} onPress={() => setLevel(l)} />
            ))}
          </View>
        </Card>
        <PhotoButtons
          onPhoto={(p) => {
            setPhoto(p);
            go(p);
          }}
          label={t('toolsa.explainPhoto')}
        />
        {photo ? <PhotoPreview uri={photo.uri} /> : null}
        <Card>
          <Label>{t('toolsa.explainPaste')}</Label>
          <Field value={text} onChangeText={setText} multiline placeholder={t('toolsa.explainPastePlaceholder')} />
          <Button title={ai.busy ? t('toolsa.working') : t('toolsa.explainBtn')} onPress={() => go()} />
        </Card>
        {ai.busy || out ? <AIAnswer text={out || ai.raw} busy={ai.busy} title={t('toolsa.explainResultTitle')} /> : null}
        {out ? <Button title={speaking ? t('toolsa.explainStop') : t('toolsa.explainRead')} variant="ghost" onPress={speak} /> : null}
        {ai.err ? <Muted style={{ color: c.danger }}>{ai.err}</Muted> : null}
      </AIGate>
      <NextSteps id="explain" />
    </Screen>
  );
}
