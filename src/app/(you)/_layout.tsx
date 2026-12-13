import { Stack } from "expo-router";

import { useStackOptions } from "@/components/stack-options";
import { useT } from "@/i18n";

export const unstable_settings = { anchor: "you/index" };

/** The You tab: the person's record, each part of it, and the health list (/build keeps its old URL). */
export default function YouLayout() {
  const t = useT();
  const opts = useStackOptions();
  return (
    <Stack screenOptions={opts}>
      <Stack.Screen
        name="you/index"
        options={{ headerShown: false, title: t("you.title") }}
      />
      <Stack.Screen name="you/[kind]" options={{ title: "" }} />
      <Stack.Screen name="you/tell" options={{ title: t("you.tellBtn") }} />
      <Stack.Screen name="you/visit" options={{ title: t("you.visitHeader") }} />
      <Stack.Screen name="build" options={{ title: t("you.list") }} />
    </Stack>
  );
}
