import { Stack } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { BigChoice, UndoToast, useGtWords, useUndoToast } from '@/components/graph-tools/words';
import { GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { backend } from '@/lib/graph-tools/backend';
import type { ReviewItem } from '@/lib/graph-tools/types';
import type { DecisionBody } from '@/lib/pocket-graph/core/decisions';
import { openThing } from '@/lib/graph-ui/data';
import { usePeople } from '@/lib/people';

/**
 * Check these (graph tools §3): one list of what the app isn't sure about. AI suggestions, possible
 * duplicates ("Are these the same doctor?"), connections read from visit notes, and connections set aside
 * because they broke a rule. Each with where it came from and why we think so, big Yes / No / Not mine
 * buttons, and "Done. Undo" after every answer.
 */
export default function CheckTheseScreen() {
  const c = useTheme();
  const { active } = usePeople();
  const { gt, words } = useGtWords();
  const [items, setItems] = useState<{ person: string; xs: ReviewItem[] } | null>(null);
  const { toast, show } = useUndoToast();

  const load = useCallback(() => {
    backend
      .reviewItems(active)
      .then((xs) => setItems({ person: active, xs }))
      .catch(() => setItems({ person: active, xs: [] }));
  }, [active]);
  useEffect(load, [load]);
  const list = items?.person === active ? items.xs : null;

  const answer = async (it: ReviewItem, d: DecisionBody | null) => {
    if (!d) return;
    // The item leaves the list at once; the decision is saved behind it.
    setItems((s) => (s ? { ...s, xs: s.xs.filter((x) => x.id !== it.id) } : s));
    const { id } = await backend.decide(active, d);
    show({
      text: gt('done'),
      undo: () =>
        void backend.undo(id).then(() => {
          show({ text: gt('undone') });
          load();
        }),
    });
  };

  // Accept all: say yes to every item that has a yes, with one Undo for the whole batch.
  const [busy, setBusy] = useState(false);
  const acceptAll = async () => {
    const xs = (list ?? []).filter((x) => x.yes);
    if (!xs.length || busy) return;
    setBusy(true);
    setItems((s) => (s ? { ...s, xs: s.xs.filter((x) => !x.yes) } : s));
    const ids: string[] = [];
    for (const it of xs) {
      try {
        ids.push((await backend.decide(active, it.yes!)).id);
      } catch {
        /* one failure leaves the others saved; the item comes back on reload */
      }
    }
    setBusy(false);
    show({
      text: gt('acceptedAll', { count: ids.length }),
      undo: () =>
        void Promise.all(ids.map((id) => backend.undo(id))).then(() => {
          show({ text: gt('undone') });
          load();
        }),
    });
    if (ids.length < xs.length) load();
  };
  const yesCount = (list ?? []).filter((x) => x.yes).length;
  const acceptAllButton = (where: string) =>
    yesCount > 1 ? (
      <BigChoice
        testID={`check-accept-all-${where}`}
        tone="yes"
        title={busy ? gt('acceptingAll') : gt('acceptAll', { count: yesCount })}
        label={gt('acceptAllHint', { count: yesCount })}
        onPress={() => void acceptAll()}
      />
    ) : null;

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: gt('rowCheck') }} />
      <Screen noTopInset>
        <Muted style={{ fontSize: 15.5 }}>{gt('checkIntro')}</Muted>
        {!list ? (
          <ActivityIndicator />
        ) : !list.length ? (
          <GlassCard>
            <Text testID="check-empty" style={[Type.headline, { color: c.text }]}>
              {gt('checkEmpty')}
            </Text>
          </GlassCard>
        ) : (
          <>
            <Text accessibilityLiveRegion="polite" style={[Type.footnote, { color: c.textSecondary }]}>
              {gt('left', { count: list.length })}
            </Text>
            {acceptAllButton('top')}
            {list.map((it) => {
              const q = words(it.question);
              const v = it.question.vars ?? {};
              const names = it.type === 'duplicate' ? [v.a, v.b] : it.type === 'ai_suggestion' && v.name ? [v.name] : v.a ? [`${v.a} → ${v.rel} → ${v.b}`] : [];
              return (
                <GlassCard key={it.id} gap={10} testID={`check-${it.id}`}>
                  <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
                    {q}
                  </Text>
                  {names.map((n, i) => (
                    <Text key={i} style={{ color: c.text, fontSize: 17, fontWeight: '600' }}>
                      {String(n)}
                    </Text>
                  ))}
                  <Muted style={{ fontSize: 14.5 }}>{words(it.source)}</Muted>
                  <View style={{ gap: 4 }}>
                    <Text style={{ color: c.text, fontSize: 14.5, fontWeight: '700' }}>{gt('whyLabel')}</Text>
                    <Text style={{ color: c.text, fontSize: 15.5 }}>{words(it.why)}</Text>
                    {it.quote ? <Text style={{ color: c.text, fontSize: 15.5, fontStyle: 'italic' }}>{`“${it.quote}”`}</Text> : null}
                  </View>
                  {it.nodes[0] ? (
                    <Pressable accessibilityRole="link" hitSlop={6} onPress={() => openThing(it.nodes[0])} style={{ minHeight: 40, justifyContent: 'center' }}>
                      <Text style={{ color: c.link, fontSize: 15, fontWeight: '700' }}>{gt('focusOpen')}</Text>
                    </Pressable>
                  ) : null}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                    {it.yes ? <BigChoice testID={`check-yes-${it.id}`} tone="yes" title={gt('yes')} label={`${gt('yes')}. ${q}`} onPress={() => void answer(it, it.yes)} /> : null}
                    {it.no ? <BigChoice testID={`check-no-${it.id}`} tone="no" title={gt('no')} label={`${gt('no')}. ${q}`} onPress={() => void answer(it, it.no)} /> : null}
                    {it.notMine ? <BigChoice testID={`check-notmine-${it.id}`} tone="plain" title={gt('notMine')} label={`${gt('notMine')}. ${q}`} onPress={() => void answer(it, it.notMine)} /> : null}
                  </View>
                </GlassCard>
              );
            })}
            {acceptAllButton('bottom')}
          </>
        )}
      </Screen>
      <UndoToast toast={toast} onClose={() => show(null)} />
    </View>
  );
}
