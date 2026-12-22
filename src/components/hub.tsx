import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Text, View } from "react-native";

import { Blocks } from "@/components/blocks";
import { TelehealthOptions } from "@/components/doctor-ui";
import {
  FeatureList,
  IconBadge,
  toolName,
  toolTagline,
} from "@/components/feature-ui";
import { GlassButton, GlassCard, PressableScale } from "@/components/glass";
import { HubAgent } from "@/components/hub-agent";
import { LabsAskCard } from "@/components/blood-card";
import { LabPicksTop } from "@/components/lab-picks";
import { LatestLabAnalysis } from "@/components/latest-lab-analysis";
import { NextStepCard } from "@/components/next-step";
import { HubMedPrices, MedicinePriceTop, RanOutCard } from "@/components/medicine-prices";
import { DoctorSnapLinks, MedicineSnapLinks } from "@/components/snap-links";
import { openLink } from "@/components/rich-text";

const CIRCLE_URL = "https://www.circlemedical.com/";
import { Disclosure, Screen } from "@/components/ui";
import { Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { translateOr, useT, type TFn } from "@/i18n";
import { costText, isNight, teleVars } from "@/lib/care-costs";
import { content, getSection, plain, type Block } from "@/lib/content";
import { dbAvailable } from "@/lib/db";
import { pickRuns, useLang, type Lang } from "@/lib/i18n";
import { getNeed, hubTools, type HubId } from "@/lib/needs";
import { useNextSteps } from "@/lib/next-steps/use-next-steps";
import { usePeople } from "@/lib/people";
import { loadForm } from "@/lib/profile";
import { usePromise } from "@/lib/promises";
import { careContacts, contactEvents } from "@/lib/repo";
import { loadCareTeam, nameWithCredential, type CareMember } from "@/lib/care-team";
import { loadYou } from "@/lib/you";
import { localeOf } from "@/lib/format";

type Card = {
  key: string;
  title: string;
  sub: string;
  sf: string;
  route: string | { pathname: string; params: Record<string, string> };
};

// Lab result keys and plan wording → the test picker's ids.
const LAB_KEY: Record<string, string> = {
  a1c: "a1c",
  glu: "a1c",
  ldl: "lipid",
  hdl: "lipid",
  tg: "lipid",
  chol: "lipid",
  egfr: "cmp",
  creat: "cmp",
  tsh: "tsh",
  vitd: "vitd",
  b12: "b12",
};
const testName = (id: string, lang: Lang) =>
  translateOr(`labs.t_${id}`, lang, id.toUpperCase());

/**
 * "For you": up to 3 cards built from the person's confirmed record (never from suggestions), each
 * with a next step. This is where filling in the profile visibly changes the hub (B-042).
 */
async function forYou(
  hub: HubId,
  personId: string,
  t: TFn,
  lang: Lang,
): Promise<Card[]> {
  const [form, you] = await Promise.all([
    loadForm(personId),
    loadYou(personId),
  ]);
  const out: Card[] = [];
  const on = form?.on ?? [];
  const noIns = on.includes("i_none");
  if (hub === "medicine") {
    for (const m of you.meds.slice(0, 3))
      out.push({
        key: `med-${m.id}`,
        title: t("tools.fyMedPrice", { name: m.title }),
        sub: t("tools.fyMedPriceSub"),
        sf: "pills",
        route: {
          pathname: "/tools/cheaper",
          params: { q: m.values.raw_text || m.title },
        },
      });
    if (!you.meds.length)
      out.push({
        key: "add-med",
        title: t("tools.fyAddMed"),
        sub: t("tools.fyAddMedSub"),
        sf: "plus.circle",
        route: "/you/meds",
      });
  }
  if (hub === "doctor") {
    if (form && (form.age || on.some((x) => x.startsWith("c_"))))
      out.push({
        key: "triage",
        title: t("tools.fyTriage"),
        sub: t("tools.fyTriageSub"),
        sf: "stethoscope",
        route: "/tools/triage",
      });
    if (dbAvailable) {
      const last = (await contactEvents.list(personId, { limit: 5 })).find(
        (e) => e.kind === "visit" || e.kind === "telehealth",
      );
      const who = last?.contact_id
        ? await careContacts.get(last.contact_id)
        : null;
      if (last && who) {
        const when = new Date(last.at).toLocaleDateString(
          localeOf(lang),
          { month: "long", day: "numeric" },
        );
        out.push({
          key: "follow",
          title: t("tools.fyFollow", { name: who.name }),
          sub: t("tools.fyFollowSub", { when }),
          sf: "calendar",
          route: "/tools/visit-prep",
        });
      }
    }
    if (noIns || on.includes("i_under"))
      out.push({
        key: "coverage",
        title: t("tools.fyCoverage"),
        sub: t("tools.fyCoverageSub"),
        sf: "checkmark.shield",
        route: "/tools/coverage",
      });
    // Sliding-scale clinics are an option, not the first answer: the video visit card above the hub is.
    if (noIns)
      out.push({
        key: "chc",
        title: t("tools.fyChc"),
        sub: t("tools.fyChcSub"),
        sf: "cross.case",
        route: "/tools/nearby?inperson=1",
      });
  }
  if (hub === "labs") {
    for (const l of you.labs.slice(0, 2)) {
      const id = LAB_KEY[l.values.test_key] ?? "";
      const value = [l.values.value_text, l.values.unit]
        .filter(Boolean)
        .join(" ");
      out.push({
        key: `lab-${l.id}`,
        title: t("tools.fyLabLast", {
          name: id ? testName(id, lang) : l.title.toUpperCase(),
          value,
        }),
        sub: t("tools.fyLabLastSub"),
        sf: "chart.bar",
        route: {
          pathname: "/tools/lab-tests",
          params: id ? { test: id, result: l.values.value_text } : {},
        },
      });
    }
    // What they are due for, with prices, is in LabPicksTop.
  }
  return out.slice(0, 3);
}

function SectionLabel({ children }: { children: string }) {
  const c = useTheme();
  return (
    <Text
      accessibilityRole="header"
      style={[
        Type.footnote,
        {
          color: c.textSecondary,
          fontWeight: "700",
          textTransform: "uppercase",
          letterSpacing: 0.6,
        },
      ]}
    >
      {children}
    </Text>
  );
}

/**
 * One hub, the same shape for all three promises (B-136): Start here → For you → Also helps (≤4)
 * → Learn (≤3), with 911/988 pinned on Doctor. Everything listed comes from data: features.ts
 * (promise, tier, order), needs.ts (words and links) and the person's record.
 */
export function Hub({ id }: { id: HubId }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const p = usePromise(id);
  const next = useNextSteps(id);
  const { people, active } = usePeople();
  const person = people.find((x) => x.id === active);
  const [cards, setCards] = useState<Card[]>([]);
  // Their own doctor (primary first; not a telehealth service): shown above the video-visit card.
  const [myDoc, setMyDoc] = useState<CareMember | null>(null);
  // "See a doctor by video" (picked in onboarding, pinned to Home) opens this hub with the options showing.
  const { tele } = useLocalSearchParams<{ tele?: string }>();
  const [showTele, setShowTele] = useState(id === "doctor" && tele === "1");
  const need = getNeed(id)!;
  const tools = hubTools(id);
  const start = tools.start;
  // Labs: "I have results, explain them" (Add lab results) sits at the top of the page, so it isn't repeated here.
  const also = id === "labs" ? tools.also.filter((f) => f.id !== "labphoto") : tools.also;

  useFocusEffect(
    useCallback(() => {
      let live = true;
      forYou(id, active, t, lang)
        .then((x) => live && setCards(x))
        .catch((e) => console.warn("hub for-you", e));
      if (id === "doctor" && dbAvailable)
        loadCareTeam(active)
          .then((team) => {
            const docs = team.filter((m) => m.kind !== "telehealth" && m.kind !== "lab" && m.kind !== "pharmacy");
            if (live) setMyDoc(docs.find((m) => m.isPrimary) ?? docs[0] ?? null);
          })
          .catch(() => live && setMyDoc(null));
      return () => {
        live = false;
      };
    }, [id, active, t, lang]),
  );

  const startTitle = need.startTitleKey
    ? t(need.startTitleKey)
    : start
      ? toolName(start, lang)
      : "";
  const startSub = need.startSubKey
    ? t(need.startSubKey)
    : start
      ? toolTagline(start, lang)
      : "";

  const body = (
    <Screen noTopInset>
      <Stack.Screen key="opts" options={{ title: p.name }} />
      <View key="head">
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <IconBadge sf={p.sf} emoji={p.emoji} tint={need.tint} size={52} />
          <View style={{ flex: 1 }}>
            <Text
              style={[Type.title2, { color: c.text }]}
              accessibilityRole="header"
            >
              {p.name}
            </Text>
            <Text
              style={[Type.subheadline, { color: p.accent, fontWeight: "600" }]}
            >
              {p.subline}
            </Text>
          </View>
        </View>
      </View>

      {/* Doctor leads with "Where to go now" (someone may be sick right now), with the 911 line above it.
          Medicine and Labs start in their top cards: no second "Start here" further down. */}
      {id === "doctor" ? (
        <View key="start" style={{ gap: 8 }}>
          <Text style={[Type.body, { color: c.text }]}>{t(need.introKey)}</Text>
          {start ? (
            <View style={{ gap: 8 }}>
              <SectionLabel>{t("tools.startHere")}</SectionLabel>
              <GlassCard tint={need.tint} gap={10}>
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
                >
                  <IconBadge
                    sf={start.sf}
                    emoji={start.icon}
                    tint={need.tint}
                    size={44}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={[Type.title3, { color: c.text }]}>
                      {startTitle}
                    </Text>
                    <Text style={[Type.subheadline, { color: c.textSecondary }]}>
                      {startSub}
                    </Text>
                  </View>
                </View>
                <GlassButton
                  testID="hub-start"
                  title={id === "doctor" ? t("doctor.start") : t("tools.start")}
                  size="lg"
                  onPress={() => router.push(start.route as never)}
                />
              </GlassCard>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* What this person could do next here, and why. Labs has its own (LabPicksTop). Always in the list, so Screen's stagger stays fixed. */}
      {id !== "labs" ? (
        <View key="next">
          <NextStepCard next={next} />
        </View>
      ) : null}

      {id === "doctor" ? (
        <View key="tele" style={{ gap: 12 }}>
          {/* Their own doctor first (owner: once a doctor is picked, don't keep pushing generic telehealth). */}
          {myDoc ? (
            <GlassCard tint="primary" gap={10} testID="hub-my-doctor">
              <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
                {t("doctor.myDocTop", { name: nameWithCredential(myDoc) })}
              </Text>
              <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t("doctor.myDocSub")}</Text>
              {myDoc.phone.trim() ? (
                <GlassButton
                  testID="hub-my-doctor-call"
                  title={t("doctor.myDocCall")}
                  icon="phone.fill"
                  size="lg"
                  variant="primary"
                  onPress={() => openLink(`tel:${myDoc.phone.replace(/[^\d+]/g, "")}`)}
                />
              ) : null}
              <GlassButton
                testID="hub-my-doctor-open"
                title={t("doctor.myDocOpen")}
                icon="person.crop.circle"
                variant={myDoc.phone.trim() ? "glass" : "primary"}
                onPress={() => router.push(`/you/doctor/${myDoc.id}` as never)}
              />
            </GlassCard>
          ) : null}
          <GlassCard tint={myDoc ? undefined : need.tint} gap={10} testID="hub-tele">
            <Text
              accessibilityRole="header"
              style={[Type.title3, { color: c.text }]}
            >
              {t(myDoc ? "doctor.teleTopOwn" : "doctor.teleTop", { cost: costText("tele", t).toLowerCase() })}
            </Text>
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>
              {t("doctor.teleTopSub")}
            </Text>
            {/* Circle Medical first (Dr. Lee's pick): a regular doctor by video, cash or many insurance plans. Its price is
                said before its button, as one choice that costs more than the one-time visits in the headline. */}
            <Text style={[Type.subheadline, { color: c.text }]} testID="hub-tele-circle-note">
              {t("doctor.teleCircleNote", teleVars())}
            </Text>
            <GlassButton
              testID="hub-tele-circle"
              title={t("doctor.teleCircleBtn")}
              icon="video.fill"
              size="lg"
              variant={myDoc ? "glass" : "primary"}
              onPress={() => openLink(CIRCLE_URL)}
            />
            <GlassButton
              testID="hub-tele-start"
              title={showTele ? t("doctor.teleTopHide") : t("doctor.teleTopMore")}
              icon="list.bullet"
              variant="glass"
              onPress={() => setShowTele((v) => !v)}
            />
            {showTele ? <TelehealthOptions night={isNight()} /> : null}
          </GlassCard>
          <DoctorSnapLinks />
        </View>
      ) : null}

      {id === "medicine" ? (
        <View key="price">
          <MedicinePriceTop tint={need.tint} />
        </View>
      ) : null}

      {id === "medicine" ? (
        <View key="ranout" style={{ gap: 12 }}>
          <RanOutCard />
          <MedicineSnapLinks />
        </View>
      ) : null}

      {/* Labs leads with buttons, not typing: the three big tests, and what this person is due for. */}
      {id === "labs" ? (
        <View key="labsPicks">
          <LabPicksTop />
        </View>
      ) : null}

      {id === "labs" ? (
        <View key="labsAnalysis">
          <LatestLabAnalysis testID="hub-labs-analysis" />
        </View>
      ) : null}

      {id === "labs" ? (
        <View key="labsTop" style={{ gap: 12 }}>
          {start ? (
            <GlassButton testID="hub-start" title={t("labpick.one")} icon="list.bullet.clipboard" variant="glass" onPress={() => router.push(start.route as never)} />
          ) : null}
          <Disclosure title={t("labpick.otherWays")} testID="hub-labs-top">
            <View style={{ gap: 10 }}>
              {(need.links ?? []).map((l, i) => (
                <GlassButton
                  key={l.url}
                  testID={`hub-lab-site-${i}`}
                  title={t(l.url.includes("jasonhealth") ? "tools.labsTopJason" : l.url.includes("labcorp") ? "tools.labsTopLabcorp" : "tools.labsTopQuest")}
                  variant="glass"
                  onPress={() => openLink(l.url)}
                />
              ))}
              <Text style={[Type.footnote, { color: c.textSecondary }]}>{t("tools.labsTopNote")}</Text>
            </View>
          </Disclosure>
        </View>
      ) : null}

      {id === "labs" ? (
        <View key="askLabs">
          <LabsAskCard />
        </View>
      ) : null}

      {/* The assistant sits right under the top card, on the first screen. */}
      <View key="agent">
        <HubAgent hub={id} />
      </View>

      {/* One stable block: "For you" loads later, and Screen's stagger animation needs a fixed list of children. */}
      <View key="sections" style={{ gap: 16 }}>
        {cards.length ? (
          <View key="foryou" style={{ gap: 8 }}>
            <SectionLabel>
              {person && person.id !== "me"
                ? t("tools.forName", { name: person.name })
                : t("tools.forYou")}
            </SectionLabel>
            <GlassCard padding={14} gap={0} testID="hub-for-you">
              {cards.map((it, i) => (
                <PressableScale
                  key={it.key}
                  testID={`hub-fy-${it.key}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${it.title}. ${it.sub}`}
                  haptic="selection"
                  onPress={() => router.push(it.route as never)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    paddingVertical: 10,
                    minHeight: 56,
                    borderTopWidth: i ? 0.5 : 0,
                    borderTopColor: c.line,
                  }}
                >
                  <IconBadge
                    sf={it.sf}
                    emoji={p.emoji}
                    tint={need.tint}
                    size={36}
                  />
                  <View style={{ flex: 1, gap: 1 }}>
                    <Text style={[Type.headline, { color: c.text }]}>
                      {it.title}
                    </Text>
                    <Text style={[Type.footnote, { color: c.textSecondary }]}>
                      {it.sub}
                    </Text>
                  </View>
                  <Text
                    accessible={false}
                    style={{ color: c.textSecondary, fontSize: 22 }}
                  >
                    ›
                  </Text>
                </PressableScale>
              ))}
            </GlassCard>
          </View>
        ) : null}

        {id === "medicine" ? (
          <View key="compare">
            <HubMedPrices />
          </View>
        ) : null}

        {need.links?.length && id !== "labs" ? (
          <View key="links" style={{ gap: 8 }}>
            <SectionLabel>{t("tools.orderOwn")}</SectionLabel>
            <GlassCard padding={14} gap={0}>
              {need.links.map((l, i) => (
                <Text
                  key={l.url}
                  accessibilityRole="link"
                  accessibilityHint={t(l.subKey)}
                  onPress={() => openLink(l.url)}
                  style={{
                    paddingVertical: 12,
                    borderTopWidth: i ? 0.5 : 0,
                    borderTopColor: c.line,
                  }}
                >
                  <Text style={[Type.headline, { color: c.link }]}>
                    {t(l.labelKey)} ›
                  </Text>
                  {"\n"}
                  <Text style={[Type.subheadline, { color: c.textSecondary }]}>
                    {t(l.subKey)}
                  </Text>
                </Text>
              ))}
            </GlassCard>
          </View>
        ) : null}

        {also.length ? (
          <View key="also" style={{ gap: 8 }}>
            <SectionLabel>{t("tools.alsoHelps")}</SectionLabel>
            <FeatureList ids={also.map((f) => f.id)} tint={need.tint} />
          </View>
        ) : null}

        {need.safety ? (
          <Disclosure key="911" title={t("safety.whenTo911")}>
            <Blocks blocks={content.home.help as Block[]} />
          </Disclosure>
        ) : null}

        {need.learn.length ? (
          <View key="learn" style={{ gap: 8 }}>
            <SectionLabel>{t("tools.learnMore")}</SectionLabel>
            <GlassCard padding={14} gap={0}>
              {need.learn.slice(0, 3).map((sid, i) => {
                const s = getSection(sid);
                if (!s) return null;
                return (
                  <Text
                    key={sid}
                    accessibilityRole="link"
                    onPress={() => router.push(`/guide/${sid}`)}
                    style={[
                      Type.headline,
                      {
                        color: c.link,
                        paddingVertical: 12,
                        borderTopWidth: i ? 0.5 : 0,
                        borderTopColor: c.line,
                      },
                    ]}
                  >
                    {plain(pickRuns([{ t: s.title }], s.titleTr, lang))} ›
                  </Text>
                );
              })}
            </GlassCard>
          </View>
        ) : null}
      </View>
    </Screen>
  );
  // The header's "Emergency?" link is the one way in here; no second floating button.
  return body;
}
