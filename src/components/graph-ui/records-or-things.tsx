import { useState, type PropsWithChildren } from 'react';
import { Pressable, Text, View } from 'react-native';

import { GlassCard } from '@/components/glass';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { openThing, useThingsOf } from '@/lib/graph-ui/data';
import { iconOf, YOU_KIND_THINGS } from '@/lib/graph-ui/pure';

import { useGraphWords } from './words';

/** A compact two-choice switch ("Records | Things"). Each half is at least 44 points tall. */
function Segmented({ value, onChange }: { value: 'records' | 'things'; onChange: (v: 'records' | 'things') => void }) {
  const c = useTheme();
  const t = useT();
  const opt = (v: 'records' | 'things', label: string) => {
    const on = value === v;
    return (
      <Pressable
        key={v}
        testID={`seg-${v}`}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        onPress={() => onChange(v)}
        style={{ flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.pill, backgroundColor: on ? c.surface : 'transparent', borderWidth: on ? 1 : 0, borderColor: c.line }}>
        <Text style={[Type.subheadline, { color: on ? c.text : c.textSecondary, fontWeight: on ? '700' : '600' }]}>{label}</Text>
      </Pressable>
    );
  };
  return (
    <View accessibilityRole="tablist" accessibilityLabel={t('graphui.segA11y')} style={{ flexDirection: 'row', padding: 3, gap: 3, borderRadius: Radius.pill, backgroundColor: c.backgroundElement }}>
      {opt('records', t('graphui.segRecords'))}
      {opt('things', t('graphui.segThings'))}
    </View>
  );
}

/** Each thing of these kinds once, current first; tapping one opens its page. */
export function ThingsList({ kinds }: { kinds: readonly string[] }) {
  const c = useTheme();
  const t = useT();
  const w = useGraphWords();
  const { data, loading } = useThingsOf(kinds);
  return (
    <GlassCard padding={14} gap={0} testID="things-list">
      <Text style={[Type.footnote, { color: c.textSecondary, marginBottom: 6 }]}>{t('graphui.thingsIntro')}</Text>
      {loading ? <Text style={[Type.body, { color: c.textSecondary }]}>{t('graphui.loading')}</Text> : null}
      {!loading && !data?.length ? <Text style={[Type.body, { color: c.textSecondary }]}>{t('graphui.thingsEmpty')}</Text> : null}
      {(data ?? []).map((n, i) => {
        const sub = [w.kind(n.kind), n.state === 'past' ? t('graphui.nowStopped') : ''].filter(Boolean).join(' · ');
        return (
          <Pressable
            key={n.id}
            testID={`thing-row-${n.id}`}
            accessibilityRole="button"
            accessibilityLabel={`${t('graphui.openA11y', { name: n.name })}, ${sub}`}
            onPress={() => openThing(n.id)}
            style={({ pressed }) => ({ minHeight: 52, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.line, opacity: pressed ? 0.7 : 1 })}>
            <Text style={{ fontSize: 20 }} importantForAccessibility="no" accessibilityElementsHidden>
              {iconOf(n.kind)}
            </Text>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[Type.body, { color: c.text, fontWeight: '600' }]}>{n.name}</Text>
              <Text style={[Type.footnote, { color: c.textSecondary }]}>{sub}</Text>
            </View>
            <Text style={[Type.body, { color: c.textSecondary }]} importantForAccessibility="no" accessibilityElementsHidden>
              ›
            </Text>
          </Pressable>
        );
      })}
    </GlassCard>
  );
}

/**
 * "Records | Things" at the top of a part of My Care. Records (the default) shows `children`, the screen as it
 * was; Things shows each thing of that part once (one Metformin, however many rows and refills). Parts with
 * no things (documents, visits) show only `children`.
 */
export function RecordsOrThings({ kind, children }: PropsWithChildren<{ kind: string }>) {
  const [view, setView] = useState<'records' | 'things'>('records');
  const kinds = YOU_KIND_THINGS[kind];
  if (!kinds) return <>{children}</>;
  return (
    <View style={{ gap: 16 }}>
      <Segmented value={view} onChange={setView} />
      {view === 'records' ? children : <ThingsList kinds={kinds} />}
    </View>
  );
}
