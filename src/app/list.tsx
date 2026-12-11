import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Chip, Hero, Muted, Pill } from '@/components/ui';
import { BottomTabInset, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import Engine, { CATEGORIES, type Row } from '@/lib/engine';
import { t, useLang } from '@/lib/i18n';

const LEGEND: [string, string][] = [
  ['Strong', 'large trials or guidelines back it'],
  ['Good', 'solid trials, smaller effect'],
  ['Modest', 'small or mixed benefit'],
  ['Weak', 'early or animal data'],
  ['Skip', "doesn't work or not worth the risk"],
];

type Item = { kind: 'row'; r: Row } | { kind: 'warn'; cat: string };

function RowCard({ r }: { r: Row }) {
  const c = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={() => setOpen((o) => !o)}
      style={({ pressed }) => ({
        backgroundColor: c.surface,
        borderColor: c.line,
        borderWidth: 1,
        borderRadius: Radius.md,
        padding: 12,
        gap: 4,
        opacity: pressed ? 0.85 : 1,
      })}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <Text style={{ color: c.text, fontWeight: '700', fontSize: 15.5, flexShrink: 1 }}>{r[1]}</Text>
        <Pill kind={'r-' + r[3]} label={r[3]} />
        {r[5] === 'Yes' ? <Pill kind="i-useful" label="Rx" /> : null}
      </View>
      <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 20 }}>{r[2]}</Text>
      {open ? (
        <View style={{ gap: 6, marginTop: 4 }}>
          <Text style={{ color: c.textSecondary, fontSize: 12, fontWeight: '700', textTransform: 'uppercase' }}>Evidence</Text>
          <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 21 }}>{r[4]}</Text>
          <Text style={{ color: c.textSecondary, fontSize: 12, fontWeight: '700', textTransform: 'uppercase' }}>Prescription?</Text>
          <Text style={{ color: c.text, fontSize: 14.5 }}>{r[5]}</Text>
          <Text style={{ color: c.textSecondary, fontSize: 12, fontWeight: '700', textTransform: 'uppercase' }}>How to get it</Text>
          <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 21 }}>{r[6]}</Text>
          <Text style={{ color: c.textSecondary, fontSize: 12.5 }}>{r[0]}</Text>
        </View>
      ) : (
        <Text style={{ color: c.textSecondary, fontSize: 13 }}>{r[0]} · tap for details</Text>
      )}
    </Pressable>
  );
}

export default function FullList() {
  const c = useTheme();
  const { lang } = useLang();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ q?: string }>();
  const [q, setQ] = useState(params.q ?? '');
  const [cat, setCat] = useState('');
  const [rating, setRating] = useState('');
  const [rx, setRx] = useState('');

  // A search result can open this tab with ?q=item; apply it once per new value.
  const [lastParam, setLastParam] = useState(params.q);
  if (params.q !== lastParam) {
    setLastParam(params.q);
    if (params.q) {
      setQ(params.q);
      setCat('');
      setRating('');
      setRx('');
    }
  }

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const out: Item[] = [];
    const warned: string[] = [];
    for (const r of Engine.D) {
      if (cat && r[0] !== cat) continue;
      if (rating && r[3] !== rating) continue;
      if (rx === 'No' && r[5] !== 'No') continue;
      if (rx === 'Yes' && r[5] !== 'Yes') continue;
      if (needle && !r.join(' ').toLowerCase().includes(needle)) continue;
      if (/unproven/.test(r[0]) && !warned.includes(r[0])) {
        warned.push(r[0]);
        out.push({ kind: 'warn', cat: r[0] });
      }
      out.push({ kind: 'row', r });
    }
    return out;
  }, [q, cat, rating, rx]);
  const n = items.filter((x) => x.kind === 'row').length;

  const header = (
    <View style={{ gap: Spacing.three, marginBottom: Spacing.three }}>
      <Hero title={t('fullList', lang)} subtitle={`${Engine.D.length} items, each with an evidence rating. Prices checked November 2026.`} />
      <TextInput
        testID="list-search"
        value={q}
        onChangeText={setQ}
        placeholder="Search: sore throat, LDL, sleep, peptide..."
        placeholderTextColor={c.textSecondary}
        clearButtonMode="while-editing"
        style={{ backgroundColor: c.surface, borderColor: c.line, borderWidth: 1, borderRadius: Radius.pill, paddingHorizontal: 16, paddingVertical: 12, fontSize: 15, color: c.text }}
      />
      <View style={{ gap: 8 }}>
        <Text style={{ color: c.textSecondary, fontSize: 12, fontWeight: '700', textTransform: 'uppercase' }}>Evidence</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label="Any" selected={!rating} onPress={() => setRating('')} />
          {['Strong', 'Good', 'Modest', 'Weak', 'Skip', 'Tip'].map((x) => (
            <Chip key={x} label={x} selected={rating === x} onPress={() => setRating(rating === x ? '' : x)} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label="Rx or not" selected={!rx} onPress={() => setRx('')} />
          <Chip label="No prescription" selected={rx === 'No'} onPress={() => setRx(rx === 'No' ? '' : 'No')} />
          <Chip label="Prescription" selected={rx === 'Yes'} onPress={() => setRx(rx === 'Yes' ? '' : 'Yes')} />
        </View>
        <Text style={{ color: c.textSecondary, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', marginTop: 4 }}>Category</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          <Chip label={`All (${Engine.D.length})`} selected={!cat} onPress={() => setCat('')} />
          {CATEGORIES.map((x) => (
            <Chip key={x} label={x} selected={cat === x} onPress={() => setCat(cat === x ? '' : x)} />
          ))}
        </ScrollView>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {LEGEND.map(([k, v]) => (
          <View key={k} style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}>
            <Pill kind={'r-' + k} label={k} />
            <Muted style={{ fontSize: 12.5 }}>{v}</Muted>
          </View>
        ))}
      </View>
      <Muted testID="list-count">
        Showing {n} of {Engine.D.length} items
      </Muted>
    </View>
  );

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: c.background }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      data={items}
      keyExtractor={(x, i) => (x.kind === 'row' ? x.r[0] + '|' + x.r[1] : 'w' + i)}
      ListHeaderComponent={header}
      ListEmptyComponent={<Muted>Nothing matches. Clear the search or pick another category.</Muted>}
      ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
      renderItem={({ item }) =>
        item.kind === 'warn' ? (
          <View style={{ borderLeftWidth: 4, borderLeftColor: c.danger, backgroundColor: c.dangerSoft, padding: 10, borderRadius: Radius.sm }}>
            <Text style={{ color: c.text, fontSize: 14.5, lineHeight: 21 }}>
              <Text style={{ fontWeight: '700' }}>Read first: {item.cat}.</Text> Most of these have not been shown to help healthy
              people live longer or better. Some are sold through gray-market websites with no quality control, and injected
              peptides add infection risk. Ask a clinician before spending money here.
            </Text>
          </View>
        ) : (
          <RowCard r={item.r} />
        )
      }
      contentContainerStyle={{
        paddingTop: insets.top + Spacing.two,
        paddingBottom: insets.bottom + BottomTabInset + Spacing.five,
        paddingHorizontal: Spacing.three,
        width: '100%',
        maxWidth: MaxContentWidth,
        alignSelf: 'center',
      }}
    />
  );
}
