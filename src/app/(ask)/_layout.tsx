import { Stack } from "expo-router";

import { toolName } from "@/components/feature-ui";
import { useStackOptions } from "@/components/stack-options";
import { useT } from "@/i18n";
import { getFeature } from "@/lib/features";
import { useLang } from "@/lib/i18n";

export const unstable_settings = { anchor: "ask" };

/** The Ask tab: the chat on first open, plus chat links with a question (/tools/chat?q=…) and "Ask about my list". */
export default function AskLayout() {
  const t = useT();
  const { lang } = useLang();
  const opts = useStackOptions();
  const ask = getFeature("ask");
  return (
    <Stack screenOptions={opts}>
      <Stack.Screen
        name="ask"
        options={{ headerShown: false, title: t("tools.tabAsk") }}
      />
      <Stack.Screen name="chat" options={{ headerShown: false }} />
      <Stack.Screen name="tools/chat" options={{ title: t("tools.tabAsk") }} />
      <Stack.Screen
        name="tools/ask"
        options={{ title: ask ? toolName(ask, lang) : "" }}
      />
    </Stack>
  );
}
