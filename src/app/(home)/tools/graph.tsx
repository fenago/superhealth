import { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { Field } from '@/components/tool-ui';
import { Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { clearGraph, embedSupported, graphContext, loadGraph, neighbors, removeNode, setGraphOn, setVectors, TYPE_EMOJI, useGraph, type NodeType } from '@/lib/graph';
import { usePeople } from '@/lib/people';

const ORDER: NodeType[] = ['condition', 'medicine', 'lab', 'symptom', 'doctor', 'visit', 'test', 'bill', 'insurance', 'place', 'goal', 'other'];
const PLURAL: Record<NodeType, string> = {
  condition: 'Conditions',
  medicine: 'Medicines',
  lab: 'Lab results',
  symptom: 'Symptoms',
  doctor: 'Doctors and care',
  visit: 'Visits',
  test: 'Tests',
  bill: 'Bills',
  insurance: 'Insurance',
  place: 'Places',
  goal: 'Goals',
  other: 'Other',
};

/** Deep memory: see the knowledge graph, turn it on or off, and try a search. */
export default function GraphScreen() {
  const c = useTheme();
  const g = useGraph();
  const { active } = usePeople();
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState('');

  useEffect(() => {
    loadGraph(active);
  }, [active]);

  const nodes = g.person === active ? g.graph.nodes : [];
  const search = async () => setFound((await graphContext(q)) || 'Nothing about that yet.');

  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          🕸️ Deep memory
        </Text>
        <Muted style={{ fontSize: 15.5 }}>
          Super Health connects the dots in your health: which medicine treats what, which doctor ordered which test, which bill came from which visit. When you ask the AI something, it follows those links to answer with your whole story. All on this phone.
        </Muted>
      </FadeIn>

      <GlassCard gap={12}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={[Type.headline, { color: c.text }]}>Deep memory</Text>
            <Muted style={{ fontSize: 13.5 }}>Build links from visits, snaps, conversations and facts.</Muted>
          </View>
          <Switch testID="graph-on" value={g.on} onValueChange={setGraphOn} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={[Type.headline, { color: c.text }]}>Smarter search</Text>
            <Muted style={{ fontSize: 13.5 }}>
              {embedSupported()
                ? 'Finds notes by meaning, not just words (“heart pills” finds lisinopril). One-time 165 MB download of Google’s EmbeddingGemma.'
                : 'Needs the full app on an iPhone.'}
            </Muted>
            {g.embedStatus === 'downloading' ? <Muted style={{ fontSize: 13 }}>Downloading… {Math.round(g.progress * 100)}%</Muted> : null}
            {g.vectors && (g.embedStatus === 'ready' || g.embedStatus === 'off') ? <Muted style={{ fontSize: 13 }}>On ✓ (loads only while searching)</Muted> : null}
            {g.embedStatus === 'error' ? <Muted style={{ fontSize: 13, color: c.danger }}>Couldn’t load. Try again on Wi-Fi.</Muted> : null}
          </View>
          <Switch testID="graph-vectors" value={g.vectors} onValueChange={setVectors} disabled={!embedSupported() || !g.on} />
        </View>
        <Muted style={{ fontSize: 13 }}>
          {nodes.length} things · {g.graph.edges.length} links · {g.graph.chunks.length} notes{g.busy ? ' · adding a note…' : ''}
        </Muted>
      </GlassCard>

      {g.on ? (
        <GlassCard gap={8}>
          <Text style={[Type.headline, { color: c.text }]}>Try it</Text>
          <Field value={q} onChangeText={setQ} placeholder="e.g. my blood pressure medicine" onSubmitEditing={search} returnKeyType="search" />
          <GlassButton title="Search my history" variant="glass" onPress={search} />
          {found ? <Text style={[Type.footnote, { color: c.text }]}>{found}</Text> : null}
        </GlassCard>
      ) : null}

      {ORDER.map((t) => {
        const list = nodes.filter((n) => n.type === t);
        if (!list.length) return null;
        return (
          <GlassCard key={t} gap={8}>
            <Text style={[Type.headline, { color: c.text }]}>
              {TYPE_EMOJI[t]} {PLURAL[t]}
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
                            {l.out ? '→' : '←'} {l.rel} {TYPE_EMOJI[l.other!.type]} {l.other!.name}
                          </Text>
                        ))
                      ) : (
                        <Muted style={{ fontSize: 13 }}>No links yet.</Muted>
                      )}
                      <Pressable accessibilityRole="button" onPress={() => removeNode(open!).then(() => setOpen(null))} hitSlop={8}>
                        <Text style={{ color: c.danger, fontSize: 13, fontWeight: '700' }}>Remove this</Text>
                      </Pressable>
                    </View>
                  );
                })()
              : null}
          </GlassCard>
        );
      })}

      {!nodes.length && g.on ? (
        <Muted>Nothing here yet. It fills in as you use Magic Snap, take visit notes, translate a conversation or answer the get-to-know-you questions.</Muted>
      ) : null}
      {nodes.length ? <GlassButton title="Erase deep memory for this person" variant="danger" onPress={() => clearGraph()} /> : null}
    </Screen>
  );
}
