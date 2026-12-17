import * as Clipboard from 'expo-clipboard';
import { useState, type ReactNode } from 'react';
import { Share, Text, TextInput, View, type StyleProp, type TextStyle } from 'react-native';

import { openLink } from '@/components/rich-text';
import { Button, Card, Muted } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { parseJSON, runAI, type Part, type RunOpts } from '@/lib/ai';
import { success } from '@/lib/haptics';
import { savePDF, textToHTML } from '@/lib/pdf';
import { aiLanguageName } from '@/lib/languages';

/** A plain text box in the app's style. */
export function Field(props: React.ComponentProps<typeof TextInput>) {
  const c = useTheme();
  return (
    <TextInput
      placeholderTextColor={c.textSecondary}
      // Short boxes hold names, doses and numbers: autocorrect turned "Losartan" into "Lisa Ryan".
      autoCorrect={!!props.multiline}
      spellCheck={!!props.multiline}
      {...props}
      style={[
        { backgroundColor: c.glassFill, borderColor: c.glassStroke, borderWidth: 1, borderRadius: Radius.lg, paddingHorizontal: 16, paddingVertical: 13, fontSize: 15.5, color: c.text },
        props.multiline ? { minHeight: 110, textAlignVertical: 'top' } : null,
        props.style,
      ]}
    />
  );
}

export function Label({ children }: { children: ReactNode }) {
  const c = useTheme();
  return <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{children}</Text>;
}

export function Bullets({ items, title, color, style }: { items?: string[]; title?: string; color?: string; style?: StyleProp<TextStyle> }) {
  const c = useTheme();
  if (!items?.length) return null;
  return (
    <View style={{ gap: 3 }}>
      {title ? <Text style={{ color: color ?? c.text, fontWeight: '800', fontSize: 15.5 }}>{title}</Text> : null}
      {items.map((s, i) => (
        <Text key={i} style={[{ color: c.text, fontSize: 15, lineHeight: 21 }, style]}>
          • {s}
        </Text>
      ))}
    </View>
  );
}

/** Outside links (government pages, nonprofits). */
export function Links({ links, title }: { links: [string, string][]; title?: string }) {
  const c = useTheme();
  const t = useT();
  return (
    <Card>
      <Text style={{ color: c.text, fontWeight: '800', fontSize: 15.5 }}>{title ?? t('screens.toolLinks')}</Text>
      {links.map(([label, url]) => (
        <Text key={url} onPress={() => openLink(url)} style={{ color: c.accent, fontSize: 15, fontWeight: '600', paddingVertical: 3 }}>
          {label} ›
        </Text>
      ))}
    </Card>
  );
}

/** A letter or script the person can edit, copy, share or save as a PDF. */
export function LetterCard({ title, text, note }: { title: string; text: string; note?: string }) {
  const c = useTheme();
  const t = useT();
  const [body, setBody] = useState(text);
  const [copied, setCopied] = useState(false);
  const [seen, setSeen] = useState(text);
  if (seen !== text) {
    setSeen(text);
    setBody(text);
  }
  return (
    <Card testID="letter">
      <Text style={{ color: c.text, fontWeight: '800', fontSize: 17 }}>{title}</Text>
      <Muted>{t('screens.toolLetterHint')}</Muted>
      <Field value={body} onChangeText={setBody} multiline style={{ minHeight: 260, fontSize: 14.5 }} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Button
          title={copied ? t('screens.toolCopied') : t('screens.toolCopy')}
          variant="ghost"
          onPress={async () => {
            await Clipboard.setStringAsync(body);
            success();
            setCopied(true);
          }}
        />
        <Button title={t('screens.tipShare')} variant="ghost" onPress={() => Share.share({ message: body })} />
        <Button title={t('screens.toolSavePdf')} variant="ghost" onPress={() => savePDF(textToHTML(title, body), title)} />
      </View>
      {note ? <Text style={{ color: c.textSecondary, fontSize: 12 }}>{note}</Text> : null}
    </Card>
  );
}

/** Run the AI and parse a JSON answer, with busy / error state. */
export function useAIJson<T>() {
  const t = useT();
  const [data, setData] = useState<T | null>(null);
  const [raw, setRaw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  /** `opts`: e.g. { photos: 'scene' } for a picture that is not a document (photo-guard.ts). */
  const run = async (parts: Part[], check: (d: T) => boolean = () => true, failMsg?: string, opts?: RunOpts) => {
    setData(null);
    setRaw('');
    setErr('');
    setBusy(true);
    try {
      const out = await runAI(parts, setRaw, undefined, undefined, opts);
      const j = parseJSON<T>(out);
      if (j && check(j)) {
        setData(j);
        success();
        return j;
      }
      setErr(failMsg ?? t('screens.toolReadFail'));
    } catch (e: any) {
      setErr(e?.message ?? t('screens.toolWentWrong'));
    } finally {
      setBusy(false);
    }
    return null;
  };
  /** Plain-text answer (letters, summaries). */
  const runText = async (parts: Part[]) => {
    setRaw('');
    setErr('');
    setBusy(true);
    try {
      const out = await runAI(parts, setRaw);
      setRaw(out);
      return out;
    } catch (e: any) {
      setErr(e?.message ?? t('screens.toolWentWrong'));
      return '';
    } finally {
      setBusy(false);
    }
  };
  return { data, setData, raw, err, busy, run, runText };
}

/** "Answer in Spanish" etc., so AI replies follow the app language. */
export const langLine = (lang: string) =>
  `Write your answer in ${aiLanguageName(lang)}.`;
