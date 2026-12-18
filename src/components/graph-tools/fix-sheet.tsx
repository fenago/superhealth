/**
 * "Fix this" sheet (graph tools §5, graph-db-v3.md §4): for one thing in the health graph. Used from thing
 * pages and the focused map:
 *
 *   <FixThisSheet nodeId={id} visible={open} onClose={() => setOpen(false)} />
 *
 * Choices, one line each: "This is the same as…" (merge), "These are different" (split), "Not mine",
 * "Call it…" (rename), "Fix a connection" (this link is wrong / change it). Each is saved as a decision and
 * shows "Done. Undo" right away; every decision can also be undone in Change history.
 */
import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Field } from '@/components/tool-ui';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { backend, onGraphToolsChange } from '@/lib/graph-tools/backend';
import { bumpGraph, onFixRequest } from '@/lib/graph-ui/data';
import { edgeKeyOf } from '@/lib/graph-tools/core';
import { fold } from '@/lib/graph-tools/focus';
import type { ToolEdge, ToolGraph, ToolNode } from '@/lib/graph-tools/types';
import type { DecisionBody } from '@/lib/pocket-graph/core/decisions';
import { usePeople } from '@/lib/people';
import { fwd } from '@/lib/rtl';
import { BigChoice, UndoToast, useGtWords, useUndoToast } from './words';

type Mode = { m: 'menu' } | { m: 'same' } | { m: 'split' } | { m: 'rename' } | { m: 'links' } | { m: 'change'; edge: ToolEdge };

function Choice({ title, hint, onPress, testID, danger }: { title: string; hint?: string; onPress: () => void; testID: string; danger?: boolean }) {
  const c = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={hint ? `${title}. ${hint}` : title} onPress={onPress} style={({ pressed }) => ({ minHeight: 56, paddingVertical: 12, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: danger ? c.danger : c.text, fontSize: 17, fontWeight: '600' }}>{title}</Text>
        {hint ? <Text style={{ color: c.textSecondary, fontSize: 14 }}>{hint}</Text> : null}
      </View>
      <Text style={{ color: c.textSecondary, fontSize: 20 }}>{fwd()}</Text>
    </Pressable>
  );
}

/** Pick one thing from a list, with a search box (same kind first). */
function Picker({ nodes, onPick, testID }: { nodes: ToolNode[]; onPick: (n: ToolNode) => void; testID: string }) {
  const c = useTheme();
  const { gt } = useGtWords();
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const f = fold(q);
    return (f ? nodes.filter((n) => fold(n.name).includes(f)) : nodes).slice(0, 30);
  }, [nodes, q]);
  return (
    <View style={{ gap: 8 }}>
      <Field testID={`${testID}-search`} value={q} onChangeText={setQ} placeholder={gt('fixSearchPh')} accessibilityLabel={gt('fixSearchPh')} returnKeyType="search" />
      {shown.length ? (
        shown.map((n) => (
          <Pressable key={n.id} testID={`${testID}-${n.id}`} accessibilityRole="button" onPress={() => onPick(n)} style={({ pressed }) => ({ minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderRadius: Radius.md, backgroundColor: pressed ? c.backgroundElement : 'transparent' })}>
            <Text style={{ color: c.text, fontSize: 16 }}>{n.name}</Text>
          </Pressable>
        ))
      ) : (
        <Text style={{ color: c.textSecondary, fontSize: 15 }}>{gt('fixNoMatch')}</Text>
      )}
    </View>
  );
}

export function FixThisSheet({ nodeId, visible, onClose, onDone }: { nodeId: string; visible: boolean; onClose: () => void; onDone?: () => void }) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const { active } = usePeople();
  const { gt, kind } = useGtWords();
  const [g, setG] = useState<ToolGraph | null>(null);
  const [mode, setMode] = useState<Mode>({ m: 'menu' });
  const [records, setRecords] = useState<ToolNode[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [text, setText] = useState('');
  const { toast, show } = useUndoToast();

  useEffect(() => {
    if (!visible) return;
    let live = true;
    Promise.all([backend.graph(active), backend.recordsOf(active, nodeId)])
      .then(([x, r]) => {
        if (!live) return;
        setG(x);
        setRecords(r);
      })
      .catch(() => live && setG(null));
    return () => {
      live = false;
    };
  }, [visible, active, nodeId]);

  const byId = useMemo(() => new Map((g?.nodes ?? []).map((n) => [n.id, n])), [g]);
  const node = byId.get(nodeId);
  const links = useMemo(() => (g ? g.edges.filter((e) => e.a === nodeId || e.b === nodeId) : []), [g, nodeId]);
  const sameKind = useMemo(() => (g && node ? g.nodes.filter((n) => n.id !== node.id && n.group === node.group && n.person && !n.sensitive) : []), [g, node]);

  const close = () => {
    setMode({ m: 'menu' });
    setPicked(new Set());
    setText('');
    onClose();
  };
  const decide = async (d: DecisionBody) => {
    const { id } = await backend.decide(active, d);
    setMode({ m: 'menu' });
    setPicked(new Set());
    setText('');
    setG(await backend.graph(active));
    onDone?.();
    show({
      text: gt('done'),
      undo: () => {
        void backend.undo(id).then(async () => {
          setG(await backend.graph(active));
          onDone?.();
          show({ text: gt('undone') });
        });
      },
    });
  };
  const key = node?.key ?? nodeId;
  const other = (e: ToolEdge) => byId.get(e.a === nodeId ? e.b : e.a);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: c.background }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8, gap: 10 }}>
          {mode.m !== 'menu' ? (
            <Pressable accessibilityRole="button" accessibilityLabel={gt('focusBack')} hitSlop={8} onPress={() => setMode({ m: 'menu' })} style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ color: c.link, fontSize: 17, fontWeight: '600' }}>{gt('focusBack')}</Text>
            </Pressable>
          ) : null}
          <Text accessibilityRole="header" style={{ color: c.text, fontSize: 22, fontWeight: '700', flex: 1 }} numberOfLines={2}>
            {gt('fixTitle')}
          </Text>
          <Pressable testID="fix-close" accessibilityRole="button" accessibilityLabel={gt('close')} hitSlop={8} onPress={close} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: c.link, fontSize: 17, fontWeight: '600' }}>{gt('close')}</Text>
          </Pressable>
        </View>
        {node ? (
          <Text style={{ color: c.textSecondary, fontSize: 16, paddingHorizontal: 16 }} numberOfLines={2}>
            {`${node.name} · ${kind(node.kind)}`}
          </Text>
        ) : null}
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 100, gap: 10 }} keyboardShouldPersistTaps="handled">
          {mode.m === 'menu' ? (
            <View style={{ borderRadius: Radius.card, borderWidth: 0.5, borderColor: c.line, overflow: 'hidden' }}>
              <Choice testID="fix-same" title={gt('fixSame')} hint={gt('fixSameHint')} onPress={() => setMode({ m: 'same' })} />
              <Choice testID="fix-split" title={gt('fixSplit')} hint={gt('fixSplitHint')} onPress={() => setMode({ m: 'split' })} />
              <Choice testID="fix-rename" title={gt('fixRename')} onPress={() => {
                  setText(node?.name ?? '');
                  setMode({ m: 'rename' });
                }}
              />
              <Choice testID="fix-links" title={gt('fixLink')} onPress={() => setMode({ m: 'links' })} />
              <Choice testID="fix-not-mine" title={gt('fixNotMine')} hint={gt('fixNotMineHint')} danger onPress={() => decide({ kind: 'not_mine', target: node?.layer === 'thing' ? { thing: key } : { record: key } })} />
            </View>
          ) : null}

          {mode.m === 'same' ? (
            <>
              <Text style={{ color: c.text, fontSize: 16 }}>{gt('fixSameHint')}</Text>
              <Picker testID="fix-same-pick" nodes={sameKind} onPick={(n) => decide({ kind: 'merge', into: n.key, from: key })} />
            </>
          ) : null}

          {mode.m === 'split' ? (
            records.length < 2 ? (
              <Text style={{ color: c.text, fontSize: 16 }}>{gt('fixSplitNone')}</Text>
            ) : (
              <>
                <Text style={{ color: c.text, fontSize: 16 }}>{gt('fixSplitHint')}</Text>
                {records.map((r) => {
                  const on = picked.has(r.id);
                  return (
                    <Pressable
                      key={r.id}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      onPress={() => setPicked((s) => new Set(on ? [...s].filter((x) => x !== r.id) : [...s, r.id]))}
                      style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Text style={{ fontSize: 20, color: c.text }}>{on ? '☑' : '☐'}</Text>
                      <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>{r.name}</Text>
                    </Pressable>
                  );
                })}
                <Field value={text} onChangeText={setText} placeholder={gt('fixSplitName')} accessibilityLabel={gt('fixSplitName')} />
                {picked.size && text.trim() ? <BigChoice testID="fix-split-save" tone="yes" title={gt('fixSave')} onPress={() => decide({ kind: 'split', thing: key, records: records.filter((r) => picked.has(r.id)).map((r) => r.key), name: text.trim() })} /> : null}
              </>
            )
          ) : null}

          {mode.m === 'rename' ? (
            <>
              <Field testID="fix-rename-input" value={text} onChangeText={setText} placeholder={gt('fixRenamePh')} accessibilityLabel={gt('fixRenamePh')} autoFocus />
              {text.trim() && text.trim() !== node?.name ? <BigChoice testID="fix-rename-save" tone="yes" title={gt('fixSave')} onPress={() => decide({ kind: 'rename', thing: key, name: text.trim() })} /> : null}
            </>
          ) : null}

          {mode.m === 'links' ? (
            links.length ? (
              links.map((e) => {
                const o = other(e);
                if (!o) return null;
                return (
                  <View key={e.id} style={{ gap: 8, paddingVertical: 8, borderBottomWidth: 0.5, borderColor: c.line }}>
                    <Text style={{ color: c.text, fontSize: 16 }}>{e.a === nodeId ? `${e.rel} → ${o.name}` : `${o.name} → ${e.rel}`}</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <BigChoice tone="plain" title={gt('fixLinkWrong')} onPress={() => decide({ kind: 'edge_remove', edge: edgeKeyOf(e, byId) })} />
                      <BigChoice tone="plain" title={gt('fixLinkChange')} onPress={() => setMode({ m: 'change', edge: e })} />
                    </View>
                  </View>
                );
              })
            ) : (
              <Text style={{ color: c.text, fontSize: 16 }}>{gt('fixLinkNone')}</Text>
            )
          ) : null}

          {mode.m === 'change' && g ? (
            <>
              <Text style={{ color: c.text, fontSize: 16 }}>{gt('fixLinkPick')}</Text>
              <Picker
                testID="fix-change-pick"
                nodes={g.nodes.filter((n) => n.group === other(mode.edge)?.group && n.id !== nodeId && n.id !== other(mode.edge)?.id && n.person && !n.sensitive)}
                onPick={(n) => {
                  const from = edgeKeyOf(mode.edge, byId);
                  const to = mode.edge.a === nodeId ? { a: from.a, rel: from.rel, b: n.key } : { a: n.key, rel: from.rel, b: from.b };
                  void decide({ kind: 'edge_fix', from, to });
                }}
              />
            </>
          ) : null}
        </ScrollView>
        <UndoToast toast={toast} onClose={() => show(null)} />
      </View>
    </Modal>
  );
}

/**
 * The ONE "Fix this" sheet for the whole app (mounted once in app/_layout.tsx): "Fix this" on a thing page,
 * a search hit or a map dot asks for it (graph-ui/data.ts requestFix), and this opens the sheet. Every
 * decision, here or in Check these, tells the graph screens to load again.
 */
export function FixHost() {
  const [target, setTarget] = useState<string | null>(null);
  useEffect(() => {
    const off = onFixRequest((t) => setTarget(t.id));
    const off2 = onGraphToolsChange(bumpGraph);
    return () => {
      off();
      off2();
    };
  }, []);
  return target ? <FixThisSheet nodeId={target} visible onClose={() => setTarget(null)} onDone={bumpGraph} /> : null;
}
