import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { Icon } from "@/components/calm";
import { TileGrid } from "@/components/feature-tile";
import { HealthResults, useHealthSearch } from "@/components/health-search";
import { toolName, toolTagline } from "@/components/feature-ui";
import { PressableScale } from "@/components/glass";
import { Frost, OnScene, sceneShadow } from "@/components/scene";
import { Disclosure, Muted, Screen } from "@/components/ui";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import { blocksText, plain, sections } from "@/lib/content";
import {
  coreTools,
  FEATURES,
  getFeature,
  isBrowsable,
  moreTools,
  startTool,
  type Feature,
  type ToolPromise,
} from "@/lib/features";
import { pickRuns, useLang } from "@/lib/i18n";
import { INTERVIEW_KEY } from "@/lib/memory";
import { PHONE_CHECKS_ID, phoneChecks } from "@/lib/phone-checks";
import { promiseName, promiseSubline, PROMISES } from "@/lib/promises";
import AsyncStorage from "@/lib/store";

// Learn articles, searchable alongside the tools.
const ARTICLES = sections
  .filter((s) => s.id !== "about" && s.id !== "sources")
  .map((s) => ({
    s,
    text: (s.title + " " + s.sub + " " + blocksText(s.blocks))
      .replace(/\s+/g, " ")
      .toLowerCase(),
  }));

type Tab = "all" | "health" | "tools" | "learn";
const SECTION_ORDER = [
  "doctor",
  "medicine",
  "labs",
  "bills",
  "safety",
] as const satisfies readonly ToolPromise[];

/**
 * Every tool and capability, grouped by what it helps with (features.ts: promise + tier). The three
 * promises and Bills and Safety show their start and core tools (22 in all) as tiles. Everything else
 * (extras, tools merged into another, settings, and things that live in Home or the chat) is listed
 * under "Advanced", closed by default, each with its name, one line and a tap to open it.
 * Search finds all of them. Only dev-only screens are left out of release builds.
 */
export default function Tools() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const [q, setQ] = useState("");
  // The search button at the top of every screen opens this page with the search box ready to type.
  const { search } = useLocalSearchParams<{ search?: string }>();
  const [tab, setTab] = useState<Tab>("all");
  const [interviewed, setInterviewed] = useState(true);
  const needle = q.trim().toLowerCase();

  useFocusEffect(
    useCallback(() => {
      AsyncStorage.getItem(INTERVIEW_KEY).then((v) =>
        setInterviewed(v === "1"),
      );
    }, []),
  );

  const groups = useMemo(
    () =>
      SECTION_ORDER.map((p) => {
        const items = [startTool(p), ...coreTools(p)].filter(
          (f): f is Feature => !!f && !f.mergedInto,
        );
        const title =
          p === "bills"
            ? t("tools.secBills")
            : p === "safety"
              ? t("tools.secSafety")
              : promiseName(p, lang);
        const sub =
          p === "bills"
            ? t("tools.secBillsSub")
            : p === "safety"
              ? t("tools.secSafetySub")
              : promiseSubline(p, lang);
        const sf =
          p === "bills"
            ? "dollarsign.circle"
            : p === "safety"
              ? "shield"
              : PROMISES[p].sf;
        return { key: p, title, sub, sf, items };
      }),
    [t, lang],
  );
  // The phone measurements fold into one "Phone checks" row that opens their own page (audit B4).
  // Search below still finds each one by name.
  const { extras, checkCount } = useMemo(() => {
    const checks = new Set(phoneChecks().map((f) => f.id));
    return {
      extras: moreTools().filter((f) => !checks.has(f.id)),
      checkCount: checks.size,
    };
  }, []);

  // Your own records first (no answering AI: words plus EmbeddingGemma on the phone).
  const health = useHealthSearch(q);
  const hits = useMemo(() => {
    if (needle.length < 2) return null;
    const tools = FEATURES.filter(
      (f) =>
        isBrowsable(f) &&
        [f.title, f.tagline, f.what, toolName(f, lang), toolTagline(f, lang)]
          .join(" ")
          .toLowerCase()
          .includes(needle),
    );
    const learn = ARTICLES.filter((a) => a.text.includes(needle)).map(
      (a) => a.s,
    );
    return { tools, learn };
  }, [needle, lang]);

  return (
    <Screen noTopInset>
      <View key="title" style={{ gap: 6 }}>
        <Text
          accessibilityRole="header"
          style={{
            color: OnScene.text,
            fontSize: 30,
            fontWeight: "600",
            ...sceneShadow,
          }}
        >
          {t("tools.toolsTitle")}
        </Text>
        <Muted style={{ fontSize: 15 }}>{t("tools.toolsSub")}</Muted>
      </View>

      <Frost
        key="search"
        radius={999}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 16,
        }}
      >
        <Icon sf="magnifyingglass" size={16} color={OnScene.soft} />
        <TextInput
          testID="features-search"
          accessibilityLabel={t("tools.searchPlaceholder")}
          value={q}
          onChangeText={setQ}
          placeholder={t("tools.searchPlaceholder")}
          placeholderTextColor={OnScene.faint}
          returnKeyType="search"
          autoFocus={!!search}
          clearButtonMode="while-editing"
          style={{
            flex: 1,
            color: OnScene.text,
            fontSize: 16,
            paddingVertical: 12,
          }}
        />
      </Frost>

      {/* One stable block, so typing a search doesn't reshuffle Screen's entrance animation. */}
      <View key="body" style={{ gap: 16 }}>
        {hits ? (
          <View style={{ gap: 14 }}>
            <View
              style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
              accessibilityRole="tablist"
            >
              {(
                [
                  [
                    "all",
                    t("tools.searchAll", {
                      n: health.hits.length + hits.tools.length + hits.learn.length,
                    }),
                  ],
                  ["health", t("tools.searchHealth", { n: health.hits.length })],
                  ["tools", t("tools.searchTools", { n: hits.tools.length })],
                  ["learn", t("tools.searchLearn", { n: hits.learn.length })],
                ] as [Tab, string][]
              ).map(([k, label]) => (
                <Pressable
                  key={k}
                  testID={`search-tab-${k}`}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: tab === k }}
                  onPress={() => setTab(k)}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 9,
                    minHeight: 36,
                    borderRadius: 999,
                    backgroundColor: tab === k ? c.primary : c.glassFill,
                    borderWidth: 0.5,
                    borderColor: tab === k ? c.primary : c.glassStroke,
                  }}
                >
                  <Text
                    style={{
                      color: tab === k ? c.onPrimary : c.text,
                      fontSize: 14,
                      fontWeight: "600",
                    }}
                  >
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>
            {tab === "all" || tab === "health" ? (
              <HealthResults {...health} />
            ) : null}
            {(tab === "all" || tab === "tools") && hits.tools.length ? (
              <TileGrid items={hits.tools} />
            ) : null}
            {tab === "all" || tab === "learn"
              ? hits.learn.map((s) => (
                  <PressableScale
                    key={s.id}
                    testID={`learn-${s.id}`}
                    accessibilityRole="button"
                    onPress={() =>
                      router.push(
                        s.id === "list"
                          ? "/guide/full-list"
                          : (`/guide/${s.id}` as never),
                      )
                    }
                  >
                    <Frost radius={18} style={{ padding: 14, gap: 3 }}>
                      <Text
                        style={{
                          color: OnScene.faint,
                          fontSize: 12,
                          fontWeight: "600",
                        }}
                      >
                        {t("tools.learnTag")}
                      </Text>
                      <Text
                        style={{
                          color: OnScene.text,
                          fontSize: 16,
                          fontWeight: "600",
                        }}
                      >
                        {plain(pickRuns([{ t: s.title }], s.titleTr, lang))}
                      </Text>
                      {s.sub ? (
                        <Text
                          style={{ color: OnScene.soft, fontSize: 13.5 }}
                          numberOfLines={2}
                        >
                          {s.sub}
                        </Text>
                      ) : null}
                    </Frost>
                  </PressableScale>
                ))
              : null}
            {!health.busy && !health.hits.length && !hits.tools.length && !hits.learn.length ? (
              <View
                style={{ alignItems: "center", gap: 8, paddingVertical: 30 }}
              >
                <Icon sf="magnifyingglass" size={30} color={OnScene.faint} />
                <Muted>{t("tools.noMatch", { q: q.trim() })}</Muted>
              </View>
            ) : null}
          </View>
        ) : (
          <>
            {!interviewed ? (
              <View>
                <PressableScale
                  testID="start-here"
                  accessibilityRole="button"
                  onPress={() => router.push("/tools/interview")}
                >
                  <Frost radius={24} style={{ padding: 18, gap: 4 }}>
                    <Text
                      style={{
                        color: OnScene.soft,
                        fontSize: 13,
                        fontWeight: "600",
                      }}
                    >
                      {t("tools.startHere").toUpperCase()}
                    </Text>
                    <Text
                      style={{
                        color: OnScene.text,
                        fontSize: 19,
                        fontWeight: "700",
                      }}
                    >
                      {t("you.interview")}
                    </Text>
                    <Text style={{ color: OnScene.soft, fontSize: 14 }}>
                      {t("you.interviewSub")}
                    </Text>
                  </Frost>
                </PressableScale>
              </View>
            ) : null}

            {groups.map((s) => (
              <View key={s.key} style={{ gap: 10 }}>
                <SectionHead sf={s.sf} title={s.title} sub={s.sub} />
                <TileGrid items={s.items} />
              </View>
            ))}

            <Disclosure
              title={t("tools.secMore")}
              sub={
                <Muted style={{ fontSize: 13.5 }}>
                  {t("tools.secMoreSub")}
                </Muted>
              }
              count={extras.length}
              testID="tools-more"
            >
              <View style={{ gap: 8 }}>
                {extras.map((f) => (
                  <ToolRow
                    key={f.id}
                    f={f}
                    count={f.id === PHONE_CHECKS_ID ? checkCount : undefined}
                  />
                ))}
              </View>
            </Disclosure>
          </>
        )}
      </View>
      <Muted key="advice" style={{ fontSize: 13, textAlign: "center" }}>
        {t("tools.notAdvice")}
      </Muted>
    </Screen>
  );
}

function SectionHead({
  sf,
  title,
  sub,
}: {
  sf: string;
  title: string;
  sub: string;
}) {
  return (
    <View style={{ gap: 2, marginTop: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Icon sf={sf} size={16} color={OnScene.text} />
        <Text
          accessibilityRole="header"
          style={{
            color: OnScene.text,
            fontSize: 20,
            fontWeight: "600",
            ...sceneShadow,
          }}
        >
          {title}
        </Text>
      </View>
      <Text style={{ color: OnScene.soft, fontSize: 14, ...sceneShadow }}>
        {sub}
      </Text>
    </View>
  );
}


/**
 * One line in "Advanced": icon, name, one-line description; tap for details and "Try it".
 * The Phone checks row opens its page straight away and says how many checks it holds.
 */
function ToolRow({ f, count }: { f: Feature; count?: number }) {
  const t = useT();
  const { lang } = useLang();
  const name = toolName(f, lang);
  const tag = toolTagline(f, lang);
  const parent = f.mergedInto ? getFeature(f.mergedInto) : undefined;
  const part = parent ? t("tools.partOf", { name: toolName(parent, lang) }) : "";
  const many = count ? t("tools.pcCount", { n: count }) : "";
  return (
    <PressableScale
      testID={`more-${f.id}`}
      accessibilityRole="button"
      accessibilityLabel={[name, tag, many, part].filter(Boolean).join(". ")}
      accessibilityHint={t("tools.opens", { name })}
      haptic="selection"
      onPress={() =>
        router.push(
          (f.id === PHONE_CHECKS_ID ? f.route : `/feature/${f.id}`) as never,
        )
      }
    >
      <Frost
        radius={18}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingVertical: 12,
          paddingHorizontal: 14,
          minHeight: 56,
        }}
      >
        <Icon sf={f.sf ?? "sparkles"} size={20} color={OnScene.text} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            style={{
              color: OnScene.text,
              fontSize: 16,
              fontWeight: "600",
              ...sceneShadow,
            }}
          >
            {name}
          </Text>
          <Text style={{ color: OnScene.soft, fontSize: 13.5, lineHeight: 18 }}>
            {tag}
          </Text>
          {many || part ? (
            <Text style={{ color: OnScene.faint, fontSize: 12.5 }}>
              {many || part}
            </Text>
          ) : null}
        </View>
        <Icon sf="chevron.right" size={14} color={OnScene.soft} />
      </Frost>
    </PressableScale>
  );
}
