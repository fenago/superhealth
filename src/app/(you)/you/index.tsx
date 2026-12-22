import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

import { ArrangeSheet, CareSection, HiddenLine } from "@/components/arrange-care";
import { BasicsCard } from "@/components/basics-card";
import { ActionPill, useFmtDate } from "@/components/care-ui";
import { GlassButton, GlassCard } from "@/components/glass";
import { NextQuestionCard } from "@/components/model-notes";
import { PersonSwitcher } from "@/components/person-switcher";
import { AtAGlance, NextSteps, recordSections, RecordsSummary, urgentCues } from "@/components/you-dashboard";
import GraphScreen from "@/app/(home,you,map,more,ask)/tools/graph";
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
import {
  applyLayout,
  CARE_SECTIONS,
  moveSection,
  saveCareLayout,
  setSectionCollapsed,
  setSectionHidden,
  useCareLayout,
  type CareSectionId,
} from "@/lib/my-care-layout";
import { usePeople } from "@/lib/people";
import { useCare } from "@/lib/use-care";
import { QUIET_KINDS, YOU_KINDS } from "@/lib/you";

const isSection = (x: unknown): x is CareSectionId => typeof x === "string" && (CARE_SECTIONS as readonly string[]).includes(x);

/**
 * My Care: urgent cues pinned first, whose care, a short summary of the record (medicines, conditions, latest
 * results, care team), then search, Body basics, Emergency, what needs you, then the person's own order of sections (Arrange My Care,
 * lib/my-care-layout.ts): Next step, Your basics (up front: height, weight, BMI, blood pressure, blood type),
 * Your care at a glance, the Health map, Tell me about you, the record in parts (last visit, medicines,
 * supplements, conditions and allergies, labs, documents, about you), the full record, links, control and
 * privacy. Each folds to its title and a count, moves up or down, or hides (listed at the bottom so nothing is
 * lost). Urgent cues and Emergency are pinned at the top and can't be hidden.
 * ?arrange=1 opens the sheet; ?arrange=<section> asks "Move <section> to the top?" (the AI's arrangecare skill).
 */
export default function YouScreen() {
  const c = useTheme();
  const t = useT();
  const fmt = useFmtDate();
  const { active } = usePeople();
  const { data, care } = useCare(active);
  const rowTitle = useRowTitle();
  const saved = useCareLayout();
  const params = useLocalSearchParams<{ arrange?: string }>();
  const [sheet, setSheet] = useState<{ open: boolean; focus: string | null }>({ open: false, focus: null });
  const [ask, setAsk] = useState<CareSectionId | null>(null);
  // A new ?arrange= link: act on it once (during render, React's pattern for state that follows a prop), then clear it.
  const [seen, setSeen] = useState<string | undefined>(undefined);
  if (params.arrange !== seen) {
    setSeen(params.arrange);
    if (isSection(params.arrange)) setAsk(params.arrange);
    else if (params.arrange) setSheet({ open: true, focus: null });
  }
  useEffect(() => {
    if (params.arrange) router.setParams({ arrange: undefined });
  }, [params.arrange]);
  // Everything saved for this person (each part of the record), for "N things on your map".
  const total = YOU_KINDS.reduce((n, k) => n + (data?.[k]?.length ?? 0), 0);
  const urgent = care ? urgentCues(care) : [];

  const NAMES: Record<CareSectionId, string> = {
    next: t("care.nextStep"),
    basics: t("care.profileTitle"),
    glance: t("care.yourCare"),
    map: t("care.mapTitle"),
    tell: t("you.tellBtn"),
    visit: t("care.lastVisit"),
    meds: t("care.medicines"),
    supps: t("care.supplements"),
    conditions: t("care.arCondAll"),
    labs: t("care.latestLabs"),
    docs: t("care.documents"),
    about: t("care.aboutYou"),
    record: t("care.everything"),
    links: t("care.arLinks"),
    control: t("care.ctlTitle"),
    privacy: t("you.privacyTitle"),
  };
  const layout = applyLayout(CARE_SECTIONS, saved);
  const fold = (id: string, on: boolean) => saveCareLayout(setSectionCollapsed(CARE_SECTIONS, saved, id, on)).catch(() => {});
  const openRecord = () => {
    saveCareLayout(setSectionCollapsed(CARE_SECTIONS, setSectionHidden(CARE_SECTIONS, saved, "record", false), "record", false)).catch(() => {});
  };
  const moveToTop = (id: CareSectionId) => {
    const shown = setSectionCollapsed(CARE_SECTIONS, setSectionHidden(CARE_SECTIONS, saved, id, false), id, false);
    saveCareLayout(moveSection(CARE_SECTIONS, shown, id, "top")).catch(() => {});
    setAsk(null);
  };

  /** Each section: title count, one header action, and what it shows (null: nothing yet, left out). */
  const sections = (mapPart: ReactNode): Record<CareSectionId, { count?: number | string; action?: { label: string; onPress: () => void }; body: ReactNode | null }> => {
    const rec = data && care ? recordSections(data, care, { c, t, fmt }) : null;
    const restCues = care ? care.cues.length - urgent.length : 0;
    const fromRec = (id: "visit" | "meds" | "supps" | "conditions" | "labs" | "docs" | "about") => (rec ? { count: rec[id].count, action: rec[id].action, body: rec[id].body } : { body: null });
    return {
      next: {
        count: restCues || undefined,
        body: care && (restCues || (care.checkInDue && care.questions.length)) ? <NextSteps care={care} only="rest" head={false} /> : null,
      },
      basics: { action: { label: t("care.seeAll"), onPress: () => router.push("/you/profile" as never) }, body: <BasicsCard personId={active} /> },
      glance: { body: data && care ? <AtAGlance data={data} care={care} head={false} /> : null },
      map: { body: mapPart },
      tell: {
        body: (
          // Telling the app about yourself is how it learns: talk, type, or what the doctor said.
          <GlassCard gap={8} padding={14} testID="you-tell-card">
            <Text style={[Type.footnote, { color: c.textSecondary }]}>{t("you.tellTopSub")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
              <GlassButton testID="you-tell-talk" title={t("you.tellTalk")} icon="mic.fill" onPress={() => router.push("/you/tell?talk=1" as never)} style={{ flexGrow: 1 }} />
              <GlassButton testID="you-tell" title={t("you.tellType")} icon="keyboard" variant="glass" onPress={() => router.push("/you/tell" as never)} style={{ flexGrow: 1 }} />
            </View>
            <Pressable testID="you-visit" accessibilityRole="button" onPress={() => router.push("/you/visit" as never)} style={{ minHeight: 44, justifyContent: "center" }}>
              <Text style={{ color: c.link, fontWeight: "700" }}>{t("you.visitBtn")} ›</Text>
            </Pressable>
          </GlassCard>
        ),
      },
      visit: fromRec("visit"),
      meds: fromRec("meds"),
      supps: fromRec("supps"),
      conditions: fromRec("conditions"),
      labs: fromRec("labs"),
      docs: fromRec("docs"),
      about: fromRec("about"),
      record: {
        count: total || undefined,
        body: data ? (
          <View style={{ gap: 12 }}>
            <YouHeader data={data} personId={active} />
            <GlassCard padding={14} gap={0} testID="you-record">
              {YOU_KINDS.filter((k) => !QUIET_KINDS.includes(k) || (data[k]?.length ?? 0) > 0).map((k, i) => {
                const rows = data[k] ?? [];
                const preview = rows.slice(0, 3).map(rowTitle).join(", ");
                return (
                  <LinkRow
                    key={k}
                    first={i === 0}
                    testID={`you-kind-${k}`}
                    title={t(`you.k_${k}` as never)}
                    badge={rows.length || undefined}
                    sub={preview ? preview + (rows.length > 3 ? "…" : "") : t(`you.why_${k}` as never)}
                    onPress={() => router.push(`/you/${k}` as never)}
                  />
                );
              })}
            </GlassCard>
          </View>
        ) : null,
      },
      links: {
        body: (
          <GlassCard padding={14} gap={0}>
            <LinkRow first testID="you-lab-results" title={t("labres.youLink")} sub={t("labres.youLinkSub")} onPress={() => router.push("/tools/lab-results" as never)} />
            <LinkRow testID="you-list" title={t("you.list")} sub={t("you.listSub")} onPress={() => router.push("/build")} />
            <LinkRow testID="you-interview" title={t("you.interview")} sub={t("you.interviewSub")} onPress={() => router.push("/tools/interview")} />
          </GlassCard>
        ),
      },
      // The map is theirs: what's in it, where it lives, and every control in one place.
      control: {
        body: (
          <GlassCard gap={4} padding={14} testID="map-control">
            <Text style={[Type.subheadline, { color: c.text, fontWeight: "600" }]}>
              {t("care.ctlCount", { n: String(total) })}
              {data?.pending.length ? ` · ${t("care.ctlWaiting", { n: String(data.pending.length) })}` : ""}
            </Text>
            <Text style={[Type.footnote, { color: c.textSecondary, marginBottom: 6 }]}>{t("care.ctlWhere")}</Text>
            <LinkRow first testID="ctl-share" title={t("care.ctlShare")} sub={t("care.ctlShareSub")} onPress={() => router.push("/tools/doctor-report" as never)} />
            <LinkRow testID="ctl-learn" title={t("care.ctlLearn")} sub={t("care.ctlLearnSub")} onPress={() => router.push("/more/learn" as never)} />
            <LinkRow testID="ctl-fix" title={t("care.ctlFix")} sub={t("care.ctlFixSub")} onPress={openRecord} />
            <LinkRow testID="ctl-erase" title={t("care.ctlErase")} sub={t("care.ctlEraseSub")} onPress={() => router.push("/more" as never)} />
          </GlassCard>
        ),
      },
      privacy: {
        body: (
          <GlassCard gap={6} testID="you-privacy">
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t("you.privacyBody")}</Text>
            <View>
              <Text accessibilityRole="link" onPress={() => router.push("/more")} style={[Type.subheadline, { color: c.link, fontWeight: "600", paddingVertical: 8 }]}>
                {t("you.privacyMore")} ›
              </Text>
            </View>
          </GlassCard>
        ),
      },
    };
  };

  const arranged = ({ map }: { map: ReactNode }) => {
    const all = sections(map);
    return (
      <>
        {layout.visible.map((id) => {
          const s = all[id as CareSectionId];
          if (!s?.body) return null;
          const folded = layout.collapsed.includes(id);
          return (
            <CareSection
              key={id}
              id={id}
              title={NAMES[id as CareSectionId]}
              count={s.count}
              action={s.action}
              folded={folded}
              onFold={() => fold(id, !folded)}
              onMenu={() => setSheet({ open: true, focus: id })}>
              {s.body}
            </CareSection>
          );
        })}
        <HiddenLine names={layout.hidden.map((id) => NAMES[id as CareSectionId])} onShow={() => saveCareLayout({ order: layout.order, collapsed: layout.collapsed, hidden: [] }).catch(() => {})} />
        <View style={{ flexDirection: "row" }}>
          <ActionPill testID="care-arrange" icon="↕" label={t("care.arTitle")} onPress={() => setSheet({ open: true, focus: null })} />
        </View>
      </>
    );
  };

  return (
    <>
      <GraphScreen
        card
        top={
          <View key="who" style={{ gap: 12 }}>
            {/* Pinned at the very top, never hidden or folded: urgent cues (red flags). */}
            {care && urgent.length ? <NextSteps care={care} only="urgent" head={false} /> : null}
            <PersonSwitcher />
            {/* Records first (audit B5): medicines, conditions, latest results and care team, before anything else. */}
            {data && care ? <RecordsSummary data={data} care={care} /> : null}
          </View>
        }
        needs={
          <View key="top" style={{ gap: 12 }}>
            {/* Height, weight and the phone checks, right under the record summary. */}
            <GlassButton testID="you-basics-go" title={t("home.topBodyLabel")} icon="scalemass" onPress={() => router.push("/you/profile?edit=1" as never)} />
            {/* Emergency: never hidden or folded. */}
            <GlassCard padding={14} gap={0}>
              <LinkRow first testID="you-emergency" title={t("you.emergency")} sub={t("you.emergencySub")} onPress={() => router.push("/tools/emergency")} />
            </GlassCard>
            <UndoBar />
            {data ? <LearnedCard rows={data.pending} /> : null}
            <NextQuestionCard />
            {ask ? (
              // The AI's "move X to the top" waits for the person's tap.
              <GlassCard gap={8} padding={14} tint="primary" testID="care-ask-move">
                <Text style={[Type.headline, { color: c.text }]}>{t("care.arMoveAsk", { name: NAMES[ask] })}</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <ActionPill primary testID="care-ask-yes" label={t("care.arMove")} onPress={() => moveToTop(ask)} />
                  <ActionPill testID="care-ask-no" label={t("care.arNotNow")} onPress={() => setAsk(null)} />
                </View>
              </GlassCard>
            ) : null}
          </View>
        }
        arrange={arranged}
      />
      <ArrangeSheet visible={sheet.open} focus={sheet.focus} onClose={() => setSheet({ open: false, focus: null })} sections={CARE_SECTIONS} names={NAMES} />
    </>
  );
}
