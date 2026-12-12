import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/calm';
import { TileGrid } from '@/components/feature-tile';
import { FadeIn, PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';
import { Muted, Screen } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';
import { blocksText, sections } from '@/lib/content';
import { FEATURES, getFeature, type Feature } from '@/lib/features';
import { INTERVIEW_KEY } from '@/lib/memory';
import { NEEDS } from '@/lib/needs';

// The newest AI + sensor features get a NEW badge and their own row up top.
const NEW = ['menu', 'took', 'pharmacy', 'night', 'hearing', 'vision', 'mood', 'snap', 'walktest', 'journal'];
const isNew = (id: string) => NEW.includes(id);

// Each feature appears once, under the first need it helps with. The rest go under "Your body and settings".
const seen = new Set<string>();
type Section = { key: string; title: string; promise: string; sf: string; items: Feature[] };
const SECTIONS: Section[] = NEEDS.map((n) => {
  const ids = [n.start, ...n.also].filter((id) => !seen.has(id));
  ids.forEach((id) => seen.add(id));
  return { key: n.id, title: n.title, promise: n.promise, sf: n.sf, items: ids.map((id) => FEATURES.find((f) => f.id === id)!).filter(Boolean) };
});
SECTIONS.push({
  key: 'more',
  title: 'Your body, privacy and settings',
  promise: 'Steps, Apple Health, voice, Face ID and the AI helper.',
  sf: 'gearshape',
  items: FEATURES.filter((f) => !seen.has(f.id)),
});

// Learn articles, searchable alongside the tools.
const ARTICLES = sections
  .filter((s) => s.id !== 'about' && s.id !== 'sources')
  .map((s) => ({ s, text: (s.title + ' ' + s.sub + ' ' + blocksText(s.blocks)).replace(/\s+/g, ' ').toLowerCase() }));

type Tab = 'all' | 'tools' | 'learn';

/** Everything Super Health can do: a search, a Start here card, then a grid of tiles grouped by need. */
export default function Tools() {
  const c = useTheme();
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [interviewed, setInterviewed] = useState(true);
  const needle = q.trim().toLowerCase();

  useEffect(() => {
    AsyncStorage.getItem(INTERVIEW_KEY).then((v) => setInterviewed(v === '1'));
  }, []);

  const hits = useMemo(() => {
    if (needle.length < 2) return null;
    const tools = FEATURES.filter((f) => [f.title, f.tagline, f.what].join(' ').toLowerCase().includes(needle));
    const learn = ARTICLES.filter((a) => a.text.includes(needle)).map((a) => a.s);
    return { tools, learn };
  }, [needle]);

  const hero = getFeature(interviewed ? 'snap' : 'interview') ?? getFeature('snap');

  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={{ color: c.text, fontSize: 30, fontWeight: '600', ...sceneShadow }}>
          {FEATURES.length} free ways to help
        </Text>
        <Muted style={{ fontSize: 15 }}>No account needed. Your info stays on your phone.</Muted>
      </FadeIn>

      <Frost radius={999} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16 }}>
        <Icon sf="magnifyingglass" size={16} color={OnScene.soft} />
        <TextInput
          testID="features-search"
          value={q}
          onChangeText={setQ}
          placeholder="Search tools and articles"
          placeholderTextColor={OnScene.faint}
          returnKeyType="search"
          clearButtonMode="while-editing"
          style={{ flex: 1, color: OnScene.text, fontSize: 16, paddingVertical: 12 }}
        />
      </Frost>

      {hits ? (
        <View style={{ gap: 14 }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {(
              [
                ['all', `All ${hits.tools.length + hits.learn.length}`],
                ['tools', `Tools ${hits.tools.length}`],
                ['learn', `Learn ${hits.learn.length}`],
              ] as [Tab, string][]
            ).map(([k, label]) => (
              <Pressable
                key={k}
                testID={`search-tab-${k}`}
                onPress={() => setTab(k)}
                style={{ paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, backgroundColor: tab === k ? '#FFFFFF' : 'rgba(255,255,255,0.14)' }}>
                <Text style={{ color: tab === k ? '#1B2033' : OnScene.text, fontSize: 14, fontWeight: '600' }}>{label}</Text>
              </Pressable>
            ))}
          </View>
          {tab !== 'learn' && hits.tools.length ? <TileGrid items={hits.tools} isNew={isNew} /> : null}
          {tab !== 'tools'
            ? hits.learn.map((s) => (
                <PressableScale
                  key={s.id}
                  testID={`learn-${s.id}`}
                  accessibilityRole="button"
                  onPress={() => router.push(s.id === 'list' ? '/guide/full-list' : (`/guide/${s.id}` as never))}>
                  <Frost radius={18} style={{ padding: 14, gap: 3 }}>
                    <Text style={{ color: OnScene.faint, fontSize: 12, fontWeight: '600' }}>LEARN</Text>
                    <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: '600' }}>{s.title}</Text>
                    {s.sub ? (
                      <Text style={{ color: OnScene.soft, fontSize: 13.5 }} numberOfLines={2}>
                        {s.sub}
                      </Text>
                    ) : null}
                  </Frost>
                </PressableScale>
              ))
            : null}
          {!hits.tools.length && !hits.learn.length ? (
            <View style={{ alignItems: 'center', gap: 8, paddingVertical: 30 }}>
              <Icon sf="magnifyingglass" size={30} color={OnScene.faint} />
              <Muted>Nothing matches “{q.trim()}”. Try a simpler word, like “bill” or “pill”.</Muted>
            </View>
          ) : null}
        </View>
      ) : (
        <>
          {hero ? (
            <FadeIn index={1}>
              <PressableScale testID="start-here" accessibilityRole="button" accessibilityLabel={`Start here: ${hero.title}`} onPress={() => router.push(hero.route as never)}>
                <Frost radius={28} style={{ padding: 20, gap: 10 }}>
                  <Text style={{ color: OnScene.soft, fontSize: 13, fontWeight: '600' }}>START HERE</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                    <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' }}>
                      <Icon sf={hero.sf ?? 'sparkles'} size={26} color={OnScene.text} />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ color: OnScene.text, fontSize: 20, fontWeight: '700' }}>{hero.title}</Text>
                      <Text style={{ color: OnScene.soft, fontSize: 14 }}>{hero.tagline}</Text>
                    </View>
                  </View>
                  <View style={{ alignSelf: 'flex-start', backgroundColor: '#FFFFFF', borderRadius: 999, paddingHorizontal: 18, paddingVertical: 9 }}>
                    <Text style={{ color: '#1B2033', fontSize: 15, fontWeight: '600' }}>Try this</Text>
                  </View>
                </Frost>
              </PressableScale>
            </FadeIn>
          ) : null}

          <FadeIn index={2} style={{ gap: 10 }}>
            <SectionHead sf="sparkles" title="New: AI plus your phone’s sensors" promise="The camera, microphone and motion sensors, with an AI that runs on your phone." />
            <TileGrid items={NEW.map((id) => getFeature(id)).filter((f): f is Feature => !!f)} isNew={isNew} />
          </FadeIn>

          {SECTIONS.map((s, i) => (
            <FadeIn key={s.key} index={i + 3} style={{ gap: 10 }}>
              <SectionHead sf={s.sf} title={s.title} promise={s.promise} />
              <TileGrid items={s.items} isNew={isNew} />
            </FadeIn>
          ))}
        </>
      )}
      <Muted style={{ fontSize: 13, textAlign: 'center' }}>For education and convenience, not medical advice.</Muted>
    </Screen>
  );
}

function SectionHead({ sf, title, promise }: { sf: string; title: string; promise: string }) {
  return (
    <View style={{ gap: 2, marginTop: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon sf={sf} size={16} color={OnScene.text} />
        <Text accessibilityRole="header" style={{ color: OnScene.text, fontSize: 20, fontWeight: '600', ...sceneShadow }}>
          {title}
        </Text>
      </View>
      <Text style={{ color: OnScene.soft, fontSize: 14, ...sceneShadow }}>{promise}</Text>
    </View>
  );
}
