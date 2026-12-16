/**
 * The builder (docs/architecture/graph-core.md §7): the shared last step after every input.
 * - matchPoint: a name to the person's existing point, by name first, then by meaning.
 * - suggestSameAs: duplicates (two rows for one doctor or one medicine) become suggested "same as" links.
 * - ingestNote: a note with no extractor of its own (a visit transcript, a translated conversation,
 *   a Magic Snap result) is saved as a document, linked by "mentions" to what it names, and indexed.
 * Everything it adds is suggested until the person confirms. Health links are never made here.
 */
import { aiReady, aiState, parseJSON, runAI, usingCloud } from '@/lib/ai';
import { ANY_INPUT_LANGUAGE } from '@/lib/ai-language';
import { cloudAllows } from '@/lib/consent';
import { isSensitiveName } from '@/lib/sensitive';
import { hideSensitiveFor } from '@/lib/sensitive-cloud';
import { nameWords } from '@/lib/graph/links';
import type { Point } from '@/lib/graph/points';
import { addLink, loadGraph, refreshIndex, type Graph } from '@/lib/graph/store';
import { dot, fit, queryText } from '@/lib/graph/vectors';
import { documents, looseFacts } from '@/lib/repo';

/** Similarity at or above which two names are the same thing; between ASK and SAME, ask the person. */
export const SAME = 0.88;
export const ASK = 0.75;

const KIND_GROUPS: Record<string, Point['kind'][]> = {
  doctor: ['doctor', 'clinic', 'lab', 'pharmacy'],
  place: ['clinic', 'pharmacy', 'lab', 'doctor'],
  medicine: ['medicine', 'supplement'],
  condition: ['condition', 'symptom'],
  symptom: ['symptom', 'condition'],
  lab: ['lab_result'],
  test: ['lab_result', 'order'],
  bill: ['bill'],
  insurance: ['coverage'],
  visit: ['visit', 'visit_summary'],
};

/** The person's point a name refers to, with how sure we are (1 = same name words). */
export async function matchPoint(g: Graph, type: string, name: string): Promise<{ point: Point; score: number } | null> {
  const kinds = KIND_GROUPS[type];
  const pool = g.points.filter((p) => !kinds || kinds.includes(p.kind));
  const ws = nameWords(name).filter((w) => w.length >= 3);
  if (ws.length) {
    const byName = pool.find((p) => {
      const pw = new Set(nameWords(p.label));
      return ws.every((w) => pw.has(w));
    });
    if (byName) return { point: byName, score: 1 };
  }
  if (!g.index || !g.embedder) return null;
  const [v] = await g.embedder.embed([queryText(name)]);
  const allowed = new Set(pool.map((p) => p.ref));
  const [hit] = g.index.search(fit(v, g.embedder.dim), 1, ASK, (r) => allowed.has(r));
  const point = hit && g.points.find((p) => p.ref === hit.ref);
  return point ? { point, score: hit.score } : null;
}

/** Suggest "same as" links between duplicate doctors, places and medicines. Returns how many. */
export async function suggestSameAs(g: Graph): Promise<number> {
  if (!g.index) return 0;
  const known = new Set(g.edges.filter((e) => e.rel === 'same as').map((e) => [e.a, e.b].sort().join('|')));
  let n = 0;
  for (const group of [['doctor', 'clinic', 'pharmacy', 'lab'], ['medicine', 'supplement']]) {
    const ps = g.points.filter((p) => group.includes(p.kind));
    for (let i = 0; i < ps.length; i++)
      for (let j = i + 1; j < ps.length; j++) {
        const a = (g.index as any).vecs.get(ps[i].ref);
        const b = (g.index as any).vecs.get(ps[j].ref);
        if (!a || !b || known.has([ps[i].ref, ps[j].ref].sort().join('|'))) continue;
        const s = dot(a, b);
        if (s >= SAME) {
          await addLink(g.personId, ps[j].ref, 'same as', ps[i].ref, 'builder', { confidence: s });
          n++;
        }
      }
  }
  return n;
}

const EXTRACT = `Read the note below about one person's health. List the things it names.
${ANY_INPUT_LANGUAGE}
Reply with ONLY JSON: {"things":[{"type":"doctor|place|medicine|condition|symptom|lab|test|bill|insurance|visit","name":"short name"}]}
At most 15. Only what the note actually says. Never include ID numbers.`;

let queue: Promise<unknown> = Promise.resolve();

/**
 * Save a note into the graph: a document row (with its text), "mentions" links to the person's
 * points it names, and a suggested note for anything new. Runs in the background, one at a time.
 */
export function ingestNote(personId: string, text: string, source: string, title = ''): Promise<string | null> {
  const body = String(text ?? '').trim();
  if (!body) return Promise.resolve(null);
  const job = queue.then(async () => {
    const doc = await documents.add(personId, {
      kind: 'other',
      subkind: 'note',
      file_path: '',
      keep_file: 0,
      extracted_text: body.slice(0, 20000),
      title: title || source,
      origin: 'chat',
      source: 'ai',
      source_detail: source,
    } as any);
    const ref = `documents:${doc.id}`;
    const cloud = usingCloud(aiState());
    // A note naming a private test or medicine is not read by a cloud AI (own key) unless the person allowed it (sensitive-cloud.ts).
    const privateNote = hideSensitiveFor(cloud) && body.split('\n').some((l) => isSensitiveName(l));
    if (aiReady(aiState()) && (!cloud || cloudAllows('notes')) && !privateNote) {
      const raw = await runAI([{ type: 'text', text: `${EXTRACT}\n\nNote (${source}):\n${body.slice(0, 4000)}` }], undefined, undefined, undefined, { tools: false, background: true }).catch(() => '');
      const x = parseJSON<{ things?: { type: string; name: string }[] }>(raw);
      const g = await loadGraph(personId);
      for (const t of (x?.things ?? []).slice(0, 15)) {
        if (!t?.name) continue;
        const m = await matchPoint(g, t.type, t.name);
        if (m) await addLink(personId, ref, 'mentions', m.point.ref, 'builder', { confidence: m.score });
        else if (['medicine', 'condition', 'doctor', 'test'].includes(t.type))
          await looseFacts.add(personId, { text: `${t.name} (${t.type}, from ${title || source})`, status: 'suggested', source: 'ai', source_ref: ref } as any);
      }
    }
    refreshIndex(personId).catch(() => {});
    return doc.id;
  });
  queue = job.catch(() => null);
  return job;
}
