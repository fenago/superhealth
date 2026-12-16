import { coreTools, startTool, type Feature } from "@/lib/features";
import { promiseName, PROMISES, type PromiseId } from "@/lib/promises";
import { dbAvailable } from "@/lib/db";
import { isNeedFact, needFacts, needsFromFacts } from "@/lib/profile-graph-rows";
import AsyncStorage from "@/lib/store";
import type { MessageKey } from "@/i18n";
import { useSyncExternalStore } from "react";

/**
 * The three hubs behind Home's doors: See a doctor, Lower prices for the medicines you take, Get lab tests.
 * A hub is data, not a hand-written list (architecture.md §2): its start action and "Also helps"
 * come from features.ts (promise + tier + order); this file only adds the words, the guide links and
 * outside links. Every hub has the same shape: Start here, For you, Also helps (max 4), Learn (max 3).
 *
 * The older needs (sick, care, bills, understand, storm) are folded in: sick and care → Doctor,
 * bills → the Bills and coverage tools, understand and storm → the Tools screen. Their ids stay valid
 * so saved choices and old links still resolve (need/[id] redirects).
 */
export type NeedId =
  | "doctor"
  | "labs"
  | "bills"
  | "care"
  | "sick"
  | "medicine"
  | "understand"
  | "storm";
export type HubId = PromiseId;

export type Need = {
  id: HubId;
  title: string; // English name, for non-React code; screens use promiseName(id, lang)
  sf: string;
  emoji: string;
  introKey: MessageKey;
  startTitleKey?: MessageKey; // when the start tool's own name doesn't fit this hub
  startSubKey?: MessageKey;
  learn: string[]; // guide section ids, at most 3
  links?: { labelKey: MessageKey; subKey: MessageKey; url: string }[];
  tint: "primary" | "accent" | "human" | "danger";
  /** 911 and 988 stay pinned while scrolling. */
  safety?: boolean;
};

const HUB_META: Record<HubId, Omit<Need, "id" | "title" | "sf" | "emoji">> = {
  doctor: {
    introKey: "doctor.hubIntro",
    learn: ["where", "telehealth", "paying"],
    tint: "danger",
    safety: true,
  },
  medicine: { introKey: "medicine.hubIntro", learn: ["paying"], tint: "human" },
  labs: {
    introKey: "tools.labsIntro",
    startTitleKey: "tools.labsStartTitle",
    startSubKey: "tools.labsStartSub",
    links: [
      // Jason Health first: low prices, no extra lab fee, 47 states (not NY, NJ, RI), checked 2026-12-13.
      {
        labelKey: "tools.jasonLabel",
        subKey: "tools.jasonSub",
        url: "https://www.jasonhealth.com/",
      },
      {
        labelKey: "tools.questLabel",
        subKey: "tools.questSub",
        url: "https://www.questhealth.com/shop-tests",
      },
      {
        labelKey: "tools.labcorpLabel",
        subKey: "tools.labcorpSub",
        url: "https://www.ondemand.labcorp.com/lab-tests",
      },
    ],
    learn: ["paying"],
    tint: "accent",
  },
};

export const NEEDS: Need[] = (["doctor", "medicine", "labs"] as HubId[]).map(
  (id) => ({
    id,
    title: promiseName(id),
    sf: PROMISES[id].sf,
    emoji: PROMISES[id].emoji,
    ...HUB_META[id],
  }),
);

/** Where an old need id now lives. */
export const NEED_REDIRECT: Record<NeedId, string> = {
  doctor: "/doctor",
  sick: "/doctor",
  care: "/doctor",
  medicine: "/medicine",
  labs: "/labs",
  bills: "/tools",
  understand: "/tools",
  storm: "/tools",
};

export const getNeed = (id: string) => NEEDS.find((n) => n.id === id);

/** The hub's one big action and up to 4 supporting tools, from features.ts. */
export function hubTools(id: HubId): {
  start: Feature | undefined;
  also: Feature[];
} {
  const start = startTool(id);
  return {
    start,
    also: coreTools(id)
      .filter((f) => f.id !== start?.id)
      .slice(0, 4),
  };
}

/* ---------- chosen needs, saved on this phone ---------- */

/**
 * On a phone the choice is a set of `facts` rows for "me" (kind goal, with the promise), so offers can rank by
 * the promise the person came for (graph-coverage G12). The kv key is the web build's stand-in, and the source
 * of a one-time copy (flag MOVED).
 */
const KEY = "hsl-needs-v1";
const MOVED = "hsl-needs-graph";
let chosen: NeedId[] | null = null; // null = not loaded yet
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
type Repo = typeof import("@/lib/repo");
const repoNow = (): Repo | null =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  dbAvailable ? (require("@/lib/repo") as Repo) : null;
const parse = (v: string | null) =>
  v ? (JSON.parse(v) as NeedId[]).filter((id) => id in NEED_REDIRECT) : [];

/** Make "me"'s goal facts match the chosen needs (add the new ones, soft-remove the dropped ones). */
async function writeNeeds(repo: Repo, ids: NeedId[], source: "typed" | "migrated") {
  await repo.people.ensureMe();
  const want = needFacts(ids);
  const have = (await repo.facts.list("me")).filter(isNeedFact);
  for (const f of have)
    if (!want.some((w) => w.text.toLowerCase() === f.text.trim().toLowerCase())) await repo.facts.remove(f.id);
  for (const w of want)
    if (!have.some((f) => f.text.trim().toLowerCase() === w.text.toLowerCase()))
      await repo.facts.add("me", { kind: "goal", text: w.text, promise: w.promise, status: "confirmed", source });
}

async function load() {
  const kv = parse(await AsyncStorage.getItem(KEY));
  const repo = repoNow();
  if (!repo) return kv;
  if (!(await AsyncStorage.getItem(MOVED))) {
    if (kv.length) await writeNeeds(repo, kv, "migrated");
    await AsyncStorage.removeItem(KEY);
    await AsyncStorage.setItem(MOVED, "1");
  }
  return needsFromFacts(await repo.facts.list("me"));
}

load()
  .then((ids) => {
    chosen = ids;
    emit();
  })
  .catch((e) => {
    console.warn("needs ← facts", e);
    chosen = [];
    emit();
  });

export function setNeeds(ids: NeedId[]) {
  chosen = ids;
  emit();
  const repo = repoNow();
  if (repo) writeNeeds(repo, ids, "typed").catch((e) => console.warn("needs → facts", e));
  else AsyncStorage.setItem(KEY, JSON.stringify(ids)).catch(() => {});
}

/** The needs the person picked in onboarding (empty if none or not loaded yet). */
export function useNeeds(): NeedId[] {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => chosen ?? EMPTY,
    () => EMPTY,
  );
}
const EMPTY: NeedId[] = [];

/** The three hubs, the chosen ones first. */
export function sortedNeeds(ids: NeedId[]): Need[] {
  return [...NEEDS].sort(
    (a, b) => Number(ids.includes(b.id)) - Number(ids.includes(a.id)),
  );
}
