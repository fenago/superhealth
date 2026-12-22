import { router, Stack } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { LevelTag, UndoToast, useGtWords, useUndoToast } from '@/components/graph-tools/words';
import { GlassButton, GlassCard } from '@/components/glass';
import { Muted, Screen } from '@/components/ui';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { backend } from '@/lib/graph-tools/backend';
import { worstFirst } from '@/lib/graph-tools/core';
import { applyFix, markSeen, runDoctor, type DoctorProgress } from '@/lib/graph-tools/doctor';
import type { CheckOutcome, Finding } from '@/lib/graph-tools/types';
import { openThing } from '@/lib/graph-ui/data';
import { doctorRows, modelReady } from '@/lib/health-graph/learn';
import type { GraphHealth } from '@/lib/graph/health';
import { usePeople } from '@/lib/people';
import { dbCareStatus } from '@/lib/repo/db-care';
import type { DbCare } from '@/lib/repo/tuning';
import { graphHealthOf } from '@/lib/repo/graph-health';

/**
 * Check my graph (the graph doctor, graph tools §2): every rule that must always hold, checked on this
 * phone with live progress ("Checking: connections have proof… 3 of 10") and Stop. Each result in plain
 * words with a color and a word (Good, Fixed, Needs you, Problem), and "Fix" or "Show me". Safe fixes are
 * made at once and can be undone (here, right after, and in Change history).
 */
export default function GraphDoctorScreen() {
  const c = useTheme();
  const { active } = usePeople();
  const { gt } = useGtWords();
  const [progress, setProgress] = useState<DoctorProgress | null>(null);
  const [results, setResults] = useState<CheckOutcome[]>([]);
  const [state, setState] = useState<'idle' | 'running' | 'done' | 'stopped'>('idle');
  const stop = useRef(false);
  const { toast, show } = useUndoToast();
  const total = backend.checks().length;
  const [health, setHealth] = useState<GraphHealth | null>(null);
  const [care, setCare] = useState<DbCare | null>(null);
  const loadHealth = useCallback(() => {
    void graphHealthOf(active).then(setHealth).catch(() => setHealth(null));
    void dbCareStatus().then(setCare).catch(() => setCare(null));
  }, [active]);

  const run = useCallback(async () => {
    stop.current = false;
    setResults([]);
    setState('running');
    try {
      const r = await runDoctor(active, { onProgress: setProgress, onResult: (o) => setResults((xs) => [...xs, o]), stop: () => stop.current });
      setState(r.stopped ? 'stopped' : 'done');
      void markSeen(active);
      loadHealth();
    } catch {
      setState('stopped');
    } finally {
      setProgress(null);
    }
  }, [active, loadHealth]);
  // Runs as soon as the screen opens (and again for another person).
  useEffect(() => {
    const id = setTimeout(() => void run(), 0);
    return () => {
      clearTimeout(id);
      stop.current = true;
    };
  }, [run]);

  const lineOf = (o: CheckOutcome, f: Finding) => {
    if (o.id === 'search') return f.of ? (f.n ? gt('search_open', { count: f.n, of: f.of }) : gt('allGood')) : gt('notReady');
    if (o.id === 'private_cloud' && !f.n) return f.of === 0 ? gt('notReady') : gt('allGood');
    if (!f.n) return null;
    return gt(`${o.id}_${f.done ? 'removed' : 'open'}`, { count: f.n });
  };
  const fix = async (o: CheckOutcome, f: Finding) => {
    const ids = await applyFix(active, f, 'person');
    setResults((xs) => xs.map((x) => (x === o ? { ...x, level: 'fixed', findings: x.findings.map((y) => (y === f ? { ...y, done: 'removed' as const } : y)) } : x)));
    show({ text: gt('done'), undo: () => void Promise.all(ids.map((id) => backend.undo(id))).then(() => show({ text: gt('undone') })) });
  };
  const showMe = (f: Finding) => {
    if (f.show === 'check_these') router.push('/check-these' as never);
    else if (f.items[0]) openThing(f.items[0].id);
  };
  const name = (id: string) => gt(`c_${id}`);

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: gt('rowDoctor') }} />
      <Screen noTopInset>
        <Muted style={{ fontSize: 15.5 }}>{gt('doctorIntro')}</Muted>
        <GlassCard gap={8}>
          <Text testID="doctor-progress" accessibilityLiveRegion="polite" style={[Type.headline, { color: c.text }]}>
            {state === 'running' && progress
              ? gt('checking', { name: name(progress.id), i: progress.i, n: progress.n })
              : state === 'stopped'
                ? gt('stopped', { i: results.length, n: total })
                : state === 'done'
                  ? gt('doneAll', { n: results.length })
                  : ''}
          </Text>
          {state === 'running' ? (
            <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: total, now: progress?.i ?? 0 }} style={{ height: 8, borderRadius: 4, backgroundColor: c.backgroundElement, overflow: 'hidden' }}>
              <View style={{ width: `${Math.round(((progress?.i ?? 0) / total) * 100)}%`, height: 8, backgroundColor: c.primary }} />
            </View>
          ) : null}
          {state === 'running' ? (
            <GlassButton testID="doctor-stop" title={gt('stop')} variant="glass" onPress={() => {
                stop.current = true;
              }}
            />
          ) : (
            <GlassButton testID="doctor-again" title={gt('again')} variant="glass" onPress={run} />
          )}
        </GlassCard>

        <GraphHealthCard health={health} care={care} />

        {state === 'done' || state === 'stopped' ? <OddLinksCard person={active} onAnswer={show} /> : null}

        {(state === 'running' ? results : worstFirst(results)).map((o) => {
          const lines = o.findings.map((f) => [f, lineOf(o, f)] as const).filter(([, l]) => !!l);
          return (
            <GlassCard key={o.id} gap={6} testID={`doctor-${o.id}`}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <Text style={[Type.headline, { color: c.text, flex: 1, minWidth: 160 }]}>{name(o.id)}</Text>
                <LevelTag level={o.level} />
              </View>
              {o.error ? <Text style={{ color: c.text, fontSize: 15.5 }}>{gt('checkError', { reason: o.error })}</Text> : null}
              {!o.error && !lines.length ? <Text style={{ color: c.text, fontSize: 15.5 }}>{gt('allGood')}</Text> : null}
              {lines.map(([f, l], k) => (
                <View key={k} style={{ gap: 6 }}>
                  <Text style={{ color: c.text, fontSize: 15.5 }}>{l}</Text>
                  {f.items.length && !f.done ? <Muted style={{ fontSize: 14 }}>{f.items.map((x) => x.label).join(', ')}</Muted> : null}
                  {!f.done && f.n > 0 ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {f.fix ? <GlassButton testID={`doctor-fix-${o.id}`} title={gt('fix')} onPress={() => void fix(o, f)} /> : null}
                      {f.show && (f.show === 'check_these' || f.items.length) ? <GlassButton testID={`doctor-show-${o.id}`} title={gt('showMe')} variant="glass" onPress={() => showMe(f)} /> : null}
                    </View>
                  ) : null}
                </View>
              ))}
            </GlassCard>
          );
        })}
      </Screen>
      <UndoToast toast={toast} onClose={() => show(null)} />
    </View>
  );
}

type OddRow = NonNullable<Awaited<ReturnType<typeof doctorRows>>>[number];
/**
 * The graph model's "links that look unusual" (health-graph/learn.ts doctorRows, at most 3): Keep or Remove, each a
 * decision the person can undo, and an answer the model learns from. Shown only when the model has something to say.
 */
function OddLinksCard({ person, onAnswer }: { person: string; onAnswer: ReturnType<typeof useUndoToast>['show'] }) {
  const c = useTheme();
  const t = useT();
  const [rows, setRows] = useState<OddRow[]>([]);
  useEffect(() => {
    let live = true;
    (async () => ((await modelReady(person)) ? doctorRows(person) : null))()
      .then((r) => live && setRows(r ?? []))
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
  }, [person]);
  if (!rows.length) return null;
  const answer = async (r: OddRow, keep: boolean) => {
    setRows((xs) => xs.filter((x) => x !== r));
    const { id } = await backend.decide(person, keep ? r.keep : r.remove, 'person', r.origin);
    onAnswer({ text: t(keep ? 'learn.oddKept' : 'learn.oddRemoved'), undo: () => void backend.undo(id).then(() => onAnswer({ text: t('learn.oddUndone') })) });
  };
  return (
    <GlassCard gap={8} testID="doctor-odd">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t('learn.oddTitle')}
      </Text>
      <Muted style={{ fontSize: 14 }}>{t('learn.oddIntro')}</Muted>
      {rows.map((r, k) => (
        <View key={`${r.edge.a}|${r.edge.rel}|${r.edge.b}`} style={{ gap: 6, paddingTop: 8, borderTopWidth: 0.5, borderTopColor: c.line }}>
          <Text style={{ color: c.text, fontSize: 15.5 }}>{t('learn.oddLine', { a: r.a, rel: r.edge.rel, b: r.b })}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <GlassButton testID={`doctor-odd-keep-${k}`} title={t('learn.oddKeep')} onPress={() => void answer(r, true)} />
            <GlassButton testID={`doctor-odd-remove-${k}`} title={t('learn.oddRemove')} variant="glass" onPress={() => void answer(r, false)} />
          </View>
        </View>
      ))}
    </GlassCard>
  );
}

/** The graph health numbers (graph/health.ts) and the weekly database check, in a few plain lines. */
function GraphHealthCard({ health, care }: { health: GraphHealth | null; care: DbCare | null }) {
  const c = useTheme();
  const { gt } = useGtWords();
  if (!health && !care?.problem) return null;
  // A number worth a look is in bold (not only a color); a database problem is in the danger color and bold.
  const line = (text: string, look = false, bad = false) => (
    <Text style={{ color: bad ? c.danger : c.text, fontSize: 15.5, fontWeight: look || bad ? '700' : '400' }}>{text}</Text>
  );
  return (
    <GlassCard gap={6} testID="doctor-health">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {gt('healthTitle')}
      </Text>
      {care?.problem ? line(`${gt('dbProblemTitle')}. ${gt(care.backup ? 'dbProblemKept' : 'dbProblemNoCopy')}`, true, true) : null}
      {health && !health.records ? line(gt('healthEmpty')) : null}
      {health && health.sourcedPct != null ? line(gt('healthSourced', { pct: health.sourcedPct }), health.level.sourced === 'look') : null}
      {health && health.codedPct != null ? line(gt('healthCoded', { pct: health.codedPct, coded: health.coded, codable: health.codable }), health.level.coded === 'look') : null}
      {health && health.graphRecords ? line(gt('healthUnlinked', { n: health.unlinked }), health.level.unlinked === 'look') : null}
      {health ? line(gt('healthDuplicates', { n: health.duplicates }), health.level.duplicates === 'look') : null}
      {health ? line(gt('healthNegatives', { n: health.negatives })) : null}
      {care?.checkedAt && care.checkOk ? <Muted style={{ fontSize: 14 }}>{gt('dbChecked', { when: new Date(care.checkedAt).toLocaleDateString() })}</Muted> : null}
    </GlassCard>
  );
}
