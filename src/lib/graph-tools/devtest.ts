/**
 * The hidden graph test (graph tools §6): runs the built-in question set ON THIS PHONE against a separate,
 * temporary database filled only with a made-up test person (assets/graph-test/device-testset.json, made by
 * scripts/make-device-testset.ts). It never opens, reads or writes the person's own records: it builds the
 * knowledge base from the bundled snapshot into its own SQLite file, and deletes that file when done (and
 * at the start, in case a run was cut short).
 *
 * Reports pass rate, recall@8, p50/p95 search time, build time and the phone model; `scale: 10` builds ten
 * times the people (each copy a different made-up person: other name, dates, values) and asks the same
 * questions of the original people (the speed run).
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import * as Device from 'expo-device';
import { Platform } from 'react-native';

import { buildKb } from '@/lib/kb/build';
import { searchKb } from '@/lib/kb/search';
import type { Bind, Sql } from '@/lib/kb/store';
import { writeKb } from '@/lib/kb/write';
import type { Snapshot } from '@/lib/graph/points';
import { devResult, generatePeople, scoreQuestion, type DevQ, type DevResult, type DevScore } from './core';

/** Its own file, never the app's database. */
export const TEMP_DB = 'sh-graph-devtest.db';

type TestSet = { version: number; today: string; people: string[]; questions: DevQ[]; snapshot: Snapshot };
let set: TestSet | null = null;
/** The bundled synthetic set (loaded only when the test screen asks for it). */
export function testSet(): TestSet {
  if (!set) set = require('../../../assets/graph-test/device-testset.json') as TestSet;
  return set;
}

export type DevPhase = 'cleaning' | 'building' | 'asking' | 'done';
export type DevProgress = { phase: DevPhase; done: number; total: number };
export type DeviceRun = DevResult & { scale: number; device: string; os: string; at: number; stopped: boolean };

type SQLiteDb = import('expo-sqlite').SQLiteDatabase;
function sqlOf(d: SQLiteDb): Sql {
  let depth = 0;
  return {
    all: (q, ...p) => d.getAllAsync(q, ...(p as Bind[] as never[])) as never,
    run: async (q, ...p) => void (await d.runAsync(q, ...(p as Bind[] as never[]))),
    exec: (q) => d.execAsync(q),
    tx: async (f) => {
      if (depth) return f();
      depth++;
      await d.execAsync('BEGIN');
      try {
        await f();
        await d.execAsync('COMMIT');
      } catch (e) {
        await d.execAsync('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        depth--;
      }
    },
  };
}

/** Delete the temporary database if it is there (a run cut short). */
export async function cleanTemp(): Promise<void> {
  if (Platform.OS === 'web') return;
  const SQLite = require('expo-sqlite') as typeof import('expo-sqlite');
  await SQLite.deleteDatabaseAsync(TEMP_DB).catch(() => {});
}

export const deviceName = () => [Device.manufacturer, Device.modelName ?? Device.modelId].filter(Boolean).join(' ') || Platform.OS;

/** Run the test set. Never throws for one question; the temp database is always deleted at the end. */
export async function runDeviceTest(o: { scale?: number; onProgress?: (p: DevProgress) => void; stop?: () => boolean } = {}): Promise<DeviceRun> {
  if (Platform.OS === 'web') throw new Error('needs the phone app');
  const scale = Math.max(1, Math.min(10, o.scale ?? 1));
  const ts = testSet();
  // 10x: nine more DIFFERENT made-up people per test person (core.ts generatePeople). The questions are asked of
  // the original people only, so the score is comparable to 1x; the database is 10x for the timings.
  const snap = (scale > 1 ? generatePeople(ts.snapshot as never, scale) : ts.snapshot) as Snapshot;
  const people = scale > 1 ? [...new Set(((snap.people ?? []) as { id: string }[]).map((p) => String(p.id)))] : ts.people;
  const SQLite = require('expo-sqlite') as typeof import('expo-sqlite');
  o.onProgress?.({ phase: 'cleaning', done: 0, total: 1 });
  await cleanTemp();
  const db = await SQLite.openDatabaseAsync(TEMP_DB);
  const sql = sqlOf(db);
  const scores: DevScore[] = [];
  const times: number[] = [];
  let buildMs = 0;
  let passages = 0;
  let stopped = false;
  try {
    const t0 = Date.now();
    for (let i = 0; i < people.length; i++) {
      o.onProgress?.({ phase: 'building', done: i, total: people.length });
      await new Promise((r) => setTimeout(r, 0));
      const kb = buildKb(snap, people[i]);
      passages += kb.passages.length;
      await writeKb(sql, kb);
    }
    buildMs = Date.now() - t0;
    for (let i = 0; i < ts.questions.length; i++) {
      if (o.stop?.()) {
        stopped = true;
        break;
      }
      o.onProgress?.({ phase: 'asking', done: i, total: ts.questions.length });
      const q = ts.questions[i];
      try {
        const t = Date.now();
        const r = await searchKb(sql, { person: q.person, question: q.q, today: ts.today, embedder: null, k: 12 });
        times.push(Date.now() - t);
        const c = q.cloudHidden ? await searchKb(sql, { person: q.person, question: q.q, today: ts.today, embedder: null, cloud: true }) : null;
        scores.push(scoreQuestion(q, { hits: r.hits, covered: r.covered, missing: r.missing, ms: r.timing.total, cloudHits: c?.hits }));
      } catch {
        scores.push({ pass: false, wanted: (q.records?.length ?? 0) + (q.passages?.length ?? 0), found: 0, why: ['error'] });
      }
      // Give the screen a moment every few questions.
      if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    await db.closeAsync().catch(() => {});
    await cleanTemp();
  }
  o.onProgress?.({ phase: 'done', done: scores.length, total: ts.questions.length });
  const qs = ts.questions.slice(0, scores.length);
  return { ...devResult(qs, scores, times, buildMs, passages), scale, device: deviceName(), os: `${Platform.OS} ${String(Platform.Version)}`, at: Date.now(), stopped };
}

/** The results as plain text, for "Copy results" (no health data: only the made-up set's question ids). */
export function resultText(runs: DeviceRun[]): string {
  const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
  return [
    `Super Health graph test (synthetic data only)`,
    ...runs.map((r) =>
      [
        `${r.scale}x on ${r.device} (${r.os}), ${new Date(r.at).toISOString()}${r.stopped ? ' (stopped)' : ''}`,
        `  pass ${r.passed}/${r.n} (${pct(r.n ? r.passed / r.n : 0)}), recall@8 ${pct(r.recall)}`,
        `  search p50 ${r.p50} ms, p95 ${r.p95} ms; build ${r.buildMs} ms, ${r.passages} passages`,
        r.failed.length ? `  failed: ${r.failed.join('; ')}` : '  failed: none',
      ].join('\n'),
    ),
  ].join('\n');
}
