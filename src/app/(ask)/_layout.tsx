import { Stack } from "expo-router";

import { sharedScreens } from "@/components/shared-screens";
import { useStackOptions } from "@/components/stack-options";
import { useT } from "@/i18n";
import { useLang } from "@/lib/i18n";

export const unstable_settings = { anchor: "ask" };

/** The Ask tab: the full-screen chat with the AI (the floating button on every screen opens the same chat). */
export default function AskLayout() {
  const { lang } = useLang();
  const t = useT();
  const opts = useStackOptions();
  return (
    <Stack screenOptions={opts}>
      <Stack.Screen name="ask" options={{ title: t("tools.tabAsk") }} />
      {sharedScreens(t, lang)}
    </Stack>
  );
}
