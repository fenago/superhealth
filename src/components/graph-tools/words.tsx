/**
 * Graph tools: turning the backend's `Words` into the person's language, the level colors (always with a
 * word, never color alone), and the undo toast used after every decision.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, Text, View } from 'react-native';

import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import type { CheckLevel, Words } from '@/lib/graph-tools/types';

const KIND_VARS = new Set(['kind', 'akind', 'bkind']);
const KNOWN_KINDS = new Set(['medicine', 'supplement', 'doctor', 'pharmacy', 'clinic', 'lab', 'condition', 'symptom', 'allergy', 'lab_result', 'lab_report', 'visit', 'vaccine', 'document', 'lab_test', 'lab_panel', 'family_history', 'procedure', 'insurance', 'vital', 'device', 'relative']);

/** `gt('key', vars)` for graphtools.* keys, and `words(w)` for backend Words (kind values translated). */
export function useGtWords() {
  const t = useT();
  const gt = useCallback((key: string, vars?: Record<string, string | number>) => t(`graphtools.${key}` as MessageKey, vars), [t]);
  const kind = useCallback((k: string) => gt(KNOWN_KINDS.has(k) ? `kind_${k}` : 'kind_other'), [gt]);
  const words = useCallback(
    (w: Words) => {
      const vars = w.vars ? Object.fromEntries(Object.entries(w.vars).map(([k, v]) => [k, KIND_VARS.has(k) ? kind(String(v)) : v])) : undefined;
      return gt(w.key, vars);
    },
    [gt, kind],
  );
  return { gt, words, kind };
}

/** green / green / amber / red, from the theme (contrast checked there). */
export function useLevelColor() {
  const c = useTheme();
  return (l: CheckLevel) => (l === 'ok' || l === 'fixed' ? (c.strong as string) : l === 'needs_you' ? (c.modest as string) : (c.danger as string));
}
export const LEVEL_KEY: Record<CheckLevel, string> = { ok: 'levelOk', fixed: 'levelFixed', needs_you: 'levelNeeds', problem: 'levelProblem' };

/** A level as a colored dot plus its word (screen readers hear the word). */
export function LevelTag({ level }: { level: CheckLevel }) {
  const color = useLevelColor()(level);
  const { gt } = useGtWords();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: color }} />
      <Text style={{ color, fontWeight: '700', fontSize: 14 }}>{gt(LEVEL_KEY[level])}</Text>
    </View>
  );
}

export type ToastState = { text: string; undo?: () => void } | null;

/**
 * "Done. Undo" after each decision. Stays 6 seconds (long enough to reach with VoiceOver), is announced,
 * and the Undo button is a real button.
 */
export function useUndoToast() {
  const [toast, setToast] = useState<ToastState>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((s: ToastState) => {
    if (timer.current) clearTimeout(timer.current);
    setToast(s);
    if (s) {
      AccessibilityInfo.announceForAccessibility(s.text);
      timer.current = setTimeout(() => setToast(null), 6000);
    }
  }, []);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  return { toast, show };
}

export function UndoToast({ toast, onClose }: { toast: ToastState; onClose: () => void }) {
  const c = useTheme();
  const { gt } = useGtWords();
  if (!toast) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{ position: 'absolute', start: 16, end: 16, bottom: 28, borderRadius: Radius.lg, backgroundColor: c.text, paddingVertical: 12, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text style={{ color: c.background, fontSize: 16, fontWeight: '600', flex: 1 }}>{toast.text}</Text>
      {toast.undo ? (
        <Pressable
          testID="graph-toast-undo"
          accessibilityRole="button"
          accessibilityLabel={gt('undo')}
          hitSlop={8}
          onPress={() => {
            toast.undo?.();
            onClose();
          }}
          style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}>
          <Text style={{ color: c.background, fontSize: 16, fontWeight: '800', textDecorationLine: 'underline' }}>{gt('undo')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** A big, full-width answer button (Yes / No / Not mine), at least 52 points tall. */
export function BigChoice({ title, onPress, tone, label, testID }: { title: string; onPress: () => void; tone: 'yes' | 'no' | 'plain'; label?: string; testID?: string }) {
  const c = useTheme();
  const bg = tone === 'yes' ? c.primary : 'transparent';
  const fg = tone === 'yes' ? c.onPrimary : c.text;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      onPress={onPress}
      style={({ pressed }) => ({ flexGrow: 1, flexBasis: 90, minHeight: 52, borderRadius: Radius.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, backgroundColor: bg, borderWidth: tone === 'yes' ? 0 : 1.5, borderColor: c.line, opacity: pressed ? 0.75 : 1 })}>
      <Text style={{ color: fg, fontSize: 17, fontWeight: '700' }}>{title}</Text>
    </Pressable>
  );
}
