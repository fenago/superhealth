/**
 * The graph doctor, run on the phone (graph tools §2): every check from the backend, one at a time, with
 * progress for "Checking connections… 3 of 9" and Stop. Safe fixes (undoable decisions made by 'check')
 * are made at once; everything else waits for the person ("Fix" or "Show me").
 *
 * `runDoctorInBackground(person)` is for the importer: call it after a big import. It never blocks, never
 * shows a screen, and keeps a summary; the Home line appears only if something needs the person.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';

import AsyncStorage from '@/lib/store';
import { onDataChanged } from '@/lib/repo/base';
import { backend, onGraphToolsChange } from './backend';
import { summarize } from './core';
import type { CheckId, CheckOutcome, DoctorReport, DoctorSummary, Finding, GraphStatus } from './types';

export type DoctorProgress = { i: number; n: number; id: CheckId };

const sumKey = (person: string) => `graph-tools-doctor-${person}`;
const summaries = new Map<string, DoctorSummary | null>();
const subs = new Set<() => void>();
const ping = () => subs.forEach((f) => f());

/** The last doctor summary for a person (null: never checked). */
export async function lastSummary(person: string): Promise<DoctorSummary | null> {
  if (summaries.has(person)) return summaries.get(person) ?? null;
  try {
    const s = await AsyncStorage.getItem(sumKey(person));
    summaries.set(person, s ? (JSON.parse(s) as DoctorSummary) : null);
  } catch {
    summaries.set(person, null);
  }
  return summaries.get(person) ?? null;
}
async function keep(s: DoctorSummary) {
  summaries.set(s.person, s);
  await AsyncStorage.setItem(sumKey(s.person), JSON.stringify(s)).catch(() => {});
  ping();
}
/** The person saw the doctor's result: the quiet Home line goes away until the next run finds something. */
export async function markSeen(person: string) {
  const s = await lastSummary(person);
  if (s && (s.needsYou || s.problems)) await keep({ ...s, needsYou: 0, problems: 0 });
}

/** Make the fix for one finding (decisions, each undoable). Returns the decision ids (for Undo). */
export async function applyFix(person: string, f: Finding, by: 'check' | 'person'): Promise<string[]> {
  // One rebuild for all of them.
  return (await backend.decideMany(person, f.fix?.decisions ?? [], by)).ids;
}

let running: Promise<DoctorReport> | null = null;
/**
 * Run every check. `stop()` true ends the run after the current check. Safe fixes are made at once and
 * shown as done ("2 connections had no proof. Removed.").
 */
export async function runDoctor(person: string, o: { onProgress?: (p: DoctorProgress) => void; onResult?: (r: CheckOutcome) => void; stop?: () => boolean; safeFixes?: boolean } = {}): Promise<DoctorReport> {
  const checks = backend.checks();
  const at = Date.now();
  const outcomes: CheckOutcome[] = [];
  let stopped = false;
  const r = await backend.openRun(person);
  for (let i = 0; i < checks.length; i++) {
    if (o.stop?.()) {
      stopped = true;
      break;
    }
    o.onProgress?.({ i: i + 1, n: checks.length, id: checks[i].id });
    // Let the screen draw the progress line between checks.
    await new Promise((res) => setTimeout(res, 0));
    const out = await r.run(checks[i].id);
    if (o.safeFixes !== false)
      for (const f of out.findings)
        if (f.fix?.safe && f.n > 0 && !f.done) {
          await applyFix(person, f, 'check');
          f.done = 'removed';
        }
    if (out.findings.length && out.findings.every((f) => !f.n || f.done) && out.findings.some((f) => f.done)) out.level = 'fixed';
    outcomes.push(out);
    o.onResult?.(out);
  }
  const report = { person, at, outcomes, stopped };
  if (!stopped) await keep(summarize(report));
  return report;
}

/** For the importer: check the graph after a big import, quietly. Never throws; one run at a time. */
export function runDoctorInBackground(person: string): Promise<DoctorSummary | null> {
  if (running) return running.then(() => lastSummary(person));
  running = new Promise<DoctorReport>((res) => setTimeout(() => runDoctor(person).then(res, () => res({ person, at: Date.now(), outcomes: [], stopped: true })), 1500));
  return running.then(
    (r) => {
      running = null;
      return r.stopped ? null : summarize(r);
    },
    () => {
      running = null;
      return null;
    },
  );
}

// ---------- hooks for Home and settings ----------

function useTick() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      const a = onGraphToolsChange(f);
      const b = onDataChanged(f);
      return () => {
        subs.delete(f);
        a();
        b();
      };
    },
    () => tick,
    () => tick,
  );
}
let tick = 0;
subs.add(() => tick++);
onGraphToolsChange(() => tick++);
onDataChanged(() => tick++);

/** The doctor summary for a person (refreshes after a run). */
export function useDoctorSummary(person: string) {
  const t = useTick();
  const [s, setS] = useState<{ person: string; s: DoctorSummary | null } | null>(null);
  useEffect(() => {
    let live = true;
    lastSummary(person).then((x) => live && setS({ person, s: x }));
    return () => {
      live = false;
    };
  }, [person, t]);
  return s?.person === person ? s.s : null;
}

/**
 * How many items wait in "Check these" (null while counting). Counted a moment after the screen shows, so
 * it never slows the first paint, and again after any change.
 */
export function useReviewCount(person: string, delayMs = 1500) {
  const t = useTick();
  const [n, setN] = useState<{ person: string; n: number } | null>(null);
  useEffect(() => {
    let live = true;
    const id = setTimeout(() => {
      backend
        .reviewItems(person)
        .then((xs) => live && setN({ person, n: xs.length }))
        .catch(() => live && setN({ person, n: 0 }));
    }, delayMs);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [person, t, delayMs]);
  return n?.person === person ? n.n : null;
}

/** Things, connections, documents and when the graph was last checked. */
export function useGraphStatus(person: string, delayMs = 800) {
  const t = useTick();
  const [st, setSt] = useState<(GraphStatus & { person: string }) | null>(null);
  useEffect(() => {
    let live = true;
    const id = setTimeout(async () => {
      try {
        const [s, sum] = await Promise.all([backend.status(person), lastSummary(person)]);
        if (live) setSt({ ...s, lastChecked: sum?.at ?? null, person });
      } catch {
        // The settings line simply doesn't show numbers.
      }
    }, delayMs);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [person, t, delayMs]);
  return st?.person === person ? st : null;
}
