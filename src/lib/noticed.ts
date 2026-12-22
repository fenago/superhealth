import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { EXPIRES_DAYS, type NoticedKind, type ProposedFact } from '@/lib/ai-summary';
import { editedConditionStatus } from '@/lib/condition-status';
import { dbAvailable } from '@/lib/db';
import type { FactKind, FactValue } from '@/lib/fact-edit';
import { learningAllowedNow, learnSourceOf } from '@/lib/learn-prefs';
import * as repo from '@/lib/repo';
import { db, type Bind } from '@/lib/repo/base';

/**
 * The "I noticed" inbox: things the app learned (from a chat, a chat summary or a photo) that wait
 * for the person's yes. Design: docs/ai-v2.md, architecture.md §6.
 *
 * - propose(): writes 'suggested' rows with source + source_ref. Nothing is ever confirmed here.
 * - A suggestion that matches anything already known (confirmed, waiting, or turned down) is skipped,
 *   so a "Not right" is never asked again. The match is loose (case, spaces, punctuation, and for
 *   medicines the drug name), on top of the repo's own exact dedupe.
 * - answer(): Yes → confirmed. Not right → rejected (kept, so it's never re-proposed). Edit → the
 *   person's words replace the AI's, then confirmed.
 */
export type NoticedTable = 'medications' | 'allergies' | 'conditions' | 'lab_results' | 'facts' | 'care_contacts' | 'loose_facts';
/** `unconfirmed`: a condition the record lists as possible (condition-status.ts), shown as "Not confirmed". */
export type NoticedItem = { table: NoticedTable; id: string; kind: NoticedKind; text: string; source: repo.Source; created_at: number; unconfirmed?: boolean };
export type ProposeFrom = {
  source: repo.Source;
  source_ref: string;
  /** The person started this themself (their own lab import): not gated by "Learn about me". */
  personInitiated?: boolean;
};

const TEXT_COL: Record<NoticedTable, string> = {
  medications: 'raw_text',
  allergies: 'substance',
  conditions: 'label',
  lab_results: "test_key || ' ' || COALESCE(value_text, '') || COALESCE(' ' || unit, '')",
  facts: 'text',
  care_contacts: 'name',
  loose_facts: 'text',
};
const TABLE_OF: Record<NoticedKind, NoticedTable> = {
  med: 'medications',
  allergy: 'allergies',
  condition: 'conditions',
  lab: 'lab_results',
  goal: 'facts',
  worry: 'facts',
  money: 'facts',
  life: 'facts',
  symptom: 'facts',
  care: 'facts',
  insurance: 'facts',
  other: 'facts',
  doctor: 'care_contacts',
  // Blood type waits as a fact ("Blood type: O+"); a yes moves it to the profile field (people.blood_type).
  blood: 'facts',
  personal: 'loose_facts',
  contact: 'care_contacts',
};

/** Lowercase letters and digits only. For medicines, the drug name (first word) is enough to match. */
export const looseKey = (kind: NoticedKind, text: string) => {
  const t = (kind === 'blood' ? text.replace(/\+/g, ' pos').replace(/-/g, ' neg') : text)
    .toLowerCase()
    .replace(/^possible:\s*/, '')
    .replace(/[^a-z0-9áéíóúñèò]+/g, ' ')
    .trim();
  if (kind === 'doctor') return t.replace(/^(dr|dra|doctor|doctora|dokt[eè])\s+/, '').split(' ').pop() ?? t;
  return kind === 'med' ? (t.split(' ')[0] ?? t) : t;
};

/** "Blood type: O+": how a blood type suggestion is written in the facts table. */
export const BLOOD_PREFIX = 'Blood type: ';
const bloodOf = (text: string) => (text.startsWith(BLOOD_PREFIX) ? text.slice(BLOOD_PREFIX.length).trim() : null);

// ---- change notifications, so badges and the inbox refresh together
let version = 0;
const subs = new Set<() => void>();
const bump = () => {
  version++;
  subs.forEach((f) => f());
};
const useVersion = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => version,
  );

async function known(personId: string, table: NoticedTable, kind: NoticedKind): Promise<Set<string>> {
  const rows = await db().getAllAsync<{ t: string }>(`SELECT ${TEXT_COL[table]} AS t FROM ${table} WHERE person_id = ? AND deleted_at IS NULL`, personId);
  const out = new Set(rows.map((r) => looseKey(kind, String(r.t ?? ''))));
  // Blood type already saved on the profile: never ask again.
  if (kind === 'blood') {
    const { getBloodType } = await import('@/lib/blood-type');
    const b = await getBloodType(personId);
    if (b && b !== 'unknown') out.add(looseKey('blood', `${BLOOD_PREFIX}${b}`));
  }
  return out;
}

/** Propose facts for the inbox. Returns the rows actually added (duplicates and turned-down ones are skipped). */
export async function propose(personId: string, facts: ProposedFact[], from: ProposeFrom): Promise<{ table: NoticedTable; id: string }[]> {
  if (!dbAvailable || !facts.length) return [];
  // "Learn about me": when this source is switched off or paused, nothing is queued.
  if (!from.personInitiated && !(await learningAllowedNow(learnSourceOf(from.source)))) return [];
  const added: { table: NoticedTable; id: string }[] = [];
  const src = { source: from.source, source_ref: from.source_ref.slice(0, 120) };
  try {
    await repo.transaction(async () => {
      for (const f of facts) {
        const table = TABLE_OF[f.kind];
        const label = f.kind === 'lab' ? `${f.test ?? ''} ${f.value ?? ''}` : f.kind === 'blood' ? `${BLOOD_PREFIX}${f.text}` : f.text;
        if ((await known(personId, table, f.kind)).has(looseKey(f.kind, label))) continue;
        let row: { id: string } | null = null;
        if (table === 'medications') row = await repo.medications.suggest(personId, { raw_text: f.text, ...src });
        else if (table === 'allergies') row = await repo.allergies.suggest(personId, { substance: f.text, ...src });
        else if (table === 'conditions') row = await repo.conditions.suggest(personId, { label: f.text, category: 'condition', ...src });
        else if (table === 'lab_results' && f.test && (f.value !== undefined || f.valueText))
          row = await repo.labResults.suggest(personId, {
            test_key: f.test,
            value: f.value ?? null,
            value_text: f.valueText ?? String(f.value),
            unit: f.unit ?? null,
            observed_on: f.date ?? null,
            name: f.name?.slice(0, 120) ?? null,
            ...src,
            // Said in words, not read from a report (schema.ts checkedValue: the channel stays in source).
            source_detail: f.kind === 'lab' && from.source !== 'photo' ? 'said' : null,
          });
        else if (table === 'care_contacts' && f.kind === 'contact') {
          const s = `${f.org ?? ''} ${f.role ?? ''}`;
          row = await repo.careContacts.suggest(personId, {
            kind: /pharmac|cvs|walgreens/i.test(s) ? 'pharmacy' : /\blab|quest|labcorp/i.test(s) ? 'lab' : /clinic|cl[ií]nica|health center/i.test(s) ? 'clinic' : 'other',
            name: f.text.slice(0, 200),
            role: 'staff',
            specialty: f.role?.slice(0, 80) || null,
            organization: f.org?.slice(0, 80) || null,
            department: f.dept?.slice(0, 80) || null,
            phone: f.phone?.slice(0, 30) || null,
            phone_ext: f.ext?.slice(0, 10) || null,
            email: f.email?.slice(0, 120) || null,
            ...src,
          });
        }
        else if (table === 'care_contacts') {
          const { roleFromText } = await import('@/lib/care-team');
          const role = roleFromText(f.role);
          row = await repo.careContacts.suggest(personId, {
            kind: role === 'pharmacist' ? 'pharmacy' : 'doctor',
            name: f.text.slice(0, 200),
            specialty: f.role?.slice(0, 80) || null,
            role,
            phone: f.phone?.slice(0, 30) || null,
            ...src,
          });
        } else if (table === 'loose_facts') {
          const { classifyLooseFact, isLooseCategory } = await import('@/lib/care-parse');
          row = await repo.looseFacts.suggest(personId, {
            text: f.text.slice(0, 300),
            category: isLooseCategory(f.category) && f.category !== 'other' ? f.category : classifyLooseFact(f.text),
            source_label: from.source === 'chat' ? 'chat' : from.source,
            ...src,
          });
        } else if (table === 'facts') {
          const days = EXPIRES_DAYS[f.kind];
          row = await repo.facts.suggest(personId, {
            kind: (f.kind === 'blood' ? 'other' : f.kind) as repo.FactKind,
            text: f.kind === 'blood' ? `${BLOOD_PREFIX}${f.text}` : f.text,
            promise: f.promise ?? null,
            expires_at: days ? Date.now() + days * 86_400_000 : null,
            ...src,
          });
        }
        if (row) added.push({ table, id: row.id });
      }
    });
  } catch (e) {
    console.warn('noticed.propose failed', e);
  }
  if (added.length) bump();
  return added;
}

const KIND_OF_TABLE: Record<Exclude<NoticedTable, 'facts'>, NoticedKind> = {
  care_contacts: 'doctor',
  loose_facts: 'personal',
  medications: 'med',
  allergies: 'allergy',
  conditions: 'condition',
  lab_results: 'lab',
};

/** Waiting suggestions, newest first. */
export async function listNoticed(personId: string, limit = 3): Promise<{ items: NoticedItem[]; total: number }> {
  if (!dbAvailable) return { items: [], total: 0 };
  const parts: string[] = [];
  const params: Bind[] = [];
  for (const table of Object.keys(TEXT_COL) as NoticedTable[]) {
    const kind = table === 'facts' ? 'kind' : table === 'care_contacts' ? "CASE WHEN role = 'staff' THEN 'contact' ELSE 'doctor' END" : `'${KIND_OF_TABLE[table]}'`;
    const text = table === 'care_contacts' ? "name || COALESCE(' (' || organization || ')', '')" : TEXT_COL[table];
    const live = table === 'facts' ? ' AND (expires_at IS NULL OR expires_at > ?)' : '';
    parts.push(
      `SELECT '${table}' AS tbl, id, ${kind} AS kind, ${text} AS text, source, created_at, ${table === 'conditions' ? "clinical_status = 'suspected'" : '0'} AS unconfirmed FROM ${table} WHERE person_id = ? AND status = 'suggested' AND deleted_at IS NULL${live}`,
    );
    params.push(personId);
    if (live) params.push(Date.now());
  }
  const rows = (
    await db().getAllAsync<{ tbl: NoticedTable; id: string; kind: NoticedKind; text: string; source: repo.Source; created_at: number; unconfirmed: number | null }>(
      `${parts.join(' UNION ALL ')} ORDER BY created_at DESC`,
      ...params,
    )
  ).map((r) => (r.tbl === 'facts' && bloodOf(r.text) ? { ...r, kind: 'blood' as NoticedKind, text: bloodOf(r.text)! } : r));
  return {
    items: rows.slice(0, limit).map((r) => ({ table: r.tbl, id: r.id, kind: r.kind, text: r.text, source: r.source, created_at: r.created_at, ...(r.unconfirmed ? { unconfirmed: true } : {}) })),
    total: rows.length,
  };
}

const REPO = {
  medications: repo.medications,
  allergies: repo.allergies,
  conditions: repo.conditions,
  lab_results: repo.labResults,
  facts: repo.facts,
  care_contacts: repo.careContacts,
  loose_facts: repo.looseFacts,
} as const;

/** The person's answer. 'edit' saves their own words and confirms. */
export async function answerNoticed(item: Pick<NoticedItem, 'table' | 'id' | 'kind'>, answer: 'yes' | 'no' | { edit: string }) {
  if (!dbAvailable) return;
  const r = REPO[item.table];
  try {
    if (answer === 'no') {
      await r.reject(item.id);
      // The graph model learns too: a "Check these" link it suggested for this record counts as a No.
      notRightToModel(item.table, item.id);
    } else {
      if (typeof answer === 'object') {
        const t = answer.edit.trim().slice(0, 200);
        if (t) {
          if (item.table === 'medications') await repo.medications.update(item.id, { raw_text: t, rxcui: null, display: null });
          else if (item.table === 'allergies') await repo.allergies.update(item.id, { substance: t });
          else if (item.table === 'conditions') await repo.conditions.update(item.id, { label: t });
          else if (item.table === 'care_contacts') await repo.careContacts.update(item.id, { name: t.replace(/\s*\([^)]*\)\s*$/, '') || t });
          else if (item.table === 'loose_facts') await repo.looseFacts.update(item.id, { text: t });
          else if (item.table === 'facts') await repo.facts.update(item.id, { text: item.kind === 'blood' ? `${BLOOD_PREFIX}${t}` : t });
          else if (item.table === 'lab_results') {
            const n = parseFloat(t.replace(/^[a-z0-9]+\s+/i, '').replace(',', '.'));
            if (Number.isFinite(n)) await repo.labResults.update(item.id, { value: n, value_text: String(n) });
          }
        }
      }
      await r.confirm(item.id);
      if (item.kind === 'blood') {
        // The yes moves it to the profile field; the fact row stays (confirmed) so it is never asked again.
        const { parseBloodType, setBloodType } = await import('@/lib/blood-type');
        const row = await repo.facts.get(item.id);
        const b = parseBloodType(`blood type ${bloodOf(row?.text ?? '') ?? ''}`);
        if (b) await setBloodType(row?.person_id ?? 'me', b);
      }
      if (item.table === 'care_contacts') {
        // Add the map and search links now; the doctor page offers the "Is this your doctor?" lookup.
        const row = await repo.careContacts.get(item.id);
        if (row) {
          const { doctorLinks } = await import('@/lib/care-team');
          const links = doctorLinks({ name: row.name, practice: row.practice ?? '', address: row.address ?? '', npi: row.npi ?? '', specialty: row.specialty ?? '' });
          await repo.careContacts.update(item.id, { links: JSON.stringify(links), maps_url: links[0]?.url ?? null });
        }
      }
    }
  } finally {
    bump();
    const { refreshMemory } = await import('@/lib/memory');
    refreshMemory().catch(() => {});
  }
}

/** "Not right" → the graph model (health-graph/learn.ts notRightForModel), in the background; never blocks the answer. */
function notRightToModel(table: NoticedTable, id: string) {
  void (async () => {
    const [row] = await db().getAllAsync<{ person_id: string }>(`SELECT person_id FROM ${table} WHERE id = ?`, id);
    if (!row?.person_id) return;
    const { notRightForModel } = await import('@/lib/health-graph/learn');
    await notRightForModel(row.person_id, `${table}:${id}`);
  })().catch(() => {});
}

/**
 * For other features (lab report import, chats): suggest a blood type for the person to confirm.
 * `value` is anything parseBloodType understands ("O+", "O positive", "ABO: O Rh: Pos").
 */
export async function proposeBloodType(personId: string, value: string, from: ProposeFrom) {
  const { parseBloodType } = await import('@/lib/blood-type');
  const b = parseBloodType(/blood|abo|rh/i.test(value) ? value : `blood type ${value}`);
  if (!b) return [];
  return propose(personId, [{ kind: 'blood', text: b }], from);
}

/** Remove suggestions the person has just saved another way (for example from the pill-photo screen). */
export async function dropNoticed(rows: { table: NoticedTable; id: string }[]) {
  if (!dbAvailable || !rows.length) return;
  for (const x of rows) await REPO[x.table].forget(x.id).catch(() => {});
  bump();
}

/** The inbox for one person: up to `limit` items and the total waiting. */
export function useNoticed(personId: string, limit = 3) {
  const v = useVersion();
  const [state, setState] = useState<{ items: NoticedItem[]; total: number }>({ items: [], total: 0 });
  const refresh = useCallback(() => {
    listNoticed(personId, limit)
      .then(setState)
      .catch(() => setState({ items: [], total: 0 }));
  }, [personId, limit]);
  useEffect(refresh, [refresh, v]);
  return { ...state, refresh };
}

/* ---------------- structured edit (FactEditor) ---------------- */

/** Which fact editor a suggestion opens. */
export function noticedFactKind(kind: NoticedKind): FactKind {
  switch (kind) {
    case 'med':
      return 'medicine';
    case 'allergy':
    case 'condition':
    case 'lab':
    case 'blood':
      return kind;
    case 'doctor':
    case 'contact':
      return 'contact';
    case 'care':
      return 'appointment';
    default:
      return 'fact';
  }
}

type AnyRow = Record<string, unknown>;
const s = (x: unknown) => (x == null ? '' : String(x));

/** The saved values of a suggestion (or a saved row), for the editor. */
export async function noticedValue(item: Pick<NoticedItem, 'table' | 'id' | 'kind' | 'text'>): Promise<FactValue> {
  const r = ((await REPO[item.table].get(item.id).catch(() => null)) ?? {}) as AnyRow;
  switch (noticedFactKind(item.kind)) {
    case 'medicine':
      return { name: s(r.display ?? r.raw_text), dose: s(r.strength), often: s(r.dose_text), times: '' };
    case 'allergy':
      return { name: s(r.substance), reaction: s(r.reaction), severity: s(r.severity) === 'unknown' ? '' : s(r.severity) };
    case 'condition':
      return { name: s(r.label), since: s(r.since), resolved: r.clinical_status === 'resolved' ? '1' : '' };
    case 'lab': {
      const n = r.value != null && Number.isFinite(Number(r.value));
      return { testId: s(r.catalog_id), name: s(r.name) || s(r.test_key).replace(/^(said|x):/, ''), value: n ? s(r.value) : '', qual: n ? '' : s(r.value_text), unit: s(r.unit), date: s(r.observed_on) };
    }
    case 'contact':
      return { name: s(r.name), role: s(r.specialty), org: s(r.organization ?? r.practice), phone: s(r.phone), ext: s(r.phone_ext), email: s(r.email) };
    case 'blood':
      return { blood: bloodOf(s(r.text)) ?? item.text };
    case 'appointment':
      return { name: s(r.text), date: '', time: '' };
    default:
      return { text: s(r.text), category: s(r.category) || 'other' };
  }
}

/**
 * Save the person's fix to a suggestion or a saved row, field by field. What the source said stays
 * in provenance (extractor 'edited-by-person'); the old values go to field history. `confirm`
 * also says yes to a suggestion (the inbox Edit).
 */
export async function saveFactEdit(item: Pick<NoticedItem, 'table' | 'id' | 'kind'>, v: FactValue, opts: { confirm?: boolean; quote?: string } = {}) {
  if (!dbAvailable) return;
  const tr = (k: string) => (v[k] ?? '').trim();
  const before = ((await REPO[item.table].get(item.id).catch(() => null)) ?? {}) as AnyRow;
  const kind = noticedFactKind(item.kind);
  try {
    switch (kind) {
      case 'medicine':
        await repo.medications.update(item.id, { raw_text: [tr('name'), tr('dose')].filter(Boolean).join(' '), display: null, rxcui: null, strength: tr('dose') || null, dose_text: [tr('often'), tr('times')].filter(Boolean).join(', ') || null }, 'user');
        break;
      case 'allergy': {
        const sev = tr('severity');
        await repo.allergies.update(item.id, { substance: tr('name'), reaction: tr('reaction') || null, severity: sev === 'mild' || sev === 'moderate' || sev === 'severe' ? sev : null }, 'user');
        break;
      }
      case 'condition':
        await repo.conditions.update(item.id, { label: tr('name'), since: tr('since') || null, clinical_status: editedConditionStatus(before.clinical_status as string | null, !!tr('resolved')) }, 'user');
        break;
      case 'lab': {
        const { labKeyOrSlug } = await import('@/lib/lab-name');
        const { testById } = await import('@/data/lab-catalog');
        const t = testById(tr('testId'));
        const num = parseFloat(tr('value').replace(',', '.'));
        const key = t?.engine && t.specimen === 'blood' ? t.engine : labKeyOrSlug(t?.name ?? tr('name'));
        await repo.labResults.update(
          item.id,
          { test_key: key, name: (t?.name ?? tr('name')).slice(0, 120), catalog_id: t?.id ?? null, value: Number.isFinite(num) ? num : null, value_text: tr('value') || tr('qual'), unit: tr('unit') || null, observed_on: tr('date') || null },
          'user',
        );
        break;
      }
      case 'contact':
        await repo.careContacts.update(item.id, { name: tr('name'), specialty: tr('role') || null, organization: tr('org') || null, phone: tr('phone') || null, phone_ext: tr('ext') || null, email: tr('email') || null }, 'user');
        break;
      case 'blood':
        if (item.table === 'facts') await repo.facts.update(item.id, { text: `${BLOOD_PREFIX}${tr('blood')}` }, 'user');
        break;
      case 'appointment':
        await REPO[item.table].update(item.id, { text: [tr('name'), tr('date'), tr('time')].filter(Boolean).join(' ') } as never, 'user');
        break;
      default:
        if (item.table === 'loose_facts') {
          const { isLooseCategory } = await import('@/lib/care-parse');
          await repo.looseFacts.update(item.id, { text: tr('text'), ...(isLooseCategory(tr('category')) ? { category: tr('category') } : {}) }, 'user');
        } else await REPO[item.table].update(item.id, { text: tr('text') } as never, 'user');
    }
    const { writeProvenance } = await import('@/lib/repo/base');
    await writeProvenance({
      personId: String(before.person_id ?? 'me'),
      table: item.table,
      entityId: item.id,
      sourceRef: (before.source_ref as string | null) ?? null,
      source: 'typed',
      status: 'confirmed',
      quote: opts.quote ?? null,
      extractor: 'edited-by-person',
    });
  } catch (e) {
    console.warn('saveFactEdit', e);
  }
  if (opts.confirm) await answerNoticed(item, 'yes');
  else bump();
}

/* ---------------- "Review what I've learned" ---------------- */

export type LearnedItem = NoticedItem & { status: string; source_ref: string | null; source_detail: string | null };

/**
 * Everything the app learned for a person (not typed by them, not imported from a lab report), with
 * where it came from and when: waiting suggestions and the ones they said yes to. Newest first.
 */
export async function listLearned(personId: string, limit = 300): Promise<LearnedItem[]> {
  if (!dbAvailable) return [];
  const parts: string[] = [];
  const params: Bind[] = [];
  for (const table of Object.keys(TEXT_COL) as NoticedTable[]) {
    const kind = table === 'facts' ? 'kind' : table === 'care_contacts' ? "CASE WHEN role = 'staff' THEN 'contact' ELSE 'doctor' END" : `'${KIND_OF_TABLE[table]}'`;
    const text = table === 'care_contacts' ? "name || COALESCE(' (' || organization || ')', '')" : TEXT_COL[table];
    parts.push(
      `SELECT '${table}' AS tbl, id, ${kind} AS kind, ${text} AS text, source, source_ref, source_detail, status, created_at FROM ${table}
        WHERE person_id = ? AND deleted_at IS NULL AND status IN ('suggested', 'confirmed') AND source IN ('chat', 'photo', 'interview', 'ai', 'barcode')
          AND COALESCE(source_ref, '') NOT LIKE 'report:%'`,
    );
    params.push(personId);
  }
  const rows = await db().getAllAsync<{ tbl: NoticedTable; id: string; kind: NoticedKind; text: string; source: repo.Source; source_ref: string | null; source_detail: string | null; status: string; created_at: number }>(
    `${parts.join(' UNION ALL ')} ORDER BY created_at DESC LIMIT ?`,
    ...params,
    limit,
  );
  return rows.map((r) => {
    const b = r.tbl === 'facts' ? bloodOf(r.text) : null;
    return { table: r.tbl, id: r.id, kind: b ? 'blood' : r.kind, text: b ?? r.text, source: r.source, created_at: r.created_at, status: r.status, source_ref: r.source_ref, source_detail: r.source_detail };
  });
}

/** Soft delete (kept 7 days, so Undo works); restore brings it back. */
export async function removeLearned(item: Pick<NoticedItem, 'table' | 'id'>) {
  if (!dbAvailable) return;
  await REPO[item.table].remove(item.id);
  bump();
}
export async function restoreLearned(item: Pick<NoticedItem, 'table' | 'id'>) {
  if (!dbAvailable) return;
  await REPO[item.table].restore(item.id);
  bump();
}
/** Re-render on any inbox or learned-list change. */
export const useNoticedVersion = useVersion;
