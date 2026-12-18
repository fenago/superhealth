import { Stack } from "expo-router";

import { sharedScreens } from "@/components/shared-screens";
import { useStackOptions } from "@/components/stack-options";
import { useT } from "@/i18n";
import { t as tc, useLang } from "@/lib/i18n";

export const unstable_settings = { anchor: "more/index" };

/**
 * The More tab: account, language, AI choice, settings, privacy, and the Learn guide (folded in
 * from the old Learn tab). Route groups keep the old URLs: /more/… and /guide/… still work.
 */
export default function MoreLayout() {
  const { lang } = useLang();
  const t = useT();
  const opts = useStackOptions();
  return (
    <Stack screenOptions={opts}>
      <Stack.Screen
        name="more/index"
        options={{ headerShown: false, title: t("tools.tabMore") }}
      />
      <Stack.Screen name="more/[id]" options={{ title: "" }} />
      <Stack.Screen name="more/report" options={{ title: t("tools.report") }} />
      <Stack.Screen
        name="more/account"
        options={{ title: t("tools.account") }}
      />
      <Stack.Screen
        name="more/sign-in"
        options={{ title: t("tools.signIn"), presentation: "modal" }}
      />
      <Stack.Screen name="more/plus" options={{ title: t("tools.plus") }} />
      <Stack.Screen name="more/backup" options={{ title: t("backup.title") }} />
      <Stack.Screen name="more/about-app" options={{ title: t("about.title") }} />
      <Stack.Screen name="more/how-it-works" options={{ title: t("how.title") }} />
      <Stack.Screen name="more/learn" options={{ title: t("learn.title") }} />
      <Stack.Screen name="more/learned" options={{ title: t("learn.reviewTitle") }} />
      <Stack.Screen name="more/model-scores" options={{ title: t("learn.scoreTitle") }} />
      <Stack.Screen name="more/language" options={{ title: t("language.title") }} />
      <Stack.Screen name="more/auth" options={{ title: t("tools.signIn") }} />
      <Stack.Screen name="guide/index" options={{ title: t("tools.guide") }} />
      <Stack.Screen name="guide/[id]" options={{ title: "" }} />
      <Stack.Screen
        name="guide/full-list"
        options={{ headerShown: false, title: tc("fullList", lang) }}
      />
      <Stack.Screen
        name="guide/search"
        options={{ title: tc("search", lang) }}
      />
      {sharedScreens(t, lang)}
    </Stack>
  );
}
