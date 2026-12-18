/* eslint-disable @typescript-eslint/no-require-imports */
import { isUnconfirmed } from "@/lib/condition-status";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";

import { dbAvailable } from "@/lib/db";
import {
  clearDoseSchedule,
  loadDoseSchedules,
  setDoseSchedule,
  syncDoseSchedules,
  type DoseSchedule,
} from "@/lib/dose-times";
import { startQuote } from "@/lib/med-start-input";
import { planFound, samePlace, sameDoctor, type PlanOp, type PlanRow } from "@/lib/found-plan";
import type { Found, NoneWhat } from "@/lib/extract";
import { peopleReady } from "@/lib/people";
import { cleanInsuranceConditions, isInsuranceCode, saveForm, setUnderinsured, type FormState } from "@/lib/profile";
import * as repo from "@/lib/repo";
import type { BillRow, CareOrderRow, ContactEventRow, Source, Status } from "@/lib/repo";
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
  | "notes"
  // Added with "paste or talk" and doctor-visit summaries:
  | "visits"
  | "procedures"
  | "vaccines"
  | "vitals"
  | "loose";
export const YOU_KINDS: YouKind[] = [
  "meds",
  "conditions",
  "allergies",
  "labs",
  "contacts",
  "documents",
  "notes",
  "visits",
  "procedures",
  "vaccines",
  "vitals",
  "loose",
];
/** Parts of the record shown on You only once they have something in them (they fill from pasted text and visits). */
export const QUIET_KINDS: YouKind[] = [
  "procedures",
  "vaccines",
  "vitals",
  "loose",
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
  meds: [{ key: "raw_text", required: true }, { key: "dose_text" }, { key: "started_on" }],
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
    { key: "credential" },
    { key: "specialty" },
    { key: "practice" },
    { key: "phone" },
    { key: "fax" },
    { key: "email" },
    { key: "address" },
    { key: "url" },
    { key: "npi" },
    { key: "notes", multiline: true },
  ],
  documents: [],
  notes: [{ key: "text", required: true, multiline: true }],
  visits: [
    { key: "summary", required: true, multiline: true },
    { key: "visited_on" },
    { key: "doctor" },
  ],
  procedures: [
    { key: "name", required: true },
    { key: "done_on" },
    { key: "notes", multiline: true },
  ],
  vaccines: [{ key: "name", required: true }, { key: "given_on" }],
  vitals: [
    { key: "name", required: true },
    { key: "value_text", required: true },
    { key: "unit" },
    { key: "measured_on" },
  ],
  loose: [
    { key: "text", required: true, multiline: true },
    { key: "happened_on" },
  ],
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
  /** Medicines: the day the person stopped taking it (from a visit summary or an edit). */
  stoppedOn?: string;
  /** Conditions: the record lists it as possible, not confirmed (condition-status.ts). Shown as "Not confirmed". */
  unconfirmed?: boolean;
  /** Visits: the follow-up ("Recheck blood pressure, 2027-03-10"). */
  followUp?: string;
};

/** What the You header needs about the person themself. */
export type YouPerson = { insurance: string | null; lang: string | null };

export type YouData = Record<YouKind, YouRow[]> & {
  pending: YouRow[];
  person: YouPerson | null;
  /** "None" answers: No known allergies, no medicines, no conditions. */
  none: NoneWhat[];
  /** When each medicine is taken, by medication id. */
  doses: Map<string, DoseSchedule>;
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
  visits: [],
  procedures: [],
  vaccines: [],
  vitals: [],
  loose: [],
  pending: [],
  none: [],
  doses: new Map(),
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

/** Columns copied into YouRow.values besides the editable FIELDS (care-team.ts, cues.ts). */
const EXTRA_VALUES: Partial<Record<YouKind, string[]>> = {
  contacts: ["role", "is_primary", "hours", "reviews_summary", "reviews_url", "maps_url", "links", "looked_up_at", "organization", "department", "phone_ext", "related_ref", "profile_json"],
  labs: ["flag", "name", "ref_text", "catalog_id", "source_detail", "sensitive"],
  documents: ["extracted_text", "mime", "subkind", "origin", "title", "sender_name", "sender_email", "received_at", "extract_state"],
  visits: ["follow_up", "follow_up_on"],
  meds: ["kind", "prescriber_id", "pharmacy_id", "stopped_on", "reason", "stop_reason", "started_on"],
  loose: ["category"],
  // Check-ins and Home skip private facts and facts about the person (category 'about'), use-care.ts.
  conditions: ["category", "sensitive", "relative"],
};

function toRow(kind: YouKind, r: AnyRow): YouRow {
  const values: Record<string, string> = {};
  for (const f of FIELDS[kind]) values[f.key] = str(r[f.key]);
  // Read-only extras other screens use (care team, cues): not edited through the row form.
  for (const k of EXTRA_VALUES[kind] ?? []) values[k] = str(r[k]);
  let title = "";
  let sub: string | null = null;
  switch (kind) {
    case "meds":
      // Shown with a capital first letter ("rosuvastatin" → "Rosuvastatin"); the stored text is unchanged.
      title = capFirst(str(r.display) || str(r.raw_text));
      sub =
        [
          str(r.dose_text) ||
            (r.display && r.display !== r.raw_text ? str(r.raw_text) : ""),
        ]
          .filter(Boolean)
          .join(" · ") || null;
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
    case "visits":
      title = str(r.summary);
      sub = [str(r.visited_on), str(r.doctor)].filter(Boolean).join(" · ") || null;
      break;
    case "procedures":
      title = str(r.name);
      sub = [str(r.done_on), str(r.notes)].filter(Boolean).join(" · ") || null;
      break;
    case "vaccines":
      title = str(r.name);
      sub = str(r.given_on) || null;
      break;
    case "vitals":
      title = `${str(r.name)}: ${[str(r.value_text), str(r.unit)].filter(Boolean).join(" ")}`;
      sub = str(r.measured_on) || null;
      break;
    case "loose":
      title = str(r.text);
      sub =
        [str(r.happened_on), str(r.source_label)].filter(Boolean).join(" · ") ||
        null;
      break;
  }
  return {
    id: r.id,
    kind,
    title,
    sub,
    source: repo.realSource(r),
    sourceRef: r.source_ref,
    status: r.status ?? "confirmed",
    createdAt: r.created_at,
    values,
    contactKind: kind === "contacts" ? (r.kind as ContactKind) : undefined,
    ids: [r.id],
    sources: [repo.realSource(r)],
    thumb: null,
    factKind: kind === "notes" ? str(r.kind) : undefined,
    // A ticked box (it has a form code like c_bp) was tapped, not typed. An ICD-10 code from autocomplete is not a tick.
    chosen: kind === "conditions" && !!r.code && /^[a-z]+_/.test(String(r.code)),
    stoppedOn: kind === "meds" && r.stopped_on ? str(r.stopped_on) : undefined,
    unconfirmed: kind === "conditions" && isUnconfirmed(r as { clinical_status?: string | null }) ? true : undefined,
    followUp:
      kind === "visits" && (r.follow_up || r.follow_up_on)
        ? [str(r.follow_up), str(r.follow_up_on)].filter(Boolean).join(", ")
        : undefined,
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
        g.flatMap((r) => [repo.realSource(r), ...(prov.get(`${tname}:${r.id}`) ?? [])]),
      ),
    ];
    if (kind === "documents") row.thumb = photoUri(keep as never);
    if (kind === "meds") {
      const keys = new Set(
        g.flatMap((r) => [repo.medKey(r.raw_text), repo.medKey(r.display)]),
      );
      keys.delete("");
      // The bottle photo is linked by name ("med:rosuvastatin ca"); match it the same way rows match.
      const doc = docs.find(
        (d) =>
          d.kind === "pill_bottle" &&
          typeof d.source_ref === "string" &&
          (keys.has(d.source_ref.replace(/^med:/, "")) ||
            keys.has(repo.medKey(d.source_ref.replace(/^med:/, "")))),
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
  visits: repo.visitSummaries,
  procedures: repo.procedures,
  vaccines: repo.vaccines,
  vitals: repo.vitals,
  loose: repo.looseFacts,
} as const;
const HAS_STATUS: Record<YouKind, boolean> = {
  meds: true,
  conditions: true,
  allergies: true,
  labs: true,
  contacts: true,
  documents: false,
  notes: true,
  visits: false,
  procedures: true,
  vaccines: true,
  vitals: true,
  loose: true,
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
/** Tell open You screens to reload (for writes made outside this module, like dose times on the web preview). */
export const refreshYou = () => emit();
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
        "visit_summaries",
        "procedures",
        "vaccines",
        "vitals",
        "loose_facts",
        "med_doses",
        "record_none",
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
    out.none = await webNone(personId);
    out.doses = await loadDoseSchedules(personId);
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
  out.none = await repo.recordNone.list(personId).catch(() => []);
  // Reminders on a deleted or merged-away medicine are cancelled; then read the times.
  const live = new Set(
    [...out.meds, ...out.pending.filter((r) => r.kind === "meds")].flatMap(
      (r) => r.ids,
    ),
  );
  await syncDoseSchedules(personId, live).catch((e) =>
    console.warn("dose sync", e),
  );
  out.doses = await loadDoseSchedules(personId).catch(() => new Map());
  return out;
}

/** The dose schedule of a (possibly merged) medicine row. */
export function doseOf(d: YouData, row: YouRow): (DoseSchedule & { medId: string }) | null {
  for (const id of row.ids) {
    const s = d.doses.get(id);
    if (s) return { ...s, medId: id };
  }
  return null;
}

/** App start: fold duplicates for everyone on this phone (phones only). */
export async function mergeAtStartup(): Promise<void> {
  if (!dbAvailable) return;
  await peopleReady;
  const n = await repo.mergeEveryone();
  if (n) emit();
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
  // "No known allergies" (or no medicines, no conditions) is an answer: it counts as complete.
  const none = d.none ?? [];
  const has: Record<Basic, boolean> = {
    meds: d.meds.length > 0 || none.includes("meds"),
    conditions: d.conditions.length > 0 || none.includes("conditions"),
    allergies: d.allergies.length > 0 || none.includes("allergies"),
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

/** Add one confirmed row. Returns its id (or the id of the existing row it folded into). */
export async function addRow(
  kind: YouKind,
  personId: string,
  values: Record<string, string>,
  extra: Record<string, unknown> = {},
  quiet = false,
): Promise<string | null> {
  const cols: Record<string, unknown> = {
    source: "typed" as Source,
    ...toColumns(kind, values),
    ...extra,
  };
  if (kind === "notes" && !cols.kind) cols.kind = "other";
  if (kind === "contacts" && !cols.kind) cols.kind = "other";
  if (kind === "conditions" && !cols.category) cols.category = "condition";
  let id: string | null = null;
  if (dbAvailable) {
    // A start date typed with a new medicine is a real start (med-start.ts reads the words kept with it).
    const said = kind === "meds" && values.started_on && cols.started_on && !cols.quote ? { quote: startQuote(String(cols.started_on)) } : {};
    const r = (await R(kind).add(personId, { ...cols, ...said })) as { id?: string } | null;
    id = r?.id ?? null;
  } else {
    const w = await webLoad();
    const t = Date.now();
    id = webId();
    (w[kind] ??= []).push({
      id,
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
  // Something real was added, so "none" no longer applies (an allergy clears "No known allergies").
  const noneOf: Partial<Record<YouKind, NoneWhat>> = {
    meds: "meds",
    allergies: "allergies",
    conditions: "conditions",
  };
  const nw = noneOf[kind];
  if (nw && !(kind === "conditions" && cols.category && cols.category !== "condition"))
    await setNone(personId, nw, false, true);
  if (!quiet) emit();
  return id;
}

/* ---------------- "None" answers ---------------- */

const WEB_NONE = "hsl-you-none-web";
async function webNone(personId: string): Promise<NoneWhat[]> {
  try {
    const all = JSON.parse((await AsyncStorage.getItem(WEB_NONE)) || "{}");
    return Array.isArray(all[personId]) ? all[personId] : [];
  } catch {
    return [];
  }
}

/** Mark (or unmark) "No known allergies", "I don't take any medicines" or "No health conditions". */
export async function setNone(
  personId: string,
  what: NoneWhat,
  on: boolean,
  quiet = false,
) {
  if (dbAvailable) await repo.recordNone.set(personId, what, on);
  else {
    let all: Record<string, NoneWhat[]> = {};
    try {
      all = JSON.parse((await AsyncStorage.getItem(WEB_NONE)) || "{}");
    } catch {}
    const cur = new Set(all[personId] ?? []);
    if (on) cur.add(what);
    else cur.delete(what);
    all[personId] = [...cur];
    await AsyncStorage.setItem(WEB_NONE, JSON.stringify(all)).catch(() => {});
  }
  if (!quiet) emit();
}

export async function editRow(
  kind: YouKind,
  id: string,
  values: Record<string, string>,
  extra: Record<string, unknown> = {},
) {
  const cols: Record<string, unknown> = { ...toColumns(kind, values), ...extra };
  if (!Object.keys(cols).length) return;
  if (dbAvailable) {
    await R(kind).update(id, cols);
    // A start date the person gave is a real start, not a fill or order date: keep their answer as its source.
    if (kind === "meds" && cols.started_on) {
      const med = await repo.medications.get(id);
      if (med)
        await repo.writeProvenance({ personId: med.person_id, table: "medications", entityId: id, field: "started_on", source: "typed", status: "confirmed", quote: startQuote(String(cols.started_on)) });
    }
  } else {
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

/** Soft delete: undo with restoreRow. Purged after 7 days. A deleted medicine's reminders are cancelled. */
export async function removeRow(kind: YouKind, id: string | string[]) {
  for (const x of Array.isArray(id) ? id : [id]) {
    if (dbAvailable) await R(kind).remove(x);
    else await webSet(kind, x, { deleted_at: Date.now() });
    if (kind === "meds")
      await clearDoseSchedule(x).catch((e) => console.warn("dose clear", e));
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

/* ---------------- paste or talk → facts, and doctor-visit summaries ---------------- */

const CLINIC_WORDS =
  /\b(clinic|cl[ií]nica|klinik|center|centro|sant|health center|fqhc|chc)\b/i;
function contactKindOf(name: string, role = ""): ContactKind {
  const s = `${name} ${role}`;
  if (/\b(pharmacy|farmacia|famasi|cvs|walgreens|rite aid)\b/i.test(s)) return "pharmacy";
  if (/\b(lab|laboratory|laboratorio|quest|labcorp)\b/i.test(s)) return "lab";
  if (/\b(hospital|lopital|medical center)\b/i.test(s)) return "other";
  if (CLINIC_WORDS.test(s)) return "clinic";
  return "doctor";
}
const loose = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Save the items the person kept switched on in "I found these. Save?". They said yes, so rows are
 * confirmed. Medicines, conditions and allergies fold into existing rows (dedupe); other parts skip
 * anything already there with the same name. Returns how many things were saved or updated.
 */
export async function saveFound(
  personId: string,
  items: Found[],
  opts: {
    source: Source;
    ref: string;
    /** Where it came from, in words ("Pasted text, Dec 13"), kept on loose facts. */
    label: string;
    insurance: (name: string | null) => string;
  },
): Promise<number> {
  // Clinical dates are partial ISO, resolved against when it was said ("last July" → 2026-07).
  const cur = await loadYou(personId).catch(() => EMPTY);
  const today0 = today();
  // What to save is planned in found-plan.ts (pure, also measured on the test people by
  // scripts/graph-bench/read-docs.ts); here each step is done.
  const planRows = (k: YouKind) =>
    cur[k].map((r) => ({
      id: r.id,
      title: r.title,
      values: {
        ...r.values,
        ...(k === "contacts" ? { kind: r.contactKind ?? "" } : {}),
        ...(k === "meds" ? { prescriber: r.values.prescriber_id ?? "", pharmacy: r.values.pharmacy_id ?? "", stopped_on: r.stoppedOn ?? r.values.stopped_on ?? "" } : {}),
      },
    }));
  const plan = planFound(
    items,
    { meds: planRows("meds"), conditions: planRows("conditions"), allergies: planRows("allergies"), labs: planRows("labs"), contacts: planRows("contacts"), procedures: planRows("procedures"), vaccines: planRows("vaccines"), vitals: planRows("vitals"), loose: planRows("loose"), notes: planRows("notes"), visits: planRows("visits"), ...(await careRowsForPlan(personId)) },
    { source: opts.source, ref: opts.ref, label: opts.label, today: today0 },
  );
  // The ids of the rows this plan adds (a later step can point at them), and the contacts by name.
  const ids = new Map<string, string>();
  const contactId = async (kind: "doctor" | "pharmacy", name: string): Promise<string | null> => {
    const all = (await loadYou(personId).catch(() => EMPTY)).contacts;
    const hit = all.find((r) => (r.contactKind ?? "doctor") === kind && (kind === "doctor" ? sameDoctor(r.title, name) : samePlace(r.title, name)));
    return hit?.id ?? null;
  };
  let n = 0;
  for (const op of plan) {
    try {
      if (op.t === "none") {
        await setNone(personId, op.none, true, true);
        n++;
      } else if (op.t === "visit") {
        await saveVisit(personId, { summary: op.summary, visitedOn: op.visitedOn, doctor: op.doctor, found: op.found ?? [], medChanges: [], tests: [], raw: "", docId: opts.ref.startsWith("doc:") ? opts.ref.slice(4) : null });
        n++;
      } else if (op.t === "appointment" || op.t === "order" || op.t === "order_state" || op.t === "bill") {
        if (await saveCareStep(personId, op, opts, contactId)) n++;
      } else if (op.t === "add") {
        const links = {
          ...(op.prescriber ? { prescriber_id: await contactId("doctor", op.prescriber) } : {}),
          ...(op.pharmacy ? { pharmacy_id: await contactId("pharmacy", op.pharmacy) } : {}),
        };
        const id = await addRow(op.kind as YouKind, personId, op.values, { ...op.extra, ...links }, true);
        if (id) ids.set(op.ref, id);
        if (id && op.asNeeded) await setDoseSchedule(personId, id, op.asNeeded, { mode: "as_needed", times: [] });
        n++;
      } else if (op.t === "stop") {
        const id = ids.get(op.id) ?? op.id;
        await editRow("meds", id, {}, { stopped_on: op.on, taking: "no", ...(op.reason ? { stop_reason: op.reason } : {}) });
        await clearDoseSchedule(id).catch(() => {});
        n++;
      } else if (op.t === "update") {
        const id = ids.get(op.id) ?? op.id;
        const links = {
          ...(op.prescriber ? { prescriber_id: await contactId("doctor", op.prescriber) } : {}),
          ...(op.pharmacy ? { pharmacy_id: await contactId("pharmacy", op.pharmacy) } : {}),
        };
        await editRow(op.kind as YouKind, id, {}, { ...op.values, ...Object.fromEntries(Object.entries(links).filter(([, v]) => v)) });
        n++;
      } else if (op.t === "insurance") {
        const none = /^(none|no|no insurance|uninsured|ninguno|ninguna|okenn)$/i.test(op.name.trim());
        const text = opts.insurance(none ? null : op.name);
        if (!cur.notes.some((r) => loose(r.title) === loose(text))) await addRow("notes", personId, { text }, { source: opts.source, source_ref: opts.ref.slice(0, 120), kind: "insurance", promise: "doctor" }, true);
        if (dbAvailable && !cur.person?.insurance) {
          const kind = none ? "none" : /medicaid|medi-cal/i.test(op.name) ? "medicaid" : /medicare/i.test(op.name) ? "medicare" : /marketplace|obamacare|healthcare\.gov|aca/i.test(op.name) ? "marketplace" : null;
          if (kind) await repo.people.update(personId, { insurance: kind });
        }
        n++;
      }
    } catch (e) {
      console.warn("saveFound step failed", op.t, e);
    }
  }
  emit();
  return n;
}

/** Booked visits, open orders and bills already saved, as the plan compares them (found-plan.ts PlanCur). */
async function careRowsForPlan(personId: string): Promise<{ events: PlanRow[]; orders: PlanRow[]; bills: PlanRow[] }> {
  if (!dbAvailable) return { events: [], orders: [], bills: [] };
  const [ev, or, bi] = await Promise.all([
    repo.contactEvents.list(personId).catch(() => [] as ContactEventRow[]),
    repo.careOrders.list(personId).catch(() => [] as CareOrderRow[]),
    repo.bills.list(personId).catch(() => [] as BillRow[]),
  ]);
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return {
    events: ev.filter((e) => e.state === "scheduled").map((e) => ({ id: e.id, title: e.reason ?? "", values: { on: day(e.at) } })),
    orders: or.map((o) => ({ id: o.id, title: o.what, values: { kind: o.kind, ordered_on: o.ordered_on ?? "", state: o.state, thing: o.what.replace(/^prior authorization:\s*/i, "") } })),
    bills: bi.map((b) => ({ id: b.id, title: b.from_text ?? "", values: { service_on: b.service_on ?? "", kind: b.kind, owe: String(b.you_owe_cents ?? "") } })),
  };
}

/** A booked visit, an order or a bill the text gives (found-plan.ts PlanOp): saved to its own table, linked in the graph. */
async function saveCareStep(
  personId: string,
  op: Extract<PlanOp, { t: "appointment" | "order" | "order_state" | "bill" }>,
  opts: { source: Source; ref: string },
  contactId: (kind: "doctor" | "pharmacy", name: string) => Promise<string | null>,
): Promise<boolean> {
  if (!dbAvailable) return false;
  const docId = opts.ref.startsWith("doc:") ? opts.ref.slice(4) : null;
  const prov = { source: opts.source, source_detail: null, source_ref: opts.ref.slice(0, 120) };
  if (op.t === "appointment") {
    const at = Date.parse(`${op.on}T12:00:00`);
    if (!Number.isFinite(at)) return false;
    await repo.contactEvents.add(personId, {
      contact_id: op.with ? await contactId("doctor", op.with) : null,
      kind: op.kind,
      at,
      cost_cents: null,
      notes: op.phone ? `Phone ${op.phone}` : null,
      document_id: docId,
      state: "scheduled",
      reason: op.reason.slice(0, 200),
      location: op.location ?? null,
      ...prov,
    });
    return true;
  }
  if (op.t === "order") {
    await repo.careOrders.add(personId, {
      kind: op.kind as CareOrderRow["kind"],
      what: op.what,
      from_contact_id: op.from ? await contactId("doctor", op.from) : null,
      to_contact_id: null,
      to_text: null,
      ordered_on: op.orderedOn ?? null,
      due_by: op.dueBy ?? null,
      state: op.state as CareOrderRow["state"],
      auth_number: null,
      done_ref: null,
      visit_summary_id: null,
      document_id: docId,
      status: "confirmed",
      ...prov,
    });
    return true;
  }
  if (op.t === "order_state") {
    await repo.careOrders.update(op.id, { state: op.state as CareOrderRow["state"] }, "import");
    return true;
  }
  await repo.bills.add(personId, {
    kind: op.kind,
    from_contact_id: null,
    from_text: op.from,
    account_number: null,
    service_on: op.serviceOn ?? null,
    statement_on: null,
    due_on: op.dueOn ?? null,
    billed_cents: op.billedCents ?? null,
    insurance_paid_cents: op.planCents ?? null,
    adjustment_cents: null,
    you_owe_cents: op.oweCents ?? null,
    paid_cents: null,
    state: op.state as BillRow["state"],
    event_id: null,
    coverage_id: null,
    eob_id: null,
    document_id: docId,
    sensitive: 0,
    status: "confirmed",
    ...prov,
  });
  return true;
}

/** Mark medicines as stopped today (a doctor said to stop). Their reminders end. */
export async function markStopped(ids: string[], on = today()) {
  for (const id of ids) {
    if (dbAvailable) await R("meds").update(id, { stopped_on: on });
    else await webSet("meds", id, { stopped_on: on } as Partial<WebRow>);
    await clearDoseSchedule(id).catch(() => {});
  }
  emit();
}

/**
 * Save a doctor-visit summary: one visit record (with what was found, medicine changes, tests and
 * the follow-up), a visit in the care history (so the Doctor hub can offer a follow-up), and the
 * doctor as a care contact if they are new. Returns the visit row id.
 */
/**
 * The reason an order states, when its words say it ("A1c to check diabetes" → "diabetes"); null otherwise.
 * Only what is written: never guessed from the visit's other findings.
 */
export function orderReason(what: string): string | null {
  const m = /\b(?:for|to (?:check|monitor|follow|watch|rule out)|because of|due to|para|por)\s+(?:your |my |the |su |mi |la |el |los |las )?(.{3,120})$/i.exec(what);
  const r = m?.[1]?.replace(/[.;,]+$/, '').trim();
  return r ? r : null;
}

export async function saveVisit(
  personId: string,
  v: {
    summary: string;
    visitedOn: string;
    doctor?: string;
    found: string[];
    medChanges: { name: string; change: string; how?: string }[];
    tests: string[];
    followUp?: { what: string; date?: string };
    raw: string;
    video?: boolean;
    /** The visit notes as a document (saved before summarizing): doc:<id> on everything from it. */
    docId?: string | null;
  },
): Promise<{ id: string | null; eventId: string | null; followUpOrderId: string | null }> {
  let eventId: string | null = null;
  let followUpOrderId: string | null = null;
  const ref = v.docId ? `doc:${v.docId}` : null;
  if (dbAvailable) {
    let contactId: string | null = null;
    if (v.doctor) {
      const all = await repo.careContacts.list(personId, { status: "all" });
      const hit = all.find((c) => loose(c.name) === loose(v.doctor));
      contactId =
        hit?.id ??
        (
          await repo.careContacts.add(personId, {
            kind: contactKindOf(v.doctor),
            name: v.doctor.slice(0, 200),
            source: "interview",
            source_ref: ref ?? "visit",
          })
        ).id;
    }
    const at = Date.parse(`${v.visitedOn}T12:00:00`);
    const ev = await repo.contactEvents.add(personId, {
      kind: v.video ? "telehealth" : "visit",
      at: isNaN(at) ? Date.now() : at,
      notes: v.summary.slice(0, 1000),
      contact_id: contactId,
      state: "done",
      tz: localTz(),
      source: "interview",
      source_ref: ref ?? "visit-summary",
    });
    eventId = ev.id;
    // Tests ordered and the follow-up become open care orders, closed when the lab report comes in
    // (lab-store closeLabOrders) or the follow-up happens: nothing the doctor asked for gets lost.
    const orderedOn = v.visitedOn;
    for (const what of v.tests.slice(0, 12)) {
      const w = what.trim().slice(0, 200);
      if (!w) continue;
      const kind = /x-?ray|mri|ct\b|scan|ultrasound|mammo|imaging|radiograf|ecograf/i.test(w) ? "imaging" : /refer|specialist|especialista|cardiolog|dermatolog|see a /i.test(w) ? "referral" : "lab";
      await repo.careOrders.add(personId, { kind, what: w, reason: orderReason(w), from_contact_id: contactId, ordered_on: orderedOn, state: "open", status: "confirmed", source: "interview", source_ref: ref ?? `event:${ev.id}` });
    }
    if (v.followUp?.what || v.followUp?.date) {
      const o = await repo.careOrders.add(personId, {
        kind: "follow_up",
        what: (v.followUp.what || "Follow-up").slice(0, 200),
        from_contact_id: contactId,
        to_contact_id: contactId,
        ordered_on: orderedOn,
        due_by: v.followUp.date ?? null,
        state: "open",
        status: "confirmed",
        source: "interview",
        source_ref: ref ?? `event:${ev.id}`,
      });
      followUpOrderId = o.id;
    }
  }
  const json = (x: unknown[]) => (x.length ? JSON.stringify(x) : null);
  const id = await addRow(
    "visits",
    personId,
    { summary: v.summary, visited_on: v.visitedOn, doctor: v.doctor ?? "" },
    {
      source: "interview",
      source_ref: ref ?? (v.video ? "visit:video" : "visit"),
      source_detail: v.video ? "video" : null,
      found: json(v.found),
      med_changes: json(v.medChanges),
      tests: json(v.tests),
      follow_up: v.followUp?.what || null,
      follow_up_on: v.followUp?.date || null,
      raw_text: v.raw.slice(0, 20_000),
      event_id: eventId,
    },
  );
  return { id, eventId, followUpOrderId };
}

const localTz = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
};

/**
 * Add to calendar saved a phone event for a visit's follow-up: the follow-up becomes a scheduled
 * appointment (contact_events, with the phone calendar event id) and its care order is "scheduled".
 */
export async function scheduleFollowUp(personId: string, orderId: string | null, at: number, calendarEventId: string, notes?: string): Promise<void> {
  if (!dbAvailable || !orderId) return;
  try {
    const order = await repo.careOrders.get(orderId);
    await repo.contactEvents.add(personId, {
      kind: "visit",
      at,
      state: "scheduled",
      tz: localTz(),
      contact_id: order?.to_contact_id ?? null,
      notes: (notes ?? order?.what ?? "").slice(0, 1000) || null,
      calendar_event_id: calendarEventId,
      order_id: orderId,
      source: "typed",
      source_ref: order?.source_ref ?? null,
    });
    await repo.careOrders.update(orderId, { state: "scheduled" });
  } catch (e) {
    console.warn("scheduleFollowUp", e);
  }
}


/* ---------------- The original pasted or shared text ---------------- */

/** "From: Jane Doe <jane@labcorp.com>" / "Date: Dec 3, 2026" lines of a pasted email, if any. */
export function emailHeader(text: string): { sender: string | null; sentOn: string | null; subject: string | null } {
  const line = (k: string) => new RegExp(`^\\s*${k}\\s*:\\s*(.+)$`, "im").exec(text)?.[1]?.trim().slice(0, 160) ?? null;
  return { sender: line("(?:from|de|sender)"), sentOn: line("(?:date|sent|fecha|enviado)"), subject: line("(?:subject|asunto)") };
}

/**
 * Keep the original words of a paste or shared email/text as a document, so nothing is lost and every
 * fact taken from it can say "From this message". Returns the document id (null on failure). Saved
 * once per text (same words → same document).
 */
export async function saveSourceText(
  personId: string,
  text: string,
  label: string,
  opts: { origin?: "paste" | "share_sheet" | "voice" | "chat"; subkind?: "visit_notes" | "voice_note"; extractState?: "pending" | "done" | "skipped" } = {},
): Promise<string | null> {
  const raw = text.trim();
  if (raw.length < 20) return null;
  if (!dbAvailable) {
    const cur = await loadYou(personId).catch(() => EMPTY);
    const same = cur.documents.find((d) => (d.values.extracted_text ?? "") === raw.slice(0, 1_500_000));
    if (same) return same.id;
    const h = emailHeader(raw);
    return addRow("documents", personId, {}, { kind: "other", file_path: "", extracted_text: raw.slice(0, 1_500_000), keep_file: 0, source: "typed", source_ref: JSON.stringify({ label, sender: h.sender, subject: h.subject }) }, true);
  }
  const email = /^\s*(from|de|subject|asunto)\s*:/im.test(raw) || /@[a-z0-9.-]+\.[a-z]{2,}/i.test(raw);
  const d = await repo.saveSourceDocument(personId, {
    text: raw,
    subkind: opts.subkind ?? (email ? "email" : "pasted_text"),
    origin: opts.origin ?? "paste",
    title: email ? undefined : label.slice(0, 80),
    source: opts.origin === "voice" ? "interview" : "typed",
    extractState: opts.extractState ?? "pending",
  });
  emit();
  // Embed the new text now (EmbeddingGemma, on the phone, in the background), so questions can find any page of it.
  if (!d.existed) (require("@/lib/graph") as typeof import("@/lib/graph")).ingestFacts([], "document", personId).catch(() => {});
  return d.id;
}

/** After extraction: done, failed, or skipped ("Learn about me" is off for pasted text). */
export const markExtracted = (docId: string | null | undefined, state: "done" | "failed" | "skipped") => (dbAvailable ? repo.setExtractState(docId, state) : Promise.resolve());
