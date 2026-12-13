import { EmergencyLink } from '@/components/safety-bar';
import { router } from "expo-router";
import { Text, View } from "react-native";

import { GlassButton, GlassCard } from "@/components/glass";
import { PersonSwitcher } from "@/components/person-switcher";
import { Hero, Screen } from "@/components/ui";
import {
  LearnedCard,
  LinkRow,
  UndoBar,
  useRowTitle,
  YouHeader,
} from "@/components/you-ui";
import { Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import { usePeople } from "@/lib/people";
import { QUIET_KINDS, useYou, YOU_KINDS } from "@/lib/you";

/**
 * The You tab: everything the app knows about the chosen person, read from the record (v2 tables).
 * "Things I learned" first (suggestions to confirm or reject), then each part of the record with a
 * short preview; every fact can be changed or deleted on its own page and shows where it came from.
 */
export default function YouScreen() {
  const c = useTheme();
  const t = useT();
  const { people, active } = usePeople();
  const person = people.find((p) => p.id === active);
  const { data } = useYou(active);
  const rowTitle = useRowTitle();

  return (
    <Screen>
      <EmergencyLink style={{ alignSelf: 'flex-end' }} />
      <Hero
        key="hero"
        title={person && person.id !== "me" ? person.name : t("you.title")}
        subtitle={t("you.sub")}
      />
      <PersonSwitcher key="who" />
      <View key="tell" style={{ gap: 6 }}>
        <GlassButton
          testID="you-tell"
          title={t("you.tellBtn")}
          icon="mic.fill"
          size="lg"
          onPress={() => router.push("/you/tell" as never)}
        />
        <Text
          style={[
            Type.footnote,
            { color: c.textSecondary, textAlign: "center" },
          ]}
        >
          {t("you.tellBtnSub")}
        </Text>
        <GlassButton
          testID="you-visit"
          title={t("you.visitBtn")}
          icon="stethoscope"
          variant="glass"
          onPress={() => router.push("/you/visit" as never)}
        />
      </View>
      <View key="top" style={{ gap: 16 }}>
        {data ? <YouHeader data={data} personId={active} /> : null}
        <UndoBar />
        {data ? <LearnedCard rows={data.pending} /> : null}
      </View>

      <View key="record">
        <GlassCard padding={14} gap={0} testID="you-record">
          {YOU_KINDS.filter(
            (k) => !QUIET_KINDS.includes(k) || (data?.[k]?.length ?? 0) > 0,
          ).map((k, i) => {
            const rows = data?.[k] ?? [];
            const preview = rows.slice(0, 3).map(rowTitle).join(", ");
            return (
              <LinkRow
                key={k}
                first={i === 0}
                testID={`you-kind-${k}`}
                title={t(`you.k_${k}` as never)}
                badge={rows.length || undefined}
                sub={
                  preview
                    ? preview + (rows.length > 3 ? "…" : "")
                    : t(`you.why_${k}` as never)
                }
                onPress={() => router.push(`/you/${k}` as never)}
              />
            );
          })}
        </GlassCard>
      </View>

      <View key="links">
        <GlassCard padding={14} gap={0}>
          <LinkRow
            first
            testID="you-emergency"
            title={t("you.emergency")}
            sub={t("you.emergencySub")}
            onPress={() => router.push("/tools/emergency")}
          />
          <LinkRow
            testID="you-lab-results"
            title={t("labres.youLink")}
            sub={t("labres.youLinkSub")}
            onPress={() => router.push("/tools/lab-results" as never)}
          />
          <LinkRow
            testID="you-list"
            title={t("you.list")}
            sub={t("you.listSub")}
            onPress={() => router.push("/build")}
          />
          <LinkRow
            testID="you-interview"
            title={t("you.interview")}
            sub={t("you.interviewSub")}
            onPress={() => router.push("/tools/interview")}
          />
        </GlassCard>
      </View>

      <GlassCard key="privacy" gap={6} testID="you-privacy">
        <Text
          accessibilityRole="header"
          style={[Type.headline, { color: c.text }]}
        >
          {t("you.privacyTitle")}
        </Text>
        <Text style={[Type.subheadline, { color: c.textSecondary }]}>
          {t("you.privacyBody")}
        </Text>
        <View>
          <Text
            accessibilityRole="link"
            onPress={() => router.push("/more")}
            style={[
              Type.subheadline,
              { color: c.link, fontWeight: "600", paddingVertical: 8 },
            ]}
          >
            {t("you.privacyMore")} ›
          </Text>
        </View>
      </GlassCard>
    </Screen>
  );
}
