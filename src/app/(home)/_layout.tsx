import { Stack } from "expo-router";

import { sharedScreens } from "@/components/shared-screens";
import { useStackOptions } from "@/components/stack-options";
import { useT } from "@/i18n";
import { useLang } from "@/lib/i18n";

export const unstable_settings = { anchor: "index" };

/** The Home tab. The tools, the hubs and the parts of My Care are shared by every tab (components/shared-screens.tsx). */
export default function HomeLayout() {
  const { lang } = useLang();
  const t = useT();
  const opts = useStackOptions();
  return (
    <Stack screenOptions={opts}>
      <Stack.Screen
        name="index"
        options={{ headerShown: false, title: t("tools.tabHome") }}
      />
      <Stack.Screen name="start" options={{ headerShown: false }} />
      <Stack.Screen name="chat" options={{ headerShown: false }} />
      {sharedScreens(t, lang)}
    </Stack>
  );
}
