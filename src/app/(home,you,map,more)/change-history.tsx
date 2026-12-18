import { Stack } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';

import { UndoToast, useGtWords, useUndoToast } from '@/components/graph-tools/words';
import { GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { localeOf } from '@/lib/format';
import { backend } from '@/lib/graph-tools/backend';
import { whyLines } from '@/lib/graph-tools/core';
import type { HistoryEntry, WhyLine } from '@/lib/graph-tools/types';
import { useLang } from '@/lib/i18n';
import { usePeople } from '@/lib/people';

/**
 * Change history (graph tools §4): the runs that changed the health graph (files added, AI reads, your own
 * decisions, fixes by Check my graph), newest first, with "Undo this" where it is allowed. Tap one for
 * "Why is this here?": the path of what made it, in plain lines.
 */
export default function ChangeHistoryScreen() {
  const c = useTheme();
  const { lang } = useLang();
  const { active } = usePeople();
  const { gt, words } = useGtWords();
  const [items, setItems] = useState<{ person: string; xs: HistoryEntry[] } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [why, setWhy] = useState<{ id: string; lines: WhyLine[] } | null>(null);
  const { toast, show } = useUndoToast();

  const load = useCallback(() => {
    backend
      .history(active)
      .then((xs) => setItems({ person: active, xs }))
      .catch(() => setItems({ person: active, xs: [] }));
  }, [active]);
  useEffect(load, [load]);
  const list = items?.person === active ? items.xs : null;

  const when = (at: number) => new Date(at).toLocaleString(localeOf(lang), { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const day = (at: number) => new Date(at).toLocaleDateString(localeOf(lang), { month: 'short', day: 'numeric', year: 'numeric' });

  const toggle = async (h: HistoryEntry) => {
    if (open === h.id) {
      setOpen(null);
      return;
    }
    setOpen(h.id);
    setWhy(null);
    if (!h.target) {
      setWhy({ id: h.id, lines: [] });
      return;
    }
    try {
      const r = await backend.why(active, h.target);
      setWhy({ id: h.id, lines: whyLines(r.why, (id) => r.docs[id] ?? null) });
    } catch {
      setWhy({ id: h.id, lines: [] });
    }
  };
  const undo = (h: HistoryEntry) =>
    Alert.alert(gt('undoAsk'), gt('undoAskBody'), [
      { text: gt('cancel'), style: 'cancel' },
      {
        text: gt('undoThis'),
        style: 'destructive',
        onPress: async () => {
          try {
            let kept = 0;
            if (h.undo === 'decision') await backend.undo(h.id);
            else if (h.undo === 'run') kept = (await backend.undoRun(active, h.id)).kept;
            // Rows the person changed since the run stay as they are; say how many.
            show({ text: kept ? gt('keptChanged', { count: kept }) : gt('undone') });
          } catch (e) {
            show({ text: gt('undoFailed', { reason: e instanceof Error ? e.message : String(e) }) });
          }
          load();
        },
      },
    ]);
  const title = (h: HistoryEntry) => (h.kind === 'decision' && h.decisionKind ? gt(`d_${h.decisionKind}`) : gt(`k_${h.kind}`));
  const counts = (h: HistoryEntry) => [h.counts.added ? gt('added', { count: h.counts.added }) : '', h.counts.removed ? gt('removed', { count: h.counts.removed }) : ''].filter(Boolean).join(' · ');

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: gt('rowHistory') }} />
      <Screen noTopInset>
        <Muted style={{ fontSize: 15.5 }}>{gt('histIntro')}</Muted>
        {!list ? (
          <ActivityIndicator />
        ) : !list.length ? (
          <GlassCard>
            <Text style={[Type.headline, { color: c.text }]}>{gt('histEmpty')}</Text>
          </GlassCard>
        ) : (
          list.map((h) => {
            const isOpen = open === h.id;
            const sub = [h.title, counts(h), when(h.at)].filter(Boolean).join(' · ');
            return (
              <GlassCard key={h.id} gap={8} testID={`hist-${h.id}`}>
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: isOpen }} accessibilityLabel={`${title(h)}. ${sub}${h.undone ? `. ${gt('undoneMark')}` : ''}`} accessibilityHint={gt('whyTitle')} onPress={() => void toggle(h)} style={{ minHeight: 48, gap: 2 }}>
                  <Text style={[Type.headline, { color: c.text, textDecorationLine: h.undone ? 'line-through' : 'none' }]}>{title(h)}</Text>
                  <Muted style={{ fontSize: 14.5 }}>{sub}</Muted>
                  {h.undone ? <Text style={{ color: c.textSecondary, fontSize: 14, fontWeight: '700' }}>{gt('undoneMark')}</Text> : null}
                </Pressable>
                {isOpen ? (
                  <View style={{ gap: 6 }} accessibilityLiveRegion="polite">
                    <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>{gt('whyTitle')}</Text>
                    {!why || why.id !== h.id ? (
                      <ActivityIndicator />
                    ) : why.lines.length ? (
                      why.lines.map((l, k) => (
                        <View key={k} style={{ gap: 2, paddingStart: 10, borderStartWidth: 2, borderColor: c.line }}>
                          <Text style={{ color: c.text, fontSize: 15.5 }}>{[words(l.words), l.at ? day(l.at) : ''].filter(Boolean).join(' ')}</Text>
                          {l.quote ? <Text style={{ color: c.text, fontSize: 15, fontStyle: 'italic' }}>{`“${l.quote}”`}</Text> : null}
                        </View>
                      ))
                    ) : (
                      <Muted>{gt('whyNothing')}</Muted>
                    )}
                  </View>
                ) : null}
                {h.undo && !h.undone ? (
                  <Pressable testID={`hist-undo-${h.id}`} accessibilityRole="button" accessibilityLabel={`${gt('undoThis')}: ${title(h)}`} hitSlop={6} onPress={() => undo(h)} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}>
                    <Text style={{ color: c.danger, fontSize: 16, fontWeight: '700' }}>{gt('undoThis')}</Text>
                  </Pressable>
                ) : null}
              </GlassCard>
            );
          })
        )}
      </Screen>
      <UndoToast toast={toast} onClose={() => show(null)} />
    </View>
  );
}
