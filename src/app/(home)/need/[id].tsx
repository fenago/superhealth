import { Redirect, useLocalSearchParams } from "expo-router";

import { NEED_REDIRECT, type NeedId } from "@/lib/needs";

/**
 * Old hub links (/need/doctor, /need/sick, /need/bills…) from notifications, widgets, Shortcuts and
 * earlier builds. The three hubs now live at /doctor, /medicine and /labs; the other needs were
 * folded in (sick and care → Doctor, bills, understand and storm → the Tools screen).
 */
export default function OldNeed() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Redirect href={(NEED_REDIRECT[id as NeedId] ?? "/") as never} />;
}
