import { Stack } from "expo-router";

import { useStackOptions } from "@/components/stack-options";
import { useT } from "@/i18n";

export const unstable_settings = { anchor: "you/index" };

/** The My Care tab (was You and My Care): the map and the record, each part of it, and the health list (/build and /map keep their old URLs). */
export default function YouLayout() {
  const t = useT();
  const opts = useStackOptions();
  return (
    <Stack screenOptions={opts}>
      <Stack.Screen name="you/index" options={{ title: t("tools.tabMapTitle") }} />
      <Stack.Screen name="map" options={{ headerShown: false }} />
      <Stack.Screen name="you/[kind]" options={{ title: "" }} />
      <Stack.Screen name="you/tell" options={{ title: t("you.tellBtn") }} />
      <Stack.Screen name="you/visit" options={{ title: t("you.visitHeader") }} />
      <Stack.Screen name="you/care-team" options={{ title: t("care.careTeam") }} />
      <Stack.Screen name="you/doctor/[id]" options={{ title: "" }} />
      <Stack.Screen name="you/doctor-add" options={{ title: t("care.addDoctor") }} />
      <Stack.Screen name="you/request-labs" options={{ title: t("care.reqTitle") }} />
      <Stack.Screen name="you/checkin" options={{ title: t("care.ciTitle") }} />
      <Stack.Screen name="you/profile" options={{ title: t("care.profileTitle") }} />
      <Stack.Screen name="you/premium-search" options={{ title: t("care.premium") }} />
      <Stack.Screen name="you/web-research" options={{ title: t("webres.title") }} />
      <Stack.Screen name="you/find-specialist" options={{ title: t("care.fsTitle") }} />
      <Stack.Screen name="you/source/[id]" options={{ title: t("care.sourceTitle") }} />
      <Stack.Screen name="build" options={{ title: t("you.list") }} />
    </Stack>
  );
}
