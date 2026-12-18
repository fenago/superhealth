import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { PressableScale } from '@/components/glass';
import { GroupedResults } from '@/components/graph-ui/grouped-results';
import { Frost, OnScene } from '@/components/scene';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { embedSupported, searchHealth, type HealthHit } from '@/lib/graph';

/** One emoji per kind of record, so a list of results reads at a glance. */
const KIND_ICON: Record<string, string> = {
  person: '🙂',
  condition: '🩺',
  symptom: '🤒',
  allergy: '⚠️',
  medicine: '💊',
  supplement: '💊',
  prescription: '💊',
  price: '💲',
  doctor: '🩺',
  pharmacy: '🏪',
  lab: '🧪',
  clinic: '🏥',
  visit: '📅',
  visit_summary: '📅',
  lab_report: '🩸',
  lab_result: '🩸',
  vital: '📈',
  series: '📈',
  vaccine: '💉',
  procedure: '🩹',
  coverage: '🪪',
  bill: '🧾',
  order: '🧾',
  document: '📄',
  fact: '💬',
  chat_summary: '💬',
};
const iconFor = (kind: string) => KIND_ICON[kind] ?? '•';

/**
 * "Your health" in Search: the person's own records for what they typed, with no answering AI
 * (graph.ts searchHealth: words, plus EmbeddingGemma on the phone for meaning). Waits a moment
 * after typing stops. Each card opens the record; "Ask about this" starts a chat about it.
 */
export function useHealthSearch(q: string) {
  const [hits, setHits] = useState<HealthHit[]>([]);
  const [meaning, setMeaning] = useState(true);
  const [busy, setBusy] = useState(false);
  const needle = q.trim();
  useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () => {
        if (needle.length < 2) {
          setHits([]);
          setBusy(false);
          return;
        }
        setBusy(true);
        searchHealth(needle)
          .then((r) => {
            if (!live) return;
            setHits(r.hits);
            setMeaning(r.meaning);
          })
          .catch(() => live && setHits([]))
          .finally(() => live && setBusy(false));
      },
      needle.length < 2 ? 0 : 300,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [needle]);
  return { hits, meaning, busy, query: needle };
}

export function HealthResults({ hits, meaning, busy, query = '' }: { hits: HealthHit[]; meaning: boolean; busy: boolean; query?: string }) {
  const c = useTheme();
  const t = useT();
  return (
    <View testID="health-results" style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: OnScene.soft, fontSize: 13, fontWeight: '700' }}>
          {t('tools.healthHead').toUpperCase()}
        </Text>
        {busy ? <ActivityIndicator size="small" color={OnScene.soft} accessibilityLabel={t('tools.healthSearching')} /> : null}
      </View>
      <GroupedResults
        hits={hits}
        query={query}
        tone="scene"
        renderHit={(h) => (
        <Frost radius={18} style={{ padding: 14, gap: 6 }}>
          <PressableScale
            testID={`health-hit-${h.ref}`}
            accessibilityRole={h.route ? 'button' : undefined}
            accessibilityHint={h.route ? t('tools.healthOpenHint') : undefined}
            disabled={!h.route}
            onPress={() => h.route && router.push(h.route as never)}>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Text style={{ fontSize: 20 }} accessibilityElementsHidden importantForAccessibility="no">
                {iconFor(h.kind)}
              </Text>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: '600' }}>{h.label}</Text>
                {h.snippet ? (
                  <Text style={{ color: OnScene.soft, fontSize: 13.5 }} numberOfLines={2}>
                    “{h.snippet}”
                  </Text>
                ) : null}
                {h.source || h.suggested ? (
                  <Text style={{ color: OnScene.faint, fontSize: 13 }}>
                    {[h.source, h.suggested ? t('tools.healthSuggested') : ''].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
              </View>
            </View>
          </PressableScale>
          <Pressable
            testID={`health-ask-${h.ref}`}
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => router.push({ pathname: '/tools/chat', params: { q: t('care.mapAskQ', { name: h.label }) } } as never)}
            style={{ alignSelf: 'flex-start', minHeight: 36, justifyContent: 'center' }}>
            <Text style={{ color: c.link, fontSize: 14, fontWeight: '700' }}>{t('tools.healthAsk')}</Text>
          </Pressable>
        </Frost>
        )}
      />
      {!busy && !hits.length ? <Text style={{ color: OnScene.soft, fontSize: 14 }}>{t('tools.healthNone')}</Text> : null}
      {!meaning && embedSupported() ? (
        <Pressable testID="health-meaning" accessibilityRole="button" onPress={() => router.push('/tools/graph' as never)} style={{ minHeight: 36, justifyContent: 'center' }}>
          <Text style={{ color: c.link, fontSize: 13.5 }}>{t('tools.healthWordsOnly')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
