import { router, Stack } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/calm';
import { RetroBanner } from '@/components/easter-eggs';
import { TileGrid } from '@/components/feature-tile';
import { toolName, toolTagline } from '@/components/feature-ui';
import { PressableScale } from '@/components/glass';
import { Frost, OnScene } from '@/components/scene';
import { Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { FEATURES, getFeature, isBrowsable, type Feature } from '@/lib/features';
import { isKonami } from '@/lib/easter-eggs';
import { setRetro, useRetro } from '@/lib/egg-store';
import { fmtDate } from '@/lib/format';
import { searchHealth } from '@/lib/graph';
import { backend, onGraphToolsChange } from '@/lib/graph-tools/backend';
import type { ToolNode } from '@/lib/graph-tools/types';
import { openThing } from '@/lib/graph-ui/data';
import { rerankSearch } from '@/lib/health-graph/learn';
import { useLang } from '@/lib/i18n';
import { loadLabSeries } from '@/lib/lab-store';
import { usePeople } from '@/lib/people';
import { onDataChanged } from '@/lib/repo/base';
import {
  addRecentSearch,
  applyRerank,
  cleanRecents,
  expandQuery,
  groupHitsByBest,
  rankRecord,
  rankTools,
  recentKey,
  suggestionsFrom,
  withLabValues,
  type HitGroup,
  type LabLatest,
  type RecordHit,
  type SearchItem,
} from '@/lib/search-health';
import AsyncStorage from '@/lib/store';

/** Icon per group, so a long list reads at a glance. */
const GROUP_SF: Record<HitGroup, string> = {
  medicines: 'pills.fill',
  conditions: 'heart.text.square',
  allergies: 'exclamationmark.triangle',
  care: 'stethoscope',
  labs: 'drop.fill',
  vitals: 'waveform.path.ecg',
  visits: 'calendar',
  documents: 'doc.text',
  notes: 'text.bubble',
  other: 'folder',
};

const toItem = (n: ToolNode): SearchItem => ({ id: n.id, kind: n.kind, name: n.name, layer: n.layer, date: n.date, ended: n.ended, sensitive: n.sensitive, suggested: n.suggested });

/** A partial ISO day ('2026', '2026-05', '2026-05-02') in the person's language. */
function day(d: string | null | undefined, lang: string): string {
  if (!d) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(d)) return fmtDate(`${d.slice(0, 10)}T12:00:00`, lang);
  if (/^\d{4}-\d{2}$/.test(d)) return fmtDate(`${d}-15T12:00:00`, lang, { month: 'short', year: 'numeric' });
  return d.slice(0, 4);
}

/**
 * Search my health: the magnifying glass on every screen. One box over the person's own record (medicines,
 * health problems, allergies, care team, lab results with the latest value, readings, visits, documents with
 * the matching words, things they told the app) and the app's tools, as they type, all on the phone.
 * A record hit opens its page; a medicine offers Check price, Refill and Remind me. Private records show here
 * only; private searches are never kept in Recent searches. The app lock (lib/lock.tsx) covers this screen too.
 */
export default function SearchMyHealth() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [graph, setGraph] = useState<{ person: string; items: SearchItem[] } | null>(null);
  const [kb, setKb] = useState<{ q: string; items: SearchItem[] }>({ q: '', items: [] });
  const [order, setOrder] = useState<{ q: string; ids: string[] } | null>(null);
  const [recents, setRecents] = useState<string[]>([]);

  // The person's record, once per open (and again when it changes): the graph's things and records, plus each lab's latest value.
  const reload = useCallback(() => {
    Promise.all([backend.graph(active).catch(() => null), loadLabSeries(active).catch(() => [])]).then(([g, labs]) => {
      const latest: LabLatest[] = labs.map((s) => ({ key: s.key, name: s.name, text: s.latest.text, unit: s.latest.unit, date: s.latest.date, sensitive: s.sensitive, reportId: s.latest.reportId }));
      setGraph({ person: active, items: withLabValues((g?.nodes ?? []).filter((n) => !n.person || n.person === active).map(toItem), latest) });
    });
  }, [active]);
  useEffect(() => {
    reload();
    const a = onDataChanged(reload);
    const b = onGraphToolsChange(reload);
    return () => {
      a();
      b();
    };
  }, [reload]);
  useEffect(() => {
    AsyncStorage.getItem(recentKey(active))
      .then((v) => setRecents(cleanRecents(v ? JSON.parse(v) : [])))
      .catch(() => setRecents([]));
  }, [active]);

  // Wait a moment after typing stops.
  useEffect(() => {
    const id = setTimeout(() => setDebounced(q.trim()), q.trim().length < 2 ? 0 : 220);
    return () => clearTimeout(id);
  }, [q]);
  const retro = useRetro();
  // "konami" or "up up down down": the retro look for the rest of the day (a hidden surprise).
  useEffect(() => {
    if (isKonami(debounced)) setRetro(true);
  }, [debounced]);

  // Documents by their words and records the knowledge base ties to the words (graph.ts searchHealth: words, plus meaning on the phone).
  useEffect(() => {
    let live = true;
    if (debounced.length < 2) return;
    searchHealth(debounced, active)
      .then((r) => {
        if (!live) return;
        setKb({
          q: debounced,
          items: r.hits.map((h, i) => ({ id: `r:${h.ref}`, kind: h.kind, name: h.label, layer: h.ref.startsWith('documents:') ? 'source' : 'record', date: null, ended: null, sensitive: false, suggested: h.suggested, route: h.route, snippet: h.snippet, kbRank: i })),
        });
      })
      .catch(() => live && setKb({ q: debounced, items: [] }));
    return () => {
      live = false;
    };
  }, [debounced, active]);

  const items = useMemo(() => (graph?.person === active ? graph.items : []), [graph, active]);
  const busy = debounced.length >= 2 && kb.q !== debounced;
  const hits = useMemo(() => {
    if (debounced.length < 2) return [];
    // A knowledge-base hit for a record the graph also has takes the graph's flags (private, suggested).
    const byRef = new Map(items.map((i) => [i.id.replace(/^[rs]:/, ''), i]));
    const kbItems = (kb.q === debounced ? kb.items : []).map((h) => {
      const g = byRef.get(h.id.slice(2));
      return g ? { ...g, route: h.route, snippet: h.snippet, kbRank: h.kbRank } : h;
    });
    return rankRecord([...items, ...kbItems], debounced);
  }, [items, kb, debounced]);

  // The on-phone model's order, when the phone has one (null without a model: the order above stays).
  useEffect(() => {
    let live = true;
    if (!hits.length) return;
    rerankSearch(active, { vector: null, words: debounced }, hits.slice(0, 20).map((h) => h.id))
      .then((ids) => live && ids && setOrder({ q: debounced, ids }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [hits, active, debounced]);
  const ranked = useMemo(() => applyRerank(hits, order?.q === debounced ? order.ids : null), [hits, order, debounced]);
  const groups = useMemo(() => groupHitsByBest(ranked), [ranked]);
  const fixed = useMemo(() => Object.values(expandQuery(debounced).fixed), [debounced]);

  const tools = useMemo(() => {
    if (debounced.length < 2) return [] as Feature[];
    const docs = FEATURES.filter((f) => isBrowsable(f) && !f.mergedInto).map((f) => ({ id: f.id, name: `${toolName(f, lang)} ${lang === 'en' ? '' : f.title}`.trim(), text: [f.tagline, f.what, toolTagline(f, lang)].join(' ') }));
    return rankTools(docs, debounced, 6)
      .map((id) => getFeature(id))
      .filter((f): f is Feature => !!f);
  }, [debounced, lang]);

  const remember = useCallback(
    (sensitive: boolean) => {
      const text = q.trim();
      if (text.length < 2) return;
      setRecents((prev) => {
        const next = addRecentSearch(prev, text, { sensitive: sensitive || hits.slice(0, 3).some((h) => h.sensitive) });
        AsyncStorage.setItem(recentKey(active), JSON.stringify(next)).catch(() => {});
        return next;
      });
    },
    [q, hits, active],
  );
  const clearRecents = () => {
    setRecents([]);
    AsyncStorage.setItem(recentKey(active), '[]').catch(() => {});
  };

  const open = (h: RecordHit) => {
    remember(h.sensitive);
    if (h.route && (h.snippet || !h.id.startsWith('t:'))) router.push(h.route as never);
    else if (h.id.startsWith('lab:')) router.push((h.route ?? '/tools/lab-results') as never);
    else openThing(h.id);
  };
  const act = (h: RecordHit, route: string) => {
    remember(h.sensitive);
    router.push(route as never);
  };
  const run = (text: string) => {
    setQ(text);
    setDebounced(text.trim());
    input.current?.focus();
  };

  const searching = debounced.length >= 2;
  const total = hits.length + tools.length;
  const suggestions = useMemo(() => suggestionsFrom(items), [items]);

  return (
    <>
      <Stack.Screen options={{ title: t('search.title') }} />
      <Screen noTopInset>
        <Frost key="field" radius={999} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16 }}>
          <Icon sf="magnifyingglass" size={16} color={OnScene.soft} />
          <TextInput
            ref={input}
            testID="search-my-health"
            accessibilityLabel={t('search.title')}
            accessibilityHint={t('search.hint')}
            value={q}
            onChangeText={setQ}
            placeholder={t('search.placeholder')}
            placeholderTextColor={OnScene.faint}
            returnKeyType="search"
            onSubmitEditing={() => remember(false)}
            autoFocus
            autoCorrect={false}
            autoCapitalize="none"
            clearButtonMode="while-editing"
            style={{ flex: 1, color: OnScene.text, fontSize: 17, paddingVertical: 12 }}
          />
          {busy ? <ActivityIndicator size="small" color={OnScene.soft} accessibilityLabel={t('search.searching')} /> : null}
        </Frost>
        {retro ? <RetroBanner key="retro" /> : null}

        <View key="body" style={{ gap: 18 }}>
          {!searching ? (
            <>
              <Text style={{ color: OnScene.soft, fontSize: 15, lineHeight: 21 }}>{t('search.hint')}. {t('search.intro')}</Text>
              {recents.length ? (
                <View style={{ gap: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Text accessibilityRole="header" style={{ flex: 1, color: OnScene.soft, fontSize: 13, fontWeight: '700' }}>
                      {t('search.recent').toUpperCase()}
                    </Text>
                    <Pressable testID="search-clear-recent" accessibilityRole="button" accessibilityLabel={t('search.clearRecentA11y')} hitSlop={10} onPress={clearRecents} style={{ minHeight: 36, justifyContent: 'center' }}>
                      <Text style={{ color: c.link, fontSize: 15, fontWeight: '600' }}>{t('search.clearRecent')}</Text>
                    </Pressable>
                  </View>
                  {recents.map((r) => (
                    <PressableScale key={r} testID={`search-recent-${r}`} accessibilityRole="button" accessibilityLabel={r} accessibilityHint={t('search.recentHint')} onPress={() => run(r)}>
                      <Frost radius={16} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 }}>
                        <Icon sf="clock.arrow.circlepath" size={16} color={OnScene.soft} />
                        <Text style={{ flex: 1, color: OnScene.text, fontSize: 16 }}>{r}</Text>
                      </Frost>
                    </PressableScale>
                  ))}
                </View>
              ) : null}
              {suggestions.length ? (
                <View style={{ gap: 8 }}>
                  <Text accessibilityRole="header" style={{ color: OnScene.soft, fontSize: 13, fontWeight: '700' }}>
                    {t('search.try').toUpperCase()}
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {suggestions.map((s) => (
                      <PressableScale key={s} testID={`search-suggest-${s}`} accessibilityRole="button" accessibilityLabel={s} onPress={() => run(s)}>
                        <Frost radius={999} style={{ paddingHorizontal: 14, paddingVertical: 10, minHeight: 40, justifyContent: 'center' }}>
                          <Text style={{ color: OnScene.text, fontSize: 15, fontWeight: '600' }}>{s}</Text>
                        </Frost>
                      </PressableScale>
                    ))}
                  </View>
                </View>
              ) : null}
            </>
          ) : (
            <>
              <Text accessibilityLiveRegion="polite" style={{ color: OnScene.faint, fontSize: 13.5 }}>
                {[t('search.found', { count: total }), ...fixed.map((w) => t('search.fixed', { word: w }))].join(' · ')}
              </Text>
              {groups.map((g) => (
                <View key={g.group} style={{ gap: 8 }} testID={`search-group-${g.group}`}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Icon sf={GROUP_SF[g.group]} size={15} color={OnScene.soft} />
                    <Text accessibilityRole="header" style={{ color: OnScene.soft, fontSize: 13, fontWeight: '700' }}>
                      {t(`search.g_${g.group}` as MessageKey).toUpperCase()}
                    </Text>
                  </View>
                  {g.hits.slice(0, 8).map((h) => (
                    <HitCard key={h.id} h={h} lang={lang} onOpen={() => open(h)} onAct={(route) => act(h, route)} />
                  ))}
                </View>
              ))}
              {tools.length ? (
                <View style={{ gap: 8 }} testID="search-group-tools">
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Icon sf="square.grid.2x2" size={15} color={OnScene.soft} />
                    <Text accessibilityRole="header" style={{ color: OnScene.soft, fontSize: 13, fontWeight: '700' }}>
                      {t('search.tools').toUpperCase()}
                    </Text>
                  </View>
                  <TileGrid items={tools} />
                </View>
              ) : null}
              {!busy && !hits.length ? (
                <View style={{ alignItems: 'center', gap: 6, paddingVertical: 18 }}>
                  <Text style={{ color: OnScene.text, fontSize: 16, textAlign: 'center' }}>{t('search.none', { q: debounced })}</Text>
                  <Text style={{ color: OnScene.soft, fontSize: 14, textAlign: 'center' }}>{t('search.noneSub')}</Text>
                </View>
              ) : null}
              <Pressable
                testID="search-ask"
                accessibilityRole="button"
                onPress={() => {
                  remember(false);
                  router.push({ pathname: '/tools/chat', params: { q: debounced } } as never);
                }}
                style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}>
                <Text style={{ color: c.link, fontSize: 16, fontWeight: '700' }}>{t('search.ask', { q: debounced })}</Text>
              </Pressable>
            </>
          )}
        </View>
      </Screen>
    </>
  );
}

function HitCard({ h, lang, onOpen, onAct }: { h: RecordHit; lang: string; onOpen: () => void; onAct: (route: string) => void }) {
  const c = useTheme();
  const t = useT();
  const when = h.valueDate ?? h.date;
  const line = [
    h.value ? (when ? t('search.latestOn', { value: h.value, date: day(when, lang) }) : t('search.latest', { value: h.value })) : day(h.date, lang),
    h.ended ? t('search.stopped') : '',
    h.suggested ? t('search.suggested') : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Frost radius={18} style={{ padding: 14, gap: 8 }}>
      <PressableScale testID={`search-hit-${h.id}`} accessibilityRole="button" accessibilityLabel={[h.name, line, h.sensitive ? t('search.private') : ''].filter(Boolean).join(', ')} accessibilityHint={t('search.openHint')} onPress={onOpen}>
        <View style={{ gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ flex: 1, color: OnScene.text, fontSize: 17, fontWeight: '600' }}>{h.name}</Text>
            {h.sensitive ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Icon sf="lock.fill" size={12} color={OnScene.soft} />
                <Text style={{ color: OnScene.soft, fontSize: 13, fontWeight: '600' }}>{t('search.private')}</Text>
              </View>
            ) : null}
          </View>
          {line ? <Text style={{ color: OnScene.soft, fontSize: 14.5 }}>{line}</Text> : null}
          {h.snippet ? (
            <Text style={{ color: OnScene.soft, fontSize: 14 }} numberOfLines={3}>
              “{h.snippet}”
            </Text>
          ) : null}
        </View>
      </PressableScale>
      {h.actions.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {h.actions.map((a) => (
            <Pressable
              key={a.id}
              testID={`search-act-${a.id}-${h.id}`}
              accessibilityRole="button"
              accessibilityHint={t('search.actionHint', { name: h.name })}
              onPress={() => onAct(a.route)}
              style={{ minHeight: 40, paddingHorizontal: 14, borderRadius: 999, justifyContent: 'center', backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
              <Text style={{ color: c.link, fontSize: 15, fontWeight: '700' }}>{t(`search.a_${a.id}` as MessageKey)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </Frost>
  );
}
