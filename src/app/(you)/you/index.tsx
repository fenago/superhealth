import { router } from "expo-router";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { GlassButton, GlassCard } from "@/components/glass";
import { PersonSwitcher } from "@/components/person-switcher";
import { AtAGlance, NextSteps, YouDashboard } from "@/components/you-dashboard";
import { ProfileCard } from "@/components/body-card";
import GraphScreen from "@/app/(home)/tools/graph";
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
import { useCare } from "@/lib/use-care";
import { QUIET_KINDS, YOU_KINDS } from "@/lib/you";

/**
 * My Care (was the You tab, merged with the map): search and a Health map card on top (the map opens full
 * screen), what needs you, suggestions to
 * confirm, then telling the app about yourself, next steps and the full record. Before: an actionable dashboard. "Things I learned" to confirm, then Your care (doctor,
 * pharmacy, last visit), next steps with one action each, the check-in and blood type, then compact
 * sections. "Everything" opens the full record (each part with a preview), as before.
 */
export default function YouScreen() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const { data, care } = useCare(active);
  const [everything, setEverything] = useState(false);
  const rowTitle = useRowTitle();
  // Everything saved for this person (each part of the record), for "N things on your map".
  const total = YOU_KINDS.reduce((n, k) => n + (data?.[k]?.length ?? 0), 0);

  return (
    <GraphScreen
      card
      top={<PersonSwitcher key="who" />}
      needs={
      <View key="top" style={{ gap: 12 }}>
        <UndoBar />
        {data ? <LearnedCard rows={data.pending} /> : null}
        {/* What needs you: the recommendations and the check-in, right under search. */}
        {care ? <NextSteps care={care} /> : null}
      </View>

      }
      glance={data && care ? <AtAGlance key="glance" data={data} care={care} /> : null}
      below={
        <>
      {/* Your basics: one row with progress; the form opens on its own screen. */}
      <ProfileCard key="profile" personId={active} />
      {/* Telling the app about yourself is how it learns: one compact card (talk, type, or what the doctor said). */}
      <GlassCard key="tell" gap={8} padding={14} testID="you-tell-card">
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t("you.tellBtn")}
        </Text>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{t("you.tellTopSub")}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          <GlassButton
            testID="you-tell-talk"
            title={t("you.tellTalk")}
            icon="mic.fill"
            onPress={() => router.push("/you/tell?talk=1" as never)}
            style={{ flexGrow: 1 }}
          />
          <GlassButton
            testID="you-tell"
            title={t("you.tellType")}
            icon="keyboard"
            variant="glass"
            onPress={() => router.push("/you/tell" as never)}
            style={{ flexGrow: 1 }}
          />
        </View>
        <Pressable testID="you-visit" accessibilityRole="button" onPress={() => router.push("/you/visit" as never)} style={{ minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontWeight: "700" }}>{t("you.visitBtn")} ›</Text>
        </Pressable>
      </GlassCard>

      <View key="dash">{data && care ? <YouDashboard personId={active} data={data} care={care} /> : null}</View>

      <Pressable
        key="everything-toggle"
        testID="you-everything"
        accessibilityRole="button"
        accessibilityState={{ expanded: everything }}
        onPress={() => setEverything((e) => !e)}
        style={{ minHeight: 44, justifyContent: "center" }}
      >
        <Text style={[Type.headline, { color: c.link }]}>
          {t("care.everything")} {everything ? "▴" : "▾"}
        </Text>
      </Pressable>

      {everything && data ? (
        <View key="header">
          <YouHeader data={data} personId={active} />
        </View>
      ) : null}
      {everything ? <View key="record">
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
      </View> : null}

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

      {/* The map is theirs: what's in it, where it lives, and every control in one place. */}
      <GlassCard key="control" gap={4} padding={14} testID="map-control">
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          {t("care.ctlTitle")}
        </Text>
        <Text style={[Type.subheadline, { color: c.text, fontWeight: "600" }]}>
          {t("care.ctlCount", { n: String(total) })}
          {data?.pending.length ? ` · ${t("care.ctlWaiting", { n: String(data.pending.length) })}` : ""}
        </Text>
        <Text style={[Type.footnote, { color: c.textSecondary, marginBottom: 6 }]}>{t("care.ctlWhere")}</Text>
        <LinkRow first testID="ctl-share" title={t("care.ctlShare")} sub={t("care.ctlShareSub")} onPress={() => router.push("/tools/doctor-report" as never)} />
        <LinkRow testID="ctl-learn" title={t("care.ctlLearn")} sub={t("care.ctlLearnSub")} onPress={() => router.push("/more/learn" as never)} />
        <LinkRow testID="ctl-fix" title={t("care.ctlFix")} sub={t("care.ctlFixSub")} onPress={() => setEverything(true)} />
        <LinkRow testID="ctl-erase" title={t("care.ctlErase")} sub={t("care.ctlEraseSub")} onPress={() => router.push("/more" as never)} />
      </GlassCard>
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
        </>
      }
    />
  );
}
