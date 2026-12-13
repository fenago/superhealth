import { Redirect, router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";

import { GlassButton, GlassCard } from "@/components/glass";
import { Screen } from "@/components/ui";
import { FactRow, RowForm, UndoBar } from "@/components/you-ui";
import { Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import { usePeople } from "@/lib/people";
import { FIELDS, isYouKind, useYou } from "@/lib/you";

/** One part of the record (medicines, allergies…): every fact with its source, Edit and Delete, and Add. */
export default function YouKindScreen() {
  const c = useTheme();
  const t = useT();
  const { kind } = useLocalSearchParams<{ kind: string }>();
  const { active } = usePeople();
  const { data } = useYou(active);
  const [adding, setAdding] = useState(false);
  if (!isYouKind(kind)) return <Redirect href={"/you" as never} />;
  const rows = data?.[kind] ?? [];
  const canAdd = FIELDS[kind].length > 0;

  return (
    <Screen noTopInset>
      <Stack.Screen
        key="opts"
        options={{ title: t(`you.k_${kind}` as never) }}
      />
      <Text key="why" style={[Type.body, { color: c.textSecondary }]}>
        {t(`you.why_${kind}` as never)}
      </Text>
      {/* One stable block, so adding or deleting doesn't reshuffle Screen's entrance animation. */}
      <View key="body" style={{ gap: 16 }}>
        <UndoBar key="undo" />
        {data && !rows.length ? (
          <Text key="none" style={[Type.body, { color: c.text }]}>
            {kind === "documents"
              ? `${t("you.documentsNote")} ${t("you.noPhotosYet")}`
              : t("you.none")}
          </Text>
        ) : null}
        {rows.length ? (
          <GlassCard
            key="list"
            padding={14}
            gap={0}
            testID={`you-list-${kind}`}
          >
            {rows.map((r, i) => (
              <FactRow key={r.id} row={r} personId={active} first={i === 0} />
            ))}
          </GlassCard>
        ) : null}
        {canAdd ? (
          adding ? (
            <RowForm
              key="form"
              kind={kind}
              personId={active}
              onDone={() => setAdding(false)}
            />
          ) : (
            <GlassButton
              key="add"
              testID="you-add"
              title={t(`you.a_${kind}` as never)}
              icon="plus"
              onPress={() => setAdding(true)}
            />
          )
        ) : null}
        {kind === "meds" ? (
          <GlassButton
            key="scan"
            title={t("you.scanMed")}
            variant="glass"
            icon="camera"
            onPress={() => router.push("/tools/pill-scan" as never)}
          />
        ) : null}
        {kind === "labs" ? (
          <GlassButton
            key="snap"
            title={t("you.snapLab")}
            variant="glass"
            icon="camera"
            onPress={() => router.push("/tools/lab-photo" as never)}
          />
        ) : null}
      </View>
    </Screen>
  );
}
