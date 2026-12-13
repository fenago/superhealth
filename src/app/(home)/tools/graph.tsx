import { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Field } from '@/components/tool-ui';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { clearGraph, embedSupported, graphContext, loadGraph, neighbors, removeNode, setGraphOn, setVectors, TYPE_EMOJI, useGraph, type NodeType } from '@/lib/graph';
import { usePeople } from '@/lib/people';
import { rtl } from '@/lib/rtl';
import { useT, type MessageKey } from '@/i18n';

const ORDER: NodeType[] = ['condition', 'medicine', 'lab', 'symptom', 'doctor', 'visit', 'test', 'bill', 'insurance', 'place', 'goal', 'other'];
const PLURAL: Record<NodeType, MessageKey> = {
  condition: 'toolsa.graphTypeCondition',
  medicine: 'toolsa.graphTypeMedicine',
  lab: 'toolsa.graphTypeLab',
  symptom: 'toolsa.graphTypeSymptom',
  doctor: 'toolsa.graphTypeDoctor',
  visit: 'toolsa.graphTypeVisit',
  test: 'toolsa.graphTypeTest',
  bill: 'toolsa.graphTypeBill',
  insurance: 'toolsa.graphTypeInsurance',
  place: 'toolsa.graphTypePlace',
  goal: 'toolsa.graphTypeGoal',
  other: 'toolsa.graphTypeOther',
};

/** Deep memory: see the knowledge graph, turn it on or off, and try a search. */
export default function GraphScreen() {
  const c = useTheme();
  const g = useGraph();
  const tr = useT();
  const { active } = usePeople();
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState('');

  useEffect(() => {
    loadGraph(active);
  }, [active]);

  const nodes = g.person === active ? g.graph.nodes : [];
  const search = async () => setFound((await graphContext(q)) || tr('toolsa.graphNothing'));

  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {tr('toolsa.graphTitle')}
        </Text>
        <Muted style={{ fontSize: 15.5 }}>{tr('toolsa.graphIntro')}</Muted>
      </FadeIn>

      <GlassCard gap={12}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={[Type.headline, { color: c.text }]}>{tr('toolsa.graphDeepMemory')}</Text>
            <Muted style={{ fontSize: 13.5 }}>{tr('toolsa.graphDeepMemoryHint')}</Muted>
          </View>
          <Switch testID="graph-on" value={g.on} onValueChange={setGraphOn} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={[Type.headline, { color: c.text }]}>{tr('toolsa.graphSmarterSearch')}</Text>
            <Muted style={{ fontSize: 13.5 }}>
              {embedSupported()
                ? tr('toolsa.graphSmarterHint')
                : tr('toolsa.graphNeedsFullApp')}
            </Muted>
            {g.embedStatus === 'downloading' ? <Muted style={{ fontSize: 13 }}>{tr('toolsa.graphDownloading', { pct: Math.round(g.progress * 100) })}</Muted> : null}
            {g.vectors && (g.embedStatus === 'ready' || g.embedStatus === 'off') ? <Muted style={{ fontSize: 13 }}>{tr('toolsa.graphVectorsOn')}</Muted> : null}
            {g.embedStatus === 'error' ? <Muted style={{ fontSize: 13, color: c.danger }}>{tr('toolsa.graphLoadErr')}</Muted> : null}
          </View>
          <Switch testID="graph-vectors" value={g.vectors} onValueChange={setVectors} disabled={!embedSupported() || !g.on} />
        </View>
        <Muted style={{ fontSize: 13 }}>
          {tr(g.busy ? 'toolsa.graphCountsBusy' : 'toolsa.graphCounts', { things: nodes.length, links: g.graph.edges.length, notes: g.graph.chunks.length })}
        </Muted>
      </GlassCard>

      {g.on ? (
        <GlassCard gap={8}>
          <Text style={[Type.headline, { color: c.text }]}>{tr('toolsa.graphTryIt')}</Text>
          <Field value={q} onChangeText={setQ} placeholder={tr('toolsa.graphSearchPlaceholder')} onSubmitEditing={search} returnKeyType="search" />
          <GlassButton title={tr('toolsa.graphSearch')} variant="glass" onPress={search} />
          {found ? <Text style={[Type.footnote, { color: c.text }]}>{found}</Text> : null}
        </GlassCard>
      ) : null}

      {ORDER.map((t) => {
        const list = nodes.filter((n) => n.type === t);
        if (!list.length) return null;
        return (
          <GlassCard key={t} gap={8}>
            <Text style={[Type.headline, { color: c.text }]}>
              {TYPE_EMOJI[t]} {tr(PLURAL[t])}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {list.map((n) => (
                <Pressable
                  key={n.id}
                  accessibilityRole="button"
                  onPress={() => setOpen(open === n.id ? null : n.id)}
                  style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: Radius.pill, backgroundColor: open === n.id ? c.accentSoft : c.backgroundElement }}>
                  <Text style={[Type.footnote, { color: c.text }]}>{n.name}</Text>
                </Pressable>
              ))}
            </View>
            {list.some((n) => n.id === open)
              ? (() => {
                  const links = neighbors(g.graph, open!);
                  return (
                    <View style={{ gap: 4 }}>
                      {links.length ? (
                        links.map((l, i) => (
                          <Text key={i} style={[Type.footnote, { color: c.text }]}>
                            {l.out === !rtl() ? '→' : '←'} {l.rel} {TYPE_EMOJI[l.other!.type]} {l.other!.name}
                          </Text>
                        ))
                      ) : (
                        <Muted style={{ fontSize: 13 }}>{tr('toolsa.graphNoLinks')}</Muted>
                      )}
                      <Pressable accessibilityRole="button" onPress={() => removeNode(open!).then(() => setOpen(null))} hitSlop={8}>
                        <Text style={{ color: c.danger, fontSize: 13, fontWeight: '700' }}>{tr('toolsa.graphRemove')}</Text>
                      </Pressable>
                    </View>
                  );
                })()
              : null}
          </GlassCard>
        );
      })}

      {!nodes.length && g.on ? (
        <Muted>{tr('toolsa.graphEmpty')}</Muted>
      ) : null}
      {nodes.length ? <GlassButton title={tr('toolsa.graphErase')} variant="danger" onPress={() => clearGraph()} /> : null}
    </Screen>
  );
}
