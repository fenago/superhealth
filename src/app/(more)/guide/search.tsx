import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { Muted, Pill, Screen } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { blocksText, sections } from '@/lib/content';
import Engine from '@/lib/engine';
import { t, useLang } from '@/lib/i18n';
import { translateOr, useT } from '@/i18n';

const INDEX = sections.map((s) => ({ s, text: (s.title + '\n' + s.sub + '\n' + blocksText(s.blocks)).replace(/\s+/g, ' ') }));
const SYS_TEXT = Engine.SYS.map((s) => [s.name, s.what, ...[...s.blood, ...s.scans, ...(s.care ?? [])].flat()].join(' ')).join(' ');

function snippet(text: string, q: string) {
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return '';
  const a = Math.max(0, i - 60);
  return (a > 0 ? '…' : '') + text.slice(a, i + q.length + 90).trim() + '…';
}

export default function Search() {
  const c = useTheme();
  const { lang } = useLang();
  const tr = useT();
  const params = useLocalSearchParams<{ q?: string }>();
  const [q, setQ] = useState(params.q ?? '');
  const needle = q.trim().toLowerCase();

  const { secHits, rowHits } = useMemo(() => {
    if (needle.length < 2) return { secHits: [], rowHits: [] };
    const secHits = INDEX.filter((x) => x.text.toLowerCase().includes(needle) || (x.s.id === 'systems' && SYS_TEXT.toLowerCase().includes(needle)))
      .map((x) => ({ s: x.s, snip: snippet(x.text, needle) || snippet(SYS_TEXT, needle) }));
    const rowHits = Engine.D.filter((r) => r.join(' ').toLowerCase().includes(needle)).slice(0, 40);
    return { secHits, rowHits };
  }, [needle]);

  return (
    <Screen noTopInset>
      <Stack.Screen options={{ title: t('search', lang) }} />
      <TextInput
        testID="search-input"
        autoFocus={!params.q}
        value={q}
        onChangeText={setQ}
        returnKeyType="search"
        placeholder={t('search', lang) + '…'}
        placeholderTextColor={c.textSecondary}
        clearButtonMode="while-editing"
        style={{ backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.pill, paddingHorizontal: 16, paddingVertical: 12, fontSize: 15, color: c.text }}
      />
      {needle.length >= 2 ? (
        <Muted>
          {tr('toolsc.searchCount', { topics: tr('toolsc.searchTopics', { count: secHits.length }), items: tr('toolsc.searchItems', { count: rowHits.length, plus: rowHits.length === 40 ? '+' : '' }) })}
        </Muted>
      ) : null}
      {secHits.map(({ s, snip }) => (
        <Pressable
          key={s.id}
          onPress={() => router.push(s.id === 'list' ? '/guide/full-list' : s.id === 'about' || s.id === 'sources' ? `/more/${s.id}` : `/guide/${s.id}`)}
          style={({ pressed }) => ({ backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.md, padding: 14, gap: 4, opacity: pressed ? 0.75 : 1 })}>
          <Text style={{ color: c.text, fontWeight: '700', fontSize: 16 }}>{s.title}</Text>
          {snip ? <Text style={{ color: c.textSecondary, fontSize: 14, lineHeight: 20 }}>{snip}</Text> : null}
        </Pressable>
      ))}
      {rowHits.length ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: c.textSecondary, fontWeight: '700', fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.5 }}>{tr('toolsc.searchFromList')}</Text>
          {rowHits.map((r) => (
            <Pressable
              key={r[0] + r[1]}
              onPress={() => router.push({ pathname: '/guide/full-list', params: { q: r[1] } })}
              style={({ pressed }) => ({ backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.md, padding: 12, gap: 4, opacity: pressed ? 0.75 : 1 })}>
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{r[1]}</Text>
                <Pill kind={'r-' + r[3]} label={translateOr(`toolsc.rating${r[3]}`, lang, r[3])} />
              </View>
              <Text style={{ color: c.textSecondary, fontSize: 13.5 }}>{r[2]}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {needle.length >= 2 && !secHits.length && !rowHits.length ? <Muted>{tr('toolsc.searchEmpty')}</Muted> : null}
    </Screen>
  );
}
