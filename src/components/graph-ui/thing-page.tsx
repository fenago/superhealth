import { Stack } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';

import { GlassButton, GlassCard } from '@/components/glass';
import { Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { openRecord, openThing, requestFix, useThingGroups, useThingPage, type FixTarget } from '@/lib/graph-ui/data';
import { iconOf, isDocument, sourceOf, type ConnGroup, type TimelineEntry } from '@/lib/graph-ui/pure';
import type { GNode } from '@/lib/pocket-graph/core/model';

import { SourceLabel } from './source-label';
import { TrendLine } from './trend-line';
import { useGraphWords } from './words';

/** One row you can tap: a title, an optional second line and label, at least 44 points tall. */
function Row({ title, sub, right, onPress, label, testID, first }: { title: string; sub?: string; right?: ReactNode; onPress?: () => void; label: string; testID?: string; first?: boolean }) {
  const c = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={label}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        paddingVertical: 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        borderTopWidth: first ? 0 : 0.5,
        borderTopColor: c.line,
        opacity: pressed ? 0.7 : 1,
      })}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={[Type.body, { color: c.text, fontWeight: '600' }]}>{title}</Text>
        {sub ? <Text style={[Type.footnote, { color: c.textSecondary }]}>{sub}</Text> : null}
        {right}
      </View>
      {onPress ? (
        <Text style={[Type.body, { color: c.textSecondary }]} importantForAccessibility="no" accessibilityElementsHidden>
          ›
        </Text>
      ) : null}
    </Pressable>
  );
}

function Connections({ groups }: { groups: ConnGroup[] }) {
  const c = useTheme();
  const t = useT();
  const w = useGraphWords();
  return (
    <GlassCard gap={10} testID="thing-connections">
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
        {t('graphui.connected')}
      </Text>
      {groups.length ? (
        groups.map((g) => (
          <View key={g.key} style={{ gap: 0 }}>
            <Text style={[Type.footnote, { color: c.textSecondary, fontWeight: '700' }]}>{w.relTitle(g.rel, g.dir)}</Text>
            {g.rows.map((r, i) => {
              const ended = r.edge.valid_until != null;
              const src = sourceOf(r.edge);
              const sub = [w.kind(r.node.kind), ended ? `${t('graphui.tlEnded')}${r.edge.valid_until !== 'ended' ? ` ${w.day(r.edge.valid_until)}` : ''}` : ''].filter(Boolean).join(' · ');
              return (
                <Row
                  key={r.node.id}
                  first={i === 0}
                  testID={`conn-${r.node.id}`}
                  title={`${iconOf(r.node.kind)} ${r.node.name}`}
                  sub={sub}
                  right={src ? <SourceLabel source={src} /> : null}
                  label={[t('graphui.openA11y', { name: r.node.name }), w.relTitle(g.rel, g.dir), sub, src ? w.source(src) : ''].filter(Boolean).join(', ')}
                  onPress={() => openThing(r.node.id)}
                />
              );
            })}
          </View>
        ))
      ) : (
        <Text style={[Type.body, { color: c.textSecondary }]}>{t('graphui.connectedEmpty')}</Text>
      )}
    </GlassCard>
  );
}

function Timeline({ items, records }: { items: TimelineEntry[]; records: GNode[] }) {
  const c = useTheme();
  const t = useT();
  const w = useGraphWords();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 8);
  const byId = new Map(records.map((r) => [r.id, r]));
  return (
    <GlassCard gap={6} testID="thing-timeline">
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
        {t('graphui.timeline')}
      </Text>
      {items.length ? null : <Text style={[Type.body, { color: c.textSecondary }]}>{t('graphui.timelineEmpty')}</Text>}
      {shown.map((e, i) => {
        const what = e.kind === 'record' ? e.label : `${w.relTitle(e.rel ?? '', e.dir ?? 'out')}: ${e.label} · ${t(e.kind === 'start' ? 'graphui.tlStarted' : 'graphui.tlEnded')}`;
        const rec = byId.get(e.id);
        return (
          <Row
            key={`${e.kind}-${e.id}-${e.day}`}
            first={i === 0}
            testID={`tl-${i}`}
            title={what}
            sub={w.day(e.day)}
            label={`${w.day(e.day)}: ${what}`}
            onPress={e.kind === 'record' ? () => openRecord(rec ?? { id: e.id, key: e.id.slice(2), props: {} }) : () => openThing(e.id)}
          />
        );
      })}
      {items.length > 8 && !all ? (
        <Pressable testID="tl-all" accessibilityRole="button" onPress={() => setAll(true)} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={[Type.subheadline, { color: c.link, fontWeight: '700' }]}>{t('graphui.timelineAll', { n: items.length })}</Text>
        </Pressable>
      ) : null}
    </GlassCard>
  );
}

/**
 * One page for each thing (a medicine, a health problem, a doctor, a clinic or pharmacy, a lab test, a document):
 * its name, kind and where it came from; "Right now"; a trend chart for tests and body checks; "Connected to",
 * grouped by link, each row opening that thing's page; documents that mention it (opening at the passage); its
 * timeline; and "Fix this". `onFix` opens the fix sheet (graph-fix-sheet.tsx); without it the page asks any
 * sheet registered with `onFixRequest`.
 */
export function ThingPage({ id, onFix }: { id: string; onFix?: (target: FixTarget) => void }) {
  const c = useTheme();
  const t = useT();
  const w = useGraphWords();
  const { data, loading } = useThingPage(id);
  const groups = useThingGroups(id).data ?? [];

  if (loading)
    return (
      <Screen noTopInset>
        <Stack.Screen key="opts" options={{ title: t('graphui.pageTitle') }} />
        <View key="loading" style={{ alignItems: 'center', gap: 8, paddingVertical: 32 }} accessible accessibilityLabel={t('graphui.loading')}>
          <ActivityIndicator />
          <Text style={[Type.body, { color: c.textSecondary }]}>{t('graphui.loading')}</Text>
        </View>
      </Screen>
    );
  if (!data)
    return (
      <Screen noTopInset>
        <Stack.Screen key="opts" options={{ title: t('graphui.pageTitle') }} />
        <Text key="none" style={[Type.body, { color: c.text }]}>
          {t('graphui.notFound')}
        </Text>
      </Screen>
    );

  const { node, now, series } = data;
  const doc = isDocument(node);
  const kind = doc ? 'document' : node.kind;
  const fix = () => {
    const target: FixTarget = { type: 'node', id: node.id, name: node.name };
    if (onFix) onFix(target);
    else if (!requestFix(target)) Alert.alert(t('graphui.fix'), t('graphui.fixSoon'));
  };

  // "Right now" lines, in plain words.
  const lines: string[] = [];
  // A suspected condition is never said as a diagnosis: its first line says it is only possible.
  if (now.possible) lines.push(t('graphui.srcPossible'));
  if (doc) lines.push(node.first_on ? t('graphui.nowSaved', { date: w.day(node.first_on) }) : '');
  else if (now.state === 'mentioned') lines.push(t('graphui.nowMentioned'));
  else if (now.state === 'past' || now.ended != null) lines.push(now.ended ? t('graphui.nowStoppedOn', { date: w.day(now.ended) }) : t('graphui.nowStopped'));
  else lines.push(now.since ? t('graphui.nowCurrentSince', { date: w.day(now.since) }) : t('graphui.nowCurrent'));
  if (now.last) {
    const v = `${now.last.text}${now.last.unit ? ` ${now.last.unit}` : ''}`;
    lines.push(now.last.day ? t('graphui.nowLast', { value: v, date: w.day(now.last.day) }) : t('graphui.nowLastNoDate', { value: v }));
    if (now.last.outOfRange) lines.push(t('graphui.nowOut'));
  }
  if (now.nextDue) lines.push(t('graphui.nowNext', { date: w.day(now.nextDue) }));

  return (
    <Screen noTopInset>
      <Stack.Screen key="opts" options={{ title: node.name }} />
      <View key="head" style={{ gap: 6 }} testID="thing-head">
        <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
          <Text importantForAccessibility="no">{iconOf(kind)} </Text>
          {node.name}
        </Text>
        <Text style={[Type.subheadline, { color: c.textSecondary }]}>{w.kind(kind)}</Text>
        <SourceLabel source={data.source} />
      </View>

      <GlassCard key="now" gap={6} testID="thing-now">
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          {t('graphui.rightNow')}
        </Text>
        {lines.filter(Boolean).map((l) => (
          <Text key={l} style={[Type.body, { color: c.text }]}>
            {l}
          </Text>
        ))}
        {doc ? <GlassButton testID="thing-open-doc" title={t('graphui.openDoc')} icon="doc.text" variant="glass" onPress={() => openRecord(node)} /> : null}
      </GlassCard>

      {series && series.n >= 2 ? (
        <GlassCard key="trend" gap={8} testID="thing-trend">
          <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
            {t('graphui.trend')}
          </Text>
          <TrendLine series={series} range={data.range} name={node.name} field={series.field} />
        </GlassCard>
      ) : null}

      <Connections key="conn" groups={data.connections} />

      {groups.map((g) => (
        // A group this thing is in ("Your diabetes", "Your care team", a year): the summary written by code
        // from its members, or the AI's summary while it is fresh (written on this phone).
        <GlassCard key={`group-${g.group_id}`} gap={6} testID={`thing-group-${g.recipe}`}>
          <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
            {g.title}
          </Text>
          <Text style={[Type.body, { color: c.text }]}>{g.text}</Text>
          <Text style={[Type.caption1, { color: c.textSecondary }]}>{t(g.kind === 'ai' ? 'graphui.groupByAi' : 'graphui.groupByFacts')}</Text>
        </GlassCard>
      ))}

      {data.docs.length ? (
        <GlassCard key="docs" gap={0} testID="thing-docs">
          <Text accessibilityRole="header" style={[Type.title3, { color: c.text, marginBottom: 6 }]}>
            {t('graphui.docs')}
          </Text>
          {data.docs.map((d, i) => {
            const sub = [w.day(d.day), t('graphui.docsNamed', { count: d.count })].filter(Boolean).join(' · ');
            return (
              <Row
                key={d.node.id}
                first={i === 0}
                testID={`doc-${d.node.id}`}
                title={`📄 ${d.node.name}`}
                sub={d.quote ? `${sub}\n“${d.quote.replace(/\s+/g, ' ').slice(0, 140)}”` : sub}
                label={`${t('graphui.docOpenA11y', { name: d.node.name })}. ${sub}`}
                onPress={() => openRecord(d.node, d.passage)}
              />
            );
          })}
        </GlassCard>
      ) : null}

      <Timeline key="tl" items={data.timeline} records={data.records} />

      <View key="fix" style={{ gap: 4 }}>
        <GlassButton testID="thing-fix" title={t('graphui.fix')} icon="wrench.and.screwdriver" variant="glass" onPress={fix} />
        <Text style={[Type.footnote, { color: c.textSecondary, textAlign: 'center' }]}>{t('graphui.fixHint')}</Text>
      </View>
    </Screen>
  );
}
