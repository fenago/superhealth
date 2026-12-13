import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Alert, Text, TextInput, View } from "react-native";

import { PressableScale } from "@/components/glass";
import { Radius, Spacing, Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import { useAI } from "@/lib/ai";
import { tick } from "@/lib/haptics";
import {
  isRTL as langIsRTL,
  langInfo,
  LANGUAGES,
  searchLanguages,
  type LanguageInfo,
} from "@/lib/languages";
import { deviceLanguage, reloadForDirection, useLang } from "@/lib/i18n";
import {
  allowGoogleTranslation,
  startTranslation,
  useTranslationStatus,
} from "@/lib/i18n-runtime";
import { fwd, rtl } from "@/lib/rtl";

/**
 * Any language, anywhere: the searchable list (Settings > Language, More, onboarding), the "Language" row
 * that links to it, and the on-phone translation status card.
 */

/** Switch language; if the layout direction changes (Arabic, Hebrew…), offer to restart. */
export function usePickLanguage() {
  const { setLang } = useLang();
  const t = useT();
  return async (code: string) => {
    tick();
    const restart = await setLang(code);
    if (!restart) return;
    const name = langInfo(code).native;
    // The prompt is in the new language: setLang has already switched the words.
    Alert.alert(
      t("language.restartTitle"),
      langIsRTL(code)
        ? t("language.restartBody", { lang: name })
        : t("language.restartBodyBack"),
      [
        { text: t("language.restartLater"), style: "cancel" },
        {
          text: t("language.restartNow"),
          onPress: async () => {
            if (!(await reloadForDirection()))
              Alert.alert(
                t("language.restartTitle"),
                t("language.restartManual"),
              );
          },
        },
      ],
    );
  };
}

function Badge({ shipped }: { shipped: boolean }) {
  const c = useTheme();
  const t = useT();
  return (
    <Text
      style={[Type.caption1, { color: shipped ? c.primary : c.textSecondary }]}
      accessibilityHint={
        shipped ? t("language.shippedHint") : t("language.onPhoneHint")
      }
    >
      {shipped ? t("language.shipped") : t("language.onPhone")}
    </Text>
  );
}

function LangRow({
  l,
  on,
  device,
  onPress,
  first,
}: {
  l: LanguageInfo;
  on: boolean;
  device: boolean;
  onPress: () => void;
  first: boolean;
}) {
  const c = useTheme();
  const appRTL = rtl();
  const t = useT();
  return (
    <PressableScale
      testID={`lang-${l.code}`}
      accessibilityRole="radio"
      accessibilityState={{ selected: on, checked: on }}
      accessibilityLabel={`${l.native}, ${l.english}. ${l.shipped ? t("language.shipped") : t("language.onPhone")}${device ? `. ${t("language.yourPhone")}` : ""}`}
      haptic="selection"
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 56,
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderTopWidth: first ? 0 : 0.5,
        borderTopColor: c.line,
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        {/* Align every name with the app's direction (the web guesses direction from the letters and would push Arabic to the far side). Unicode bidi still orders each name's own letters. */}
        <Text
          style={[
            Type.headline,
            { color: c.text, writingDirection: appRTL ? "rtl" : "ltr" },
          ]}
        >
          {l.native}
        </Text>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>
          {l.english}
          {device ? ` · ${t("language.yourPhone")}` : ""}
        </Text>
        <Badge shipped={l.shipped} />
      </View>
      {on ? <Text style={[Type.headline, { color: c.primary }]}>✓</Text> : null}
    </PressableScale>
  );
}

/** Search box + every language, native names first. `codes` limits the list (onboarding's short list). */
export function LanguageList({
  codes,
  autoFocus,
}: {
  codes?: string[];
  autoFocus?: boolean;
}) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const pick = usePickLanguage();
  const [q, setQ] = useState("");
  const device = useMemo(() => deviceLanguage(), []);
  const list = useMemo(() => {
    if (codes) return codes.map((x) => langInfo(x));
    return searchLanguages(q);
  }, [q, codes]);
  return (
    <View style={{ gap: Spacing.two }}>
      {codes ? null : (
        <TextInput
          testID="lang-search"
          value={q}
          onChangeText={setQ}
          autoFocus={autoFocus}
          autoCorrect={false}
          returnKeyType="search"
          placeholder={t("language.search")}
          accessibilityLabel={t("language.search")}
          placeholderTextColor={c.textSecondary}
          clearButtonMode="while-editing"
          style={{
            minHeight: 48,
            borderRadius: Radius.control,
            borderWidth: 0.5,
            borderColor: c.glassStroke,
            backgroundColor: c.glassFill,
            paddingHorizontal: 14,
            fontSize: 17,
            color: c.text,
            textAlign: "auto",
          }}
        />
      )}
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={t("language.title")}
        style={{
          borderRadius: Radius.card,
          borderWidth: 0.5,
          borderColor: c.glassStroke,
          backgroundColor: c.glassFill,
          overflow: "hidden",
        }}
      >
        {list.map((l, i) => (
          <LangRow
            key={l.code}
            l={l}
            first={i === 0}
            on={l.code === lang}
            device={l.code === device}
            onPress={() => pick(l.code)}
          />
        ))}
        {!list.length ? (
          <Text style={[Type.body, { color: c.textSecondary, padding: 14 }]}>
            {t("language.noMatch", { q })}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** "Machine-translated on your phone" with progress, or the offer to get Gemma / use the person's Google key. */
export function TranslationStatusCard() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const ai = useAI();
  const s = useTranslationStatus();
  if (lang === "en" || s.lang !== lang) return null;
  const name = langInfo(lang).native;
  const askGoogle = () =>
    Alert.alert(t("language.googleTitle"), t("language.googleBody"), [
      { text: t("language.googleNo"), style: "cancel" },
      {
        text: t("language.googleYes"),
        onPress: () => allowGoogleTranslation(true),
      },
    ]);
  const box = {
    gap: 8,
    padding: 14,
    borderRadius: Radius.card,
    borderWidth: 0.5,
    borderColor: c.glassStroke,
    backgroundColor: c.glassFill,
  } as const;
  const linkBtn = (label: string, onPress: () => void, testID: string) => (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      haptic="selection"
      onPress={onPress}
      style={{ minHeight: 44, justifyContent: "center" }}
    >
      <Text style={[Type.headline, { color: c.link }]}>{label}</Text>
    </PressableScale>
  );
  if (s.phase === "needs-engine") {
    return (
      <View style={box} testID="mt-needs-engine">
        <Text style={[Type.body, { color: c.text }]}>
          {t(langInfo(lang).shipped ? "language.needsGemmaShipped" : "language.needsGemma", { lang: name })}
        </Text>
        {linkBtn(
          t("language.getGemma"),
          () => router.push("/tools/ai-settings" as never),
          "mt-get-gemma",
        )}
        {ai.hasKey
          ? linkBtn(t("language.useGoogle"), askGoogle, "mt-use-google")
          : null}
      </View>
    );
  }
  if (s.phase === "working" || s.phase === "loading") {
    const pct = s.total ? s.done / s.total : 0;
    return (
      <View style={box} testID="mt-progress">
        <Text style={[Type.caption1, { color: c.textSecondary }]}>
          {t("language.machineLabel")}
        </Text>
        <Text style={[Type.body, { color: c.text }]}>
          {t("language.progress", { done: s.done, total: s.total })}
        </Text>
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={t("language.machineLabel")}
          accessibilityValue={{ min: 0, max: s.total || 1, now: s.done }}
          style={{
            height: 8,
            borderRadius: 4,
            backgroundColor: c.line,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              width: `${Math.round(pct * 100)}%`,
              height: 8,
              backgroundColor: c.primary,
            }}
          />
        </View>
        {s.engine === "google" ? (
          <Text style={[Type.footnote, { color: c.textSecondary }]}>
            {t("language.googleOn")}
          </Text>
        ) : null}
        {s.engine === "google"
          ? linkBtn(
              t("language.googleOff"),
              () =>
                allowGoogleTranslation(false).then(() =>
                  startTranslation(lang, true),
                ),
              "mt-google-off",
            )
          : null}
      </View>
    );
  }
  if (s.machineCount > 0 || s.phase === "error") {
    return (
      <View style={box} testID="mt-done">
        <Text style={[Type.caption1, { color: c.textSecondary }]}>
          {t("language.machineLabel")}
        </Text>
        <Text style={[Type.footnote, { color: c.text }]}>
          {s.phase === "error"
            ? t("language.progressError")
            : t("language.progressDone")}
        </Text>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>
          {t("language.safetyNote")}
        </Text>
        {s.phase === "error"
          ? linkBtn(
              t("language.tryAgain"),
              () => startTranslation(lang, true),
              "mt-retry",
            )
          : null}
      </View>
    );
  }
  return null;
}

/** When read-aloud or the mic can't use the language. */
export function NoVoiceNote() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const l = langInfo(lang);
  if (l.tts && l.stt) return null;
  return (
    <Text style={[Type.footnote, { color: c.textSecondary }]}>
      {t("language.noVoice", { lang: l.native })}
    </Text>
  );
}

/** The "Language" row for Settings and More: current language, links to the full picker. */
export function LanguageRow({ testID = "language-row" }: { testID?: string }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const l = langInfo(lang);
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${t("language.title")}: ${l.native}`}
      accessibilityHint={t("language.rowSub")}
      haptic="selection"
      onPress={() => router.push("/more/language" as never)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: 52,
        paddingVertical: 10,
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[Type.headline, { color: c.text }]}>{l.native}</Text>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>
          {t("language.rowSub")}
        </Text>
      </View>
      <Text style={{ color: c.textSecondary, fontSize: 20 }}>{fwd()}</Text>
    </PressableScale>
  );
}

/** Onboarding's short list: the phone's language, the current one, English, Spanish, Haitian Creole. */
export function quickLanguages(current: string): string[] {
  const out: string[] = [];
  for (const x of [current, deviceLanguage(), "en", "es", "ht"])
    if (!out.includes(x) && LANGUAGES.some((l) => l.code === x)) out.push(x);
  return out;
}
