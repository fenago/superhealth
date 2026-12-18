/**
 * Graph tools (graph doctor, "Check these", change history, "Fix this", the focused map, the hidden test
 * screen): the shapes the screens use. They are built from the pocket-graph contracts
 * (src/lib/pocket-graph/core/{decisions,history,query,model}.ts) by ONE adapter, backend.ts.
 * Pure types: no React Native, so scripts/graph-tools-selftest.ts can use them with bun.
 */
import type { DecisionBody, DecisionKind } from '@/lib/pocket-graph/core/decisions';

/** The filter groups on the focused map and the merge picker. */
export type ToolGroup = 'medicines' | 'doctors' | 'conditions' | 'labs' | 'places' | 'documents' | 'other';
export const TOOL_GROUPS: readonly ToolGroup[] = ['medicines', 'doctors', 'conditions', 'labs', 'places', 'documents', 'other'];

/** A thing or record as the tools show it. `id` is the node id the thing page (`thing/[id]`) opens. */
export type ToolNode = {
  id: string;
  /** The stable key decisions name it by (GNode.key: a thing key, or a record ref `<table>:<id>`). */
  key: string;
  /** 'thing' or 'record' (a thing can hold several records; a record can be split off). */
  layer: 'thing' | 'record' | 'source' | 'approved';
  /** The plug-in kind ('medicine', 'doctor', 'lab_result'…). */
  kind: string;
  group: ToolGroup;
  name: string;
  /** First day it was true (partial ISO). */
  date: string | null;
  /** The day it stopped being true; '' = ended on an unknown day; null while true. */
  ended: string | null;
  sensitive: boolean;
  suggested: boolean;
  /** Whose it is (scope); null for shared reference pages. */
  person: string | null;
};

/** A connection. `rel` is the plug-in's rel ('prescribed by', 'for'…). */
export type ToolEdge = {
  id: string;
  a: string;
  rel: string;
  b: string;
  from: string | null;
  /** null = still true; 'ended' = ended on an unknown day. */
  until: string | null;
  suggested: boolean;
  /** What made it: 'record' | 'rule' | 'reader' | 'ai' | 'decision' | 'approved' | 'person'. */
  madeBy: string;
};

export type ToolGraph = { person: string; nodes: ToolNode[]; edges: ToolEdge[]; documents: number; at: number };

// ---------- the graph doctor ----------

/** The rules that must always hold. The list comes from the backend; the screen shows them in order. */
export type CheckId = 'proof' | 'orphans' | 'cross_person' | 'private_cloud' | 'negated' | 'relatives' | 'dates' | 'schema' | 'duplicates' | 'stale' | 'dormant' | 'rebuild' | 'search';
export type CheckDef = { id: CheckId; /** The rule in English, for logs and tests (the screen uses its own words). */ rule: string };

/** What a check found. `done`: the doctor already did it (a safe fix). */
export type Finding = {
  n: number;
  /** Of how many (search spot-check, rebuild sample). */
  of?: number;
  done: 'removed' | 'fixed' | null;
  /** The things it is about (labels shown; ids open the thing page). */
  items: { id: string; label: string }[];
  /** A fix the person can make with one tap ("Fix"): decisions, each undoable. Safe ones the doctor makes itself. */
  fix: { decisions: DecisionBody[]; safe: boolean } | null;
  /** Where "Show me" goes. */
  show: 'check_these' | 'thing' | 'list' | null;
};
/** green / amber / red, plus a word (never color alone). */
export type CheckLevel = 'ok' | 'fixed' | 'needs_you' | 'problem';
export type CheckOutcome = { id: CheckId; level: CheckLevel; findings: Finding[]; ms: number; error?: string };
export type DoctorReport = { person: string; at: number; outcomes: CheckOutcome[]; stopped: boolean };
/** Kept after every run, for the settings line and the quiet Home line. */
export type DoctorSummary = { person: string; at: number; needsYou: number; problems: number; fixed: number };

// ---------- Check these ----------

export type ReviewType = 'ai_suggestion' | 'duplicate' | 'visit_link' | 'quarantine' | 'med_fix';
/** A question as an i18n key and its values (names are the person's own words, never translated). */
export type Words = { key: string; vars?: Record<string, string | number> };
export type ReviewItem = {
  /** Stable across loads, so a decision hides it and an undo brings it back. */
  id: string;
  type: ReviewType;
  question: Words;
  /** Where it came from ("From your visit note, Jan 5"). */
  source: Words;
  /** "Why we think so". */
  why: Words;
  quote?: string;
  /** The node ids it is about (the first opens on "Show me"). */
  nodes: string[];
  yes: DecisionBody | null;
  no: DecisionBody | null;
  notMine: DecisionBody | null;
  /** Button words when Yes / No don't fit (i18n keys: "Remove from my list" / "Keep"). */
  labels?: { yes?: string; no?: string };
  at: number;
  /** A model suggestion's source (model version, head, item): saved with the answer (decisions payload). */
  origin?: { model: string; head: string; item?: string };
};

// ---------- change history ----------

export type HistoryKind = 'import' | 'reader' | 'ai' | 'decision' | 'check' | 'build';
export type HistoryEntry = {
  id: string;
  kind: HistoryKind;
  at: number;
  /** A file name, a reader, or the thing a decision was about (the person's own words). */
  title: string;
  decisionKind?: DecisionKind;
  counts: { added?: number; changed?: number; removed?: number };
  /** What "Undo this" does: undo a run's additions, undo a decision, or nothing (not allowed). */
  undo: 'run' | 'decision' | null;
  undone: boolean;
  /** The node or edge "Why is this here?" explains. */
  target: string | null;
};

/** One line of "Why is this here?", as words (pure: core.ts whyLines). */
export type WhyLine = { icon: 'record' | 'file' | 'quote' | 'reader' | 'ai' | 'decision' | 'rule' | 'approved'; words: Words; quote?: string; at?: number; undo?: string };

export type GraphStatus = { things: number; connections: number; documents: number; lastChecked: number | null };
