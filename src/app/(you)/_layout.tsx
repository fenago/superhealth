import { Stack } from "expo-router";

import { sharedScreens } from "@/components/shared-screens";
import { useStackOptions } from "@/components/stack-options";
import { useT } from "@/i18n";
import { useLang } from "@/lib/i18n";

export const unstable_settings = { anchor: "you/index" };

/** The My Care tab: the map and the record. Its parts and every tool are shared by every tab (components/shared-screens.tsx). */
export default function YouLayout() {
  const { lang } = useLang();
  const t = useT();
  const opts = useStackOptions();
  return (
    <Stack screenOptions={opts}>
      <Stack.Screen name="you/index" options={{ title: t("tools.tabMapTitle") }} />
      <Stack.Screen name="map" options={{ headerShown: false }} />
      <Stack.Screen name="build" options={{ title: t("you.list") }} />
      {sharedScreens(t, lang)}
    </Stack>
  );
}
