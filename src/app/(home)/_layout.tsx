import { Stack } from "expo-router";

import { toolName } from "@/components/feature-ui";
import { useStackOptions } from "@/components/stack-options";
import { useT } from "@/i18n";
import { FEATURES } from "@/lib/features";
import { useLang } from "@/lib/i18n";
import { promiseName } from "@/lib/promises";

export const unstable_settings = { anchor: "index" };

// One header title per tool screen, from features.ts (first feature that owns the route).
// The Ask chat lives here too since the Map tab took its place (/ask, /tools/chat still open it).
const TOOL_SCREENS = FEATURES.filter((f) => /^\/tools\/[\w-]+$/.test(f.route)).filter(
  (f, i, all) => all.findIndex((x) => x.route === f.route) === i,
);

/** The Home tab: Home, the three hubs, every tool and the tool details. */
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
      <Stack.Screen
        name="doctor"
        options={{ title: promiseName("doctor", lang) }}
      />
      <Stack.Screen
        name="medicine"
        options={{ title: promiseName("medicine", lang) }}
      />
      <Stack.Screen
        name="labs"
        options={{ title: promiseName("labs", lang) }}
      />
      <Stack.Screen name="need/[id]" options={{ title: "" }} />
      <Stack.Screen name="start" options={{ headerShown: false }} />
      <Stack.Screen
        name="tools/index"
        options={{ title: t("tools.toolsTitle") }}
      />
      <Stack.Screen name="ask" options={{ title: t("tools.tabAsk") }} />
      <Stack.Screen name="chat" options={{ headerShown: false }} />
      {TOOL_SCREENS.map((f) => (
        <Stack.Screen
          key={f.id}
          name={f.route.slice(1)}
          options={{ title: toolName(f, lang) }}
        />
      ))}
      <Stack.Screen
        name="tools/updates"
        options={{ title: t("tools.updates") }}
      />
      <Stack.Screen name="tools/admin" options={{ title: t("tools.admin") }} />
      <Stack.Screen name="feature/[id]" options={{ title: "" }} />
    </Stack>
  );
}
