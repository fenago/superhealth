import { coreTools, startTool, type Feature } from "@/lib/features";
import { promiseName, PROMISES, type PromiseId } from "@/lib/promises";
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

const KEY = "hsl-needs-v1";
let chosen: NeedId[] | null = null; // null = not loaded yet
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

AsyncStorage.getItem(KEY)
  .then((v) => {
    chosen = v
      ? (JSON.parse(v) as NeedId[]).filter((id) => id in NEED_REDIRECT)
      : [];
    emit();
  })
  .catch(() => {
    chosen = [];
    emit();
  });

export function setNeeds(ids: NeedId[]) {
  chosen = ids;
  emit();
  AsyncStorage.setItem(KEY, JSON.stringify(ids)).catch(() => {});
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
