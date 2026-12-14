import { Stack } from "expo-router";

import { useStackOptions } from "@/components/stack-options";
import { useT } from "@/i18n";

export const unstable_settings = { anchor: "map" };

/** The My Care tab: the health map (the person's graph, what needs them, and search settings). */
export default function MapLayout() {
  const t = useT();
  const opts = useStackOptions();
  return (
    <Stack screenOptions={opts}>
      <Stack.Screen name="map" options={{ title: t("tools.tabMapTitle") }} />
    </Stack>
  );
}
