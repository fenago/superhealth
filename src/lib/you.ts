/* eslint-disable @typescript-eslint/no-require-imports */
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";

import { dbAvailable } from "@/lib/db";
import { peopleReady } from "@/lib/people";
import { cleanInsuranceConditions, isInsuranceCode, saveForm, setUnderinsured, type FormState } from "@/lib/profile";
import * as repo from "@/lib/repo";
import type { Source, Status } from "@/lib/repo";
import type { DedupeTable } from "@/lib/repo/dedupe";
import { photoUri } from "@/lib/repo/photos";
import { categoryOf, FORM_CHECKS } from "@/lib/repo/schema";
import AsyncStorage from "@/lib/store";

/**
 * The You tab's view of one person's record (architecture.md §2, §6). Every write here is ONE row:
 * add, edit a field, delete (undoable), restore, confirm or reject a suggestion. Nothing saves a
 * whole form, so a screen holding an old copy can never delete rows added elsewhere (the
 * out-of-date-form race: the health form used to rewrite the medicine list on every keystroke and
 * soft-deleted anything it didn't know about, such as a medicine just added by the pill scanner).
 *
 * Phones read and write the v2 tables through src/lib/repo. The web preview has no database, so it
 * keeps the same rows in one local JSON blob (good enough to walk the screens).
 */
export type YouKind =
  | "meds"
  | "conditions"
  | "allergies"
  | "labs"
  | "contacts"
  | "documents"
  | "notes";
export const YOU_KINDS: YouKind[] = [
  "meds",
  "conditions",
  "allergies",
  "labs",
  "contacts",
  "documents",
  "notes",
];
export const isYouKind = (k: string): k is YouKind =>
  (YOU_KINDS as string[]).includes(k);

export type ContactKind = repo.CareContactRow["kind"];
export const CONTACT_KINDS: ContactKind[] = [
  "doctor",
  "clinic",
  "pharmacy",
  "lab",
  "emergency",
  "other",
];

/** One editable field of a row. `key` is the column name. */
export type FieldSpec = {
  key: string;
  required?: boolean;
  numeric?: boolean;
  multiline?: boolean;
};
export const FIELDS: Record<YouKind, FieldSpec[]> = {
  meds: [{ key: "raw_text", required: true }, { key: "dose_text" }],
  conditions: [{ key: "label", required: true }, { key: "since" }],
  allergies: [{ key: "substance", required: true }, { key: "reaction" }],
  labs: [
    { key: "test_key", required: true },
    { key: "value_text", required: true },
    { key: "unit" },
    { key: "observed_on" },
  ],
  contacts: [
    { key: "name", required: true },
    { key: "phone" },
    { key: "notes", multiline: true },
  ],
  documents: [],
  notes: [{ key: "text", required: true, multiline: true }],
};

export type YouRow = {
  id: string;
  kind: YouKind;
  title: string;
  sub: string | null;
  source: Source;
  sourceRef: string | null;
  status: Status;
  createdAt: number;
  /** Raw column values, for the edit form. */
  values: Record<string, string>;
  /** Contact type, for care contacts. */
  contactKind?: ContactKind;
  /** Every row folded into this one (duplicates of the same medicine, condition or allergy). */
  ids: string[];
  /** Where it came from, first source first (typed, photo, chat…). */
  sources: Source[];
  /** A photo to show next to it (pill bottle, the scanned page), as a file:// URI. */
  thumb: string | null;
  /** For notes: goal, worry, insurance… */
  factKind?: string;
  /** Picked from a list of choices (a ticked box), so "You chose it" rather than "You typed it". */
  chosen?: boolean;
};

/** What the You header needs about the person themself. */
export type YouPerson = { insurance: string | null; lang: string | null };

export type YouData = Record<YouKind, YouRow[]> & {
  pending: YouRow[];
  person: YouPerson | null;
};
const EMPTY: YouData = {
  person: null,
  meds: [],
  conditions: [],
  allergies: [],
  labs: [],
  contacts: [],
  documents: [],
  notes: [],
  pending: [],
};

type AnyRow = {
  id: string;
  source: Source;
  source_ref: string | null;
  created_at: number;
  status?: Status;
  deleted_at?: number | null;
} & Record<string, unknown>;
const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

function toRow(kind: YouKind, r: AnyRow): YouRow {
  const values: Record<string, string> = {};
  for (const f of FIELDS[kind]) values[f.key] = str(r[f.key]);
  let title = "";
  let sub: string | null = null;
  switch (kind) {
    case "meds":
      // Shown with a capital first letter ("rosuvastatin" → "Rosuvastatin"); the stored text is unchanged.
      title = capFirst(str(r.display) || str(r.raw_text));
      sub =
        str(r.dose_text) ||
        (r.display && r.display !== r.raw_text ? str(r.raw_text) : null);
      break;
    case "conditions":
      title = str(r.label);
      sub = str(r.since) || null;
      break;
    case "allergies":
      title = str(r.substance);
      sub = str(r.reaction) || null;
      break;
    case "labs":
      title = str(r.name) || str(r.test_key);
      sub =
        [str(r.value_text) || str(r.value), str(r.unit), str(r.observed_on)]
          .filter(Boolean)
          .join(" · ") || null;
      break;
    case "contacts":
      title = str(r.name);
      sub = [str(r.phone), str(r.notes)].filter(Boolean).join(" · ") || null;
      break;
    case "documents":
      title = str(r.kind);
      sub = str(r.extracted_text).slice(0, 80) || null;
      break;
    case "notes":
      title = str(r.text);
      sub = null;
      break;
  }
  return {
    id: r.id,
    kind,
    title,
    sub,
    source: r.source,
    sourceRef: r.source_ref,
    status: r.status ?? "confirmed",
    createdAt: r.created_at,
    values,
    contactKind: kind === "contacts" ? (r.kind as ContactKind) : undefined,
    ids: [r.id],
    sources: [r.source],
    thumb: null,
    factKind: kind === "notes" ? str(r.kind) : undefined,
    // A ticked box (it has a form code) was tapped, not typed.
    chosen: kind === "conditions" && !!r.code,
  };
}

const DEDUPE: Partial<Record<YouKind, DedupeTable>> = {
  meds: "medications",
  conditions: "conditions",
  allergies: "allergies",
};

/**
 * Rows of one kind as the person should see them: one row per real thing. Duplicates (same
 * medicine typed and photographed) fold into the kept row, which lists every source. A waiting
 * suggestion for something already confirmed is not shown again.
 */
function present(
  kind: YouKind,
  rows: AnyRow[],
  prov: Map<string, Source[]>,
  docs: AnyRow[],
): { confirmed: YouRow[]; pending: YouRow[] } {
  const table = DEDUPE[kind];
  const groups = table
    ? repo.groupSame(table, rows as never[]).map((g) => g as AnyRow[])
    : rows.map((r) => [r]);
  const confirmed: YouRow[] = [];
  const pending: YouRow[] = [];
  for (const g of groups) {
    const keep = g[0];
    const row = toRow(kind, keep);
    row.ids = g.map((r) => r.id);
    const tname = table ?? "";
    row.sources = [
      ...new Set(
        g.flatMap((r) => [r.source, ...(prov.get(`${tname}:${r.id}`) ?? [])]),
      ),
    ];
    if (kind === "documents") row.thumb = photoUri(keep as never);
    if (kind === "meds") {
      const keys = new Set(
        g.flatMap((r) => [repo.medKey(r.raw_text), repo.medKey(r.display)]),
      );
      keys.delete("");
      const doc = docs.find(
        (d) =>
          d.kind === "pill_bottle" &&
          typeof d.source_ref === "string" &&
          keys.has(d.source_ref.replace(/^med:/, "")),
      );
      row.thumb = doc ? photoUri(doc as never) : null;
      if (doc && !row.sources.includes("photo")) row.sources.push("photo");
    }
    if (g.some((r) => (r.status ?? "confirmed") === "confirmed")) {
      row.status = "confirmed";
      confirmed.push(row);
    } else pending.push(row);
  }
  return { confirmed, pending };
}

/* ---------------- phone: the v2 repositories ---------------- */

const REPOS = {
  meds: repo.medications,
  conditions: repo.conditions,
  allergies: repo.allergies,
  labs: repo.labResults,
  contacts: repo.careContacts,
  documents: repo.documents,
  notes: repo.facts,
} as const;
const HAS_STATUS: Record<YouKind, boolean> = {
  meds: true,
  conditions: true,
  allergies: true,
  labs: true,
  contacts: true,
  documents: false,
  notes: true,
};

type GenericRepo = {
  list: (pid: string, o?: repo.ListOptions) => Promise<AnyRow[]>;
  add: (pid: string, input: Record<string, unknown>) => Promise<unknown>;
  update: (id: string, patch: Record<string, unknown>) => Promise<void>;
  remove: (id: string) => Promise<void>;
  restore: (id: string) => Promise<void>;
  forget: (id: string) => Promise<void>;
  confirm?: (id: string) => Promise<void>;
  reject?: (id: string) => Promise<void>;
};
const R = (k: YouKind) => REPOS[k] as unknown as GenericRepo;

/* ---------------- web preview: one local blob ---------------- */

const WEB_KEY = "hsl-you-web-v1";
type WebRow = AnyRow & {
  person_id: string;
  deleted_at: number | null;
  status: Status;
  updated_at: number;
};
let web: Record<string, WebRow[]> | null = null;
async function webLoad() {
  if (web) return web;
  try {
    web = JSON.parse((await AsyncStorage.getItem(WEB_KEY)) || "{}");
  } catch {
    web = {};
  }
  return web!;
}
const webSave = () =>
  AsyncStorage.setItem(WEB_KEY, JSON.stringify(web ?? {})).catch(() => {});
const webId = () =>
  `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
async function webFind(kind: YouKind, id: string) {
  const w = await webLoad();
  return (w[kind] ?? []).find((r) => r.id === id);
}

/* ---------------- change notices ---------------- */

const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
let dbListener: { remove: () => void } | null = null;
function subscribe(f: () => void) {
  subs.add(f);
  if (dbAvailable && !dbListener) {
    try {
      const SQLite = require("expo-sqlite") as typeof import("expo-sqlite");
      const watched = new Set([
        "medications",
        "conditions",
        "allergies",
        "lab_results",
        "care_contacts",
        "documents",
        "facts",
        "people",
      ]);
      let timer: ReturnType<typeof setTimeout> | null = null;
      // Writes from anywhere in the app (pill scanner, interview, chat) refresh the You tab. Debounced.
      dbListener = SQLite.addDatabaseChangeListener((e) => {
        if (!watched.has(e.tableName)) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(emit, 120);
      });
    } catch {
      dbListener = null;
    }
  }
  return () => {
    subs.delete(f);
  };
}

/* ---------------- reads ---------------- */

export async function loadYou(personId: string): Promise<YouData> {
  const out: YouData = { ...EMPTY, pending: [] };
  if (!dbAvailable) {
    const w = await webLoad();
    for (const k of YOU_KINDS) {
      const rows = (w[k] ?? []).filter(
        (r) =>
          r.person_id === personId && !r.deleted_at && r.status !== "rejected",
      );
      const p = present(k, rows, new Map(), []);
      out[k] = p.confirmed;
      out.pending.push(...p.pending);
    }
    return out;
  }
  // One-time cleanup of duplicates saved by older versions (no-op after the first run).
  await repo.mergeDuplicates(personId).catch((e) => console.warn("dedupe", e));
  // One-time: insurance answers saved as conditions by older versions move to coverage.
  await cleanInsuranceConditions(personId);
  const [prov, docs, person] = await Promise.all([
    repo.provenanceMap().catch(() => new Map<string, Source[]>()),
    repo.documents.list(personId) as unknown as Promise<AnyRow[]>,
    repo.people.get(personId).catch(() => null),
  ]);
  out.person = person
    ? { insurance: person.insurance, lang: person.lang }
    : null;
  await Promise.all(
    YOU_KINDS.map(async (k) => {
      const rows =
        k === "documents"
          ? docs
          : await R(k).list(
              personId,
              HAS_STATUS[k] ? { status: ["confirmed", "suggested"] } : {},
            );
      const p = present(k, rows, prov, docs);
      out[k] = p.confirmed;
      out.pending.push(...p.pending);
    }),
  );
  out.pending.sort((a, b) => b.createdAt - a.createdAt);
  return out;
}

/** The newest things in the record, across every part, for the "Recently added" strip. */
export function recentRows(d: YouData, n = 3): YouRow[] {
  return YOU_KINDS.flatMap((k) => d[k])
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, n);
}

/**
 * How much of the basics the app knows, 0–1, and which basics are still missing. The same six
 * things "Tell me about you" asks about.
 */
export type Basic =
  | "meds"
  | "conditions"
  | "allergies"
  | "doctor"
  | "insurance"
  | "language";
export function completeness(d: YouData): { score: number; missing: Basic[] } {
  const has: Record<Basic, boolean> = {
    meds: d.meds.length > 0,
    conditions: d.conditions.length > 0,
    allergies: d.allergies.length > 0,
    doctor: d.contacts.some(
      (c) => c.contactKind !== "emergency" && c.contactKind !== "pharmacy",
    ),
    insurance:
      !!d.person?.insurance || d.notes.some((n) => n.factKind === "insurance"),
    language:
      !!d.person?.lang || d.notes.some((n) => n.sourceRef === "tell:language"),
  };
  const all = Object.keys(has) as Basic[];
  const missing = all.filter((k) => !has[k]);
  return { score: (all.length - missing.length) / all.length, missing };
}

/** One person's record, kept fresh: reloads on focus, on any write from this module and on database changes. */
export function useYou(personId: string) {
  const [data, setData] = useState<YouData | null>(null);
  const reload = useCallback(() => {
    let live = true;
    peopleReady
      .then(() => loadYou(personId))
      .then((d) => live && setData(d))
      .catch((e) => {
        console.warn("loadYou failed", e);
        if (live) setData(EMPTY);
      });
    return () => {
      live = false;
    };
  }, [personId]);
  useFocusEffect(reload);
  useEffect(() => subscribe(() => void reload()), [reload]);
  return { data, reload };
}

/** How many suggestions wait in "Things I learned" (for the You tab badge). */
export function usePendingCount(personId: string): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    const run = () => {
      const p = dbAvailable
        ? peopleReady.then(() => repo.pendingSuggestions(personId))
        : loadYou(personId).then((d) => d.pending.length);
      p.then((x) => live && setN(x)).catch(() => {});
    };
    run();
    const off = subscribe(run);
    return () => {
      live = false;
      off();
    };
  }, [personId]);
  return n;
}

/* ---------------- row-level writes ---------------- */

/** Turn edit-form text into column values for one kind. Empty optional fields become null. */
function toColumns(
  kind: YouKind,
  values: Record<string, string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of FIELDS[kind]) {
    if (!(f.key in values)) continue;
    const v = values[f.key].trim().slice(0, f.multiline ? 1000 : 200);
    out[f.key] = v || null;
  }
  if (kind === "labs" && "value_text" in out) {
    const n = parseFloat(String(out.value_text ?? ""));
    out.value = isNaN(n) ? null : n;
  }
  // Changed medicine text: any matched drug code no longer applies (same rule as the health form).
  if (kind === "meds" && "raw_text" in out)
    Object.assign(out, { rxcui: null, display: null });
  if (kind === "allergies" && "substance" in out) out.rxcui = null;
  return out;
}

export async function addRow(
  kind: YouKind,
  personId: string,
  values: Record<string, string>,
  extra: Record<string, unknown> = {},
) {
  const cols: Record<string, unknown> = {
    ...toColumns(kind, values),
    ...extra,
    source: "typed" as Source,
  };
  if (kind === "notes" && !cols.kind) cols.kind = "other";
  if (kind === "contacts" && !cols.kind) cols.kind = "other";
  if (kind === "conditions" && !cols.category) cols.category = "condition";
  if (dbAvailable) await R(kind).add(personId, cols);
  else {
    const w = await webLoad();
    const t = Date.now();
    (w[kind] ??= []).push({
      id: webId(),
      person_id: personId,
      source_ref: null,
      created_at: t,
      updated_at: t,
      deleted_at: null,
      status: "confirmed",
      ...cols,
    } as WebRow);
    await webSave();
  }
  emit();
}

export async function editRow(
  kind: YouKind,
  id: string,
  values: Record<string, string>,
  extra: Record<string, unknown> = {},
) {
  const cols = { ...toColumns(kind, values), ...extra };
  if (dbAvailable) await R(kind).update(id, cols);
  else {
    const r = await webFind(kind, id);
    if (r) Object.assign(r, cols, { updated_at: Date.now() });
    await webSave();
  }
  emit();
}

async function webSet(
  kind: YouKind,
  id: string,
  patch: Partial<WebRow> | null,
) {
  const w = await webLoad();
  if (patch === null) w[kind] = (w[kind] ?? []).filter((r) => r.id !== id);
  else {
    const r = (w[kind] ?? []).find((x) => x.id === id);
    if (r) Object.assign(r, patch, { updated_at: Date.now() });
  }
  await webSave();
}

/** Soft delete: undo with restoreRow. Purged after 7 days. */
export async function removeRow(kind: YouKind, id: string | string[]) {
  for (const x of Array.isArray(id) ? id : [id]) {
    if (dbAvailable) await R(kind).remove(x);
    else await webSet(kind, x, { deleted_at: Date.now() });
  }
  emit();
}
export async function restoreRow(kind: YouKind, id: string | string[]) {
  for (const x of Array.isArray(id) ? id : [id]) {
    if (dbAvailable) await R(kind).restore(x);
    else await webSet(kind, x, { deleted_at: null });
  }
  emit();
}
/** "Yes, add it": a suggestion becomes part of the record. */
export async function confirmRow(kind: YouKind, id: string | string[]) {
  const [keep, ...rest] = Array.isArray(id) ? id : [id];
  if (dbAvailable) await R(kind).confirm?.(keep);
  else await webSet(kind, keep, { status: "confirmed" });
  // Duplicate suggestions of the same thing go away with the yes.
  if (rest.length) await removeRow(kind, rest);
  emit();
}
/** "That's wrong": kept as rejected so the same thing is never suggested again. */
export async function rejectRow(kind: YouKind, id: string | string[]) {
  for (const x of Array.isArray(id) ? id : [id]) {
    if (dbAvailable) await R(kind).reject?.(x);
    else await webSet(kind, x, { status: "rejected" });
  }
  emit();
}

/**
 * Save what "Tell me about you" heard as suggestions waiting for a yes. Never confirmed here.
 * On the web preview (no database) they go into the local blob as suggested rows.
 */
export async function suggestRows(
  personId: string,
  items: {
    kind: YouKind;
    values: Record<string, string>;
    extra?: Record<string, unknown>;
    ref?: string;
  }[],
  source: Source = "interview",
): Promise<number> {
  let n = 0;
  for (const it of items) {
    const cols: Record<string, unknown> = {
      ...toColumns(it.kind, it.values),
      ...(it.extra ?? {}),
      source,
      source_ref: it.ref ?? "tell-me-about-you",
    };
    if (it.kind === "notes" && !cols.kind) cols.kind = "other";
    if (it.kind === "contacts" && !cols.kind) cols.kind = "doctor";
    if (it.kind === "conditions" && !cols.category) cols.category = "condition";
    if (dbAvailable) {
      const r = R(it.kind) as GenericRepo & {
        suggest?: (pid: string, i: Record<string, unknown>) => Promise<unknown>;
      };
      if (r.suggest && (await r.suggest(personId, cols))) n++;
    } else {
      const w = await webLoad();
      const t = Date.now();
      (w[it.kind] ??= []).push({
        id: webId(),
        person_id: personId,
        created_at: t,
        updated_at: t,
        deleted_at: null,
        ...cols,
        status: "suggested",
      } as WebRow);
      n++;
    }
  }
  if (!dbAvailable) await webSave();
  emit();
  return n;
}

/* ---------------- the health form, one field at a time ---------------- */

const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
};
const RETYPE_MS = 10 * 60 * 1000;

/**
 * Save only what changed between two copies of the health form, one row per change. Medicines and
 * allergies are not part of this: they are edited row by row in You, so this can never remove them.
 * `personId` is the person the form was loaded for, not whoever is active when the write lands.
 */
export async function patchForm(
  personId: string,
  prev: FormState,
  next: FormState,
) {
  if (!dbAvailable) return saveForm(next, personId);
  try {
    await peopleReady;
    await repo.transaction(async () => {
      if (prev.age !== next.age || prev.sex !== next.sex) {
        const age = parseInt(next.age, 10);
        await repo.people.update(personId, {
          birth_year:
            age > 0 && age < 130 ? new Date().getFullYear() - age : null,
          sex: next.sex === "M" || next.sex === "F" ? next.sex : null,
        });
      }
      const added = next.on.filter((x) => !prev.on.includes(x));
      const dropped = prev.on.filter((x) => !next.on.includes(x));
      if (added.length || dropped.length) {
        const coded = (await repo.conditions.list(personId)).filter(
          (c) => c.code,
        );
        // Insurance ticks are coverage (people.insurance / kv), never condition rows.
        for (const code of added.filter((x) => !isInsuranceCode(x)))
          if (!coded.some((c) => c.code === code))
            await repo.conditions.add(personId, {
              code,
              label: FORM_CHECKS[code] ?? code,
              category: categoryOf(code),
              source: "typed",
            });
        for (const code of dropped)
          for (const c of coded.filter((x) => x.code === code))
            await repo.conditions.remove(c.id);
        if (added.includes("i_none"))
          await repo.people.update(personId, { insurance: "none" });
        if (dropped.includes("i_none"))
          await repo.people.update(personId, { insurance: null });
      }
      const keys = new Set([
        ...Object.keys(prev.labs),
        ...Object.keys(next.labs),
      ]);
      const changed = [...keys].filter(
        (k) =>
          String(prev.labs[k] ?? "") !== String(next.labs[k] ?? "") ||
          (k === "lpa" && prev.lpaU !== next.lpaU),
      );
      if (changed.length) {
        const latest = new Map(
          (await repo.labResults.latest(personId)).map((r) => [r.test_key, r]),
        );
        for (const k of changed) {
          const t = String(next.labs[k] ?? "").trim();
          const cur = latest.get(k);
          if (!t) {
            if (cur) await repo.labResults.remove(cur.id);
            continue;
          }
          const v = parseFloat(t);
          const value = isNaN(v) ? null : v;
          const unit =
            k === "lpa"
              ? next.lpaU === "mg"
                ? "mg/dL"
                : "nmol/L"
              : (cur?.unit ?? null);
          if (
            cur &&
            cur.source === "typed" &&
            Date.now() - cur.updated_at < RETYPE_MS
          )
            await repo.labResults.update(cur.id, {
              value,
              value_text: t,
              unit,
            });
          else
            await repo.labResults.add(personId, {
              test_key: k,
              value,
              value_text: t,
              unit,
              observed_on: today(),
              source: "typed",
            });
        }
      }
    });
    if (prev.lpaU !== next.lpaU)
      await AsyncStorage.setItem(`hsl-lpa-unit-${personId}`, next.lpaU);
    if (prev.on.includes("i_under") !== next.on.includes("i_under"))
      await setUnderinsured(personId, next.on.includes("i_under"));
  } catch (e) {
    console.warn("patchForm failed", e);
  }
  emit();
}
