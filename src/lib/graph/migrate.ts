/**
 * Version 2 start-up for the health graph (docs/architecture/graph-core.md §9):
 * 1. Move each person's v1 Deep memory blob (kv 'hsl-graph-<id>') into the database: every note
 *    becomes a document, linked by "mentions" to the rows it named. The blob is deleted only after
 *    its notes are written.
 * 2. Bring the search index up to date for everyone, if EmbeddingGemma 2 is already on the phone.
 * Runs after start-up, in the background, never blocking the first screen.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import AsyncStorage from '@/lib/store';
import { aiReady, aiState, usingCloud } from '@/lib/ai';
import { embedderDownloaded, embedderSupported } from '@/lib/graph/device-embedder';
import { matchPoint } from '@/lib/graph/builder';
import { addLink, loadGraph, refreshIndex } from '@/lib/graph/store';
import { documents, people } from '@/lib/repo';
import { onDataChanged } from '@/lib/repo/base';
import { activeId } from '@/lib/people';

type V1 = { nodes?: { id: string; type: string; name: string }[]; chunks?: { t: number; source: string; title: string; text: string; nodes: string[] }[] };

export async function migrateV1Graph(personId: string): Promise<number> {
  const key = `hsl-graph-${personId}`;
  const raw = await AsyncStorage.getItem(key).catch(() => null);
  if (!raw) return 0;
  let old: V1 = {};
  try {
    old = JSON.parse(raw);
  } catch {
    await AsyncStorage.removeItem(key);
    return 0;
  }
  const g = await loadGraph(personId, false);
  const byId = new Map((old.nodes ?? []).map((n) => [n.id, n]));
  let n = 0;
  for (const c of old.chunks ?? []) {
    if (!c?.text?.trim()) continue;
    const doc = await documents.add(personId, {
      kind: 'other',
      subkind: 'note',
      file_path: '',
      keep_file: 0,
      extracted_text: c.text,
      title: c.title || c.source,
      origin: 'chat',
      source: 'migrated',
      source_detail: c.source,
      received_at: c.t,
    } as any);
    for (const id of c.nodes ?? []) {
      const node = byId.get(id);
      const m = node && (await matchPoint(g, node.type, node.name));
      if (m) await addLink(personId, `documents:${doc.id}`, 'mentions', m.point.ref, 'migrated', { confidence: m.score });
    }
    n++;
  }
  await AsyncStorage.removeItem(key);
  return n;
}

async function onWifi(): Promise<boolean> {
  try {
    const N = require('expo-network') as typeof import('expo-network');
    const s = await N.getNetworkStateAsync();
    return s.isConnected !== false && (s.type === N.NetworkStateType.WIFI || s.type === N.NetworkStateType.ETHERNET);
  } catch {
    return false;
  }
}

/**
 * After any save (a photo read, a scan, a note, a typed medicine), index what is new within seconds,
 * for whoever is active. Only when EmbeddingGemma 2 is already on the phone; never downloads.
 * The index's own writes don't start another round.
 */
let indexing = false;
function watchSaves() {
  onDataChanged(() => {
    if (indexing) return;
    if (!embedderSupported()) return;
    (async () => {
      if ((await AsyncStorage.getItem('hsl-graph-vectors').catch(() => null)) === '0') return;
      if (!(await embedderDownloaded())) return;
      indexing = true;
      try {
        await refreshIndex(activeId());
      } finally {
        // Let the index's own writes settle before listening again.
        setTimeout(() => (indexing = false), 5000);
      }
    })().catch((e) => {
      indexing = false;
      console.warn('graph index', e);
    });
  });
}

export async function graphAtStartup(): Promise<void> {
  watchSaves();
  const everyone = await people.list().catch(() => []);
  // Search by meaning is on by default: once Gemma is set up on the phone, fetch EmbeddingGemma 2
  // (about 490 MB) the first time the phone is on Wi-Fi. Never on cellular data.
  const off = (await AsyncStorage.getItem('hsl-graph-vectors').catch(() => null)) === '0';
  const download = !off && embedderSupported() && aiReady(aiState()) && !usingCloud(aiState()) && !(await embedderDownloaded()) && (await onWifi());
  for (const p of everyone) {
    await migrateV1Graph(p.id).catch((e) => console.warn('graph migrate', e));
    if (!off) await refreshIndex(p.id, { download }).catch((e) => console.warn('graph index', e));
  }
}
