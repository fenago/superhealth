import Constants from "expo-constants";
import { router } from "expo-router";
import { useRef, useState } from "react";
import { Alert, Platform, Pressable, Switch, Text, View } from "react-native";

import { FirstRun } from "@/components/first-run";
import { GraphSettingsSection } from "@/components/graph-tools/settings-section";
import { TopActions } from "@/components/snap-button";
import { ShareButton } from "@/components/share-button";
import { PressableScale } from "@/components/glass";
import {
  Card,
  Chip,
  H,
  Hero,
  LanguagePicker,
  Muted,
  Screen,
} from "@/components/ui";
import { openReport, setReportFlag, useReportFlag } from "@/components/report-problem";
import { Radius } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { t, useLang } from "@/lib/i18n";
import { authAvailable, displayName, useAuth } from "@/lib/auth";
import { useLock } from "@/lib/lock";
import { eraseEverything, restartApp } from "@/lib/privacy";
import { clearForm } from "@/lib/profile";
import { useT } from "@/i18n";
import { phoneFacts } from "@/lib/check-log";
import { setErrorReports, useErrorReports } from "@/lib/error-report";
import { setMotion, useMotion } from "@/lib/motion-pref";
import { setVoicePrefs, useVoicePrefs } from "@/lib/voice-mode";
import { setSimple, useSimple } from "@/lib/simple-mode";
import { useThemePref, type ThemePref } from "@/lib/theme-pref";
import { fwd } from "@/lib/rtl";

function Row({
  title,
  sub,
  onPress,
  testID,
}: {
  title: string;
  sub?: string;
  onPress: () => void;
  testID?: string;
}) {
  const c = useTheme();
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      haptic="selection"
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingVertical: 14,
        paddingHorizontal: 14,
        minHeight: 52,
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>
          {title}
        </Text>
        {sub ? (
          <Text style={{ color: c.textSecondary, fontSize: 13.5 }}>{sub}</Text>
        ) : null}
      </View>
      <Text style={{ color: c.textSecondary, fontSize: 20 }}>{fwd()}</Text>
    </PressableScale>
  );
}

export default function More() {
  const c = useTheme();
  const { lang } = useLang();
  const lock = useLock();
  const simple = useSimple();
  const motion = useMotion();
  const voice = useVoicePrefs();
  const reports = useErrorReports();
  const flag = useReportFlag();
  const { pref, setPref } = useThemePref();
  const [onboard, setOnboard] = useState<null | number>(null);
  // Taps on the version line: 7 opens the hidden graph test (made-up data only); in development builds,
  // 5 and a pause opens the admin screen.
  const taps = useRef(0);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { session } = useAuth();
  const tr = useT();
  const group = {
    borderWidth: 0.5,
    borderColor: c.glassStroke,
    backgroundColor: c.glassFill,
    borderRadius: Radius.card,
    overflow: "hidden" as const,
  };
  const sep = (
    <View style={{ height: 0.5, backgroundColor: c.line, marginStart: 14 }} />
  );
  return (
    <Screen>
      <TopActions />
      <Hero title={tr("tools.tabMore")} subtitle={tr("tools.moreSub")} />
      <Text testID="more-version" selectable style={{ color: c.text, fontSize: 15, fontWeight: "600" }}>{tr("problem.version", { v: phoneFacts().app })}</Text>
      <View style={group}>
        <Row
          testID="more-account"
          title={session ? displayName(session) : tr("screens.moreAccount")}
          sub={
            session
              ? tr("screens.moreSignedIn")
              : authAvailable
                ? tr("screens.moreAccountOptional")
                : tr("screens.moreAccountNone")
          }
          onPress={() => router.push("/more/account" as never)}
        />
        {/* Super Health Plus is hidden until it unlocks something real (App Review 3.1.2). */}
      </View>
      <Card>
        <H level={3}>{t("language", lang)}</H>
        <LanguagePicker />
        <Muted style={{ fontSize: 13 }}>{tr("profile.languageNote")}</Muted>
      </Card>
      <Card>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <H level={3}>{tr("screens.moreSimple")}</H>
          <Switch
            testID="more-simple"
            value={simple}
            onValueChange={setSimple}
          />
        </View>
        <Muted style={{ fontSize: 13 }}>{tr("screens.moreSimpleSub")}</Muted>
      </Card>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <H level={3}>{tr('voice.chatSetting')}</H>
          <Switch testID="more-voice" accessibilityLabel={tr('voice.chatSetting')} value={voice.fab} onValueChange={(fab) => setVoicePrefs({ fab })} />
        </View>
        <Muted style={{ fontSize: 13 }}>{tr('voice.chatSettingSub')}</Muted>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '600', flex: 1 }}>{tr('voice.slowTitle')}</Text>
          <Switch testID="more-voice-slow" accessibilityLabel={tr('voice.slowTitle')} value={voice.slow} onValueChange={(slow) => setVoicePrefs({ slow })} />
        </View>
        <Muted style={{ fontSize: 13 }}>{tr('voice.slowSub')}</Muted>
      </Card>
      <Card>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <H level={3}>{tr("screens.moreMotion")}</H>
          <Switch
            testID="more-motion"
            value={motion}
            onValueChange={setMotion}
          />
        </View>
        <Muted style={{ fontSize: 13 }}>{tr("screens.moreMotionSub")}</Muted>
      </Card>
      <Card>
        <H level={3}>{tr("tools.appearance")}</H>
        <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
          {(
            [
              ["dark", tr("tools.appearanceDark")],
              ["light", tr("tools.appearanceLight")],
              ["system", tr("tools.appearanceSystem")],
            ] as [ThemePref, string][]
          ).map(([id, label]) => (
            <Chip
              key={id}
              label={label}
              selected={pref === id}
              onPress={() => pref !== id && setPref(id)}
            />
          ))}
        </View>
        <Muted style={{ fontSize: 13 }}>{tr("tools.appearanceSub")}</Muted>
      </Card>
      {onboard !== null ? (
        <FirstRun
          forceOpen
          startStep={onboard}
          onClose={() => setOnboard(null)}
        />
      ) : null}
      <View style={group}>
        <Row
          testID="more-learn"
          title={tr("tools.mLearn")}
          sub={tr("tools.mLearnSub")}
          onPress={() => router.push("/guide")}
        />
        {sep}
        <Row
          testID="more-everything"
          title={tr("tools.mEverything")}
          sub={tr("tools.mEverythingSub")}
          onPress={() => router.push("/tools")}
        />
      </View>
      <View style={group}>
        <Row
          testID="more-memory"
          title={tr("tools.mYou")}
          sub={tr("tools.mYouSub")}
          onPress={() => router.push("/you" as never)}
        />
        {sep}
        <Row
          testID="more-needs"
          title={tr("screens.moreNeeds")}
          sub={tr("screens.moreNeedsSub")}
          onPress={() => router.push("/tools/interview" as never)}
        />
        {sep}
        <Row
          testID="more-welcome"
          title={tr("screens.moreWelcome")}
          sub={tr("screens.moreWelcomeSub")}
          onPress={() => setOnboard(0)}
        />
        {sep}
        <Row
          testID="more-picks"
          title={tr("screens.morePicks")}
          sub={tr("screens.morePicksSub")}
          onPress={() => router.push("/tools/insights" as never)}
        />
        {sep}
        <Row
          testID="more-health"
          title={tr("tools.mHealth")}
          sub={tr("tools.mHealthSub")}
          onPress={() => router.push("/tools/health" as never)}
        />
        {sep}
        <Row
          testID="more-persona"
          title={tr("screens.morePersona")}
          sub={tr("screens.morePersonaSub")}
          onPress={() => router.push("/tools/persona" as never)}
        />
        {sep}
        <Row
          title={tr("screens.moreAI")}
          sub={tr("screens.moreAISub")}
          onPress={() => router.push("/tools/ai-settings")}
        />
        {sep}
        <Row testID="more-learn-about-me" title={tr('learn.title')} sub={tr('learn.moreSub')} onPress={() => router.push('/more/learn' as never)} />
        {sep}
        <Row
          testID="more-premium-search"
          title={tr("care.premium")}
          sub={tr("care.premiumOff")}
          onPress={() => router.push("/you/premium-search" as never)}
        />
        {sep}
        <Row
          testID="more-web-research"
          title={tr("webres.title")}
          sub={tr("webres.openSub")}
          onPress={() => router.push("/you/web-research" as never)}
        />
      </View>
      <View style={group}>
        <Row testID="more-backup" title={tr('backup.title')} sub={tr('backup.rowSub')} onPress={() => router.push('/more/backup' as never)} />
      </View>
      <GraphSettingsSection />
      <View style={{ alignItems: 'flex-start' }}>
        <ShareButton kind="invite" variant="link" testID="more-invite" />
      </View>
      <View style={group}>
        <Row testID="more-about-app" title={tr('about.rowTitle')} sub={tr('about.rowSub')} onPress={() => router.push('/more/about-app' as never)} />
        {sep}
        <Row testID="more-how-it-works" title={tr('how.rowTitle')} sub={tr('how.rowSub')} onPress={() => router.push('/more/how-it-works' as never)} />
        {sep}
        <Row
          testID="more-about"
          title={tr("screens.moreAbout")}
          sub={tr("screens.moreAboutSub")}
          onPress={() => router.push("/more/about")}
        />
        {sep}
        <Row
          title={tr("screens.moreTerms")}
          onPress={() => router.push("/more/terms")}
        />
        {sep}
        <Row
          title={tr("screens.morePrivacy")}
          sub={tr("screens.morePrivacySub")}
          onPress={() => router.push("/more/privacy")}
        />
        {sep}
        <Row
          title={tr("screens.moreSources")}
          sub={tr("screens.moreSourcesSub")}
          onPress={() => router.push("/more/sources")}
        />
        {sep}
        <Row
          title={tr("screens.moreReport")}
          sub={tr("screens.moreReportSub")}
          onPress={() => router.push("/more/report")}
        />
      </View>
      <Card>
        <Pressable testID="more-problem" accessibilityRole="button" onPress={() => openReport()} style={{ minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: c.link, fontSize: 17, fontWeight: "700" }}>{tr("problem.button")}</Text>
        </Pressable>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: "600", flex: 1 }}>{tr("problem.flagTitle")}</Text>
          <Switch testID="more-report-button" accessibilityLabel={tr("problem.flagTitle")} value={flag} onValueChange={setReportFlag} />
        </View>
        <Muted style={{ fontSize: 13 }}>{tr("problem.flagSub")}</Muted>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: "600", flex: 1 }}>{tr("problem.autoTitle")}</Text>
          <Switch testID="more-error-reports" accessibilityLabel={tr("problem.autoTitle")} value={reports} onValueChange={(v) => void setErrorReports(v)} />
        </View>
        <Muted style={{ fontSize: 13 }}>{tr("problem.autoSub")}</Muted>
      </Card>
      <Card>
        <H level={3}>{tr("screens.moreYourPrivacy")}</H>
        <Muted>{tr("screens.moreYourPrivacyBody")}</Muted>
        {lock.supported ? (
          <View
            style={{
              flexDirection: "row",
              gap: 6,
              alignItems: "center",
              flexWrap: "wrap",
            }}
          >
            <Text
              style={{
                color: c.text,
                fontSize: 15,
                fontWeight: "600",
                marginEnd: 4,
              }}
            >
              {tr("screens.moreAppLock", { method: lock.method })}
            </Text>
            <Chip
              label={tr("screens.moreOff")}
              selected={!lock.enabled}
              onPress={() => lock.enabled && lock.setEnabled(false)}
            />
            <Chip
              label={tr("screens.moreOn")}
              selected={lock.enabled}
              onPress={() => !lock.enabled && lock.setEnabled(true)}
            />
          </View>
        ) : null}
        <Pressable
          testID="more-clear-list"
          accessibilityRole="button"
          onPress={() =>
            Alert.alert(
              tr("profile.clearListTitle"),
              tr("profile.clearListBody"),
              [
                { text: tr("screens.moreCancel"), style: "cancel" },
                {
                  text: tr("profile.clearListConfirm"),
                  style: "destructive",
                  onPress: () => clearForm(),
                },
              ],
            )
          }
        >
          <Text
            style={{
              color: c.danger,
              fontWeight: "700",
              fontSize: 15,
              paddingVertical: 10,
            }}
          >
            {tr("profile.clearListButton")}
          </Text>
        </Pressable>
        <Pressable
          testID="more-erase"
          accessibilityRole="button"
          onPress={() =>
            Alert.alert(tr("profile.eraseTitle"), tr("profile.eraseBody"), [
              { text: tr("screens.moreCancel"), style: "cancel" },
              {
                text: tr("profile.eraseConfirm"),
                style: "destructive",
                onPress: async () => {
                  const ok = await eraseEverything();
                  Alert.alert(
                    ok ? tr("profile.erasedTitle") : tr("profile.eraseTitle"),
                    ok ? tr("profile.erasedBody") : tr("profile.eraseFailed"),
                    [
                      {
                        text: tr("screens.moreOK"),
                        onPress: () => ok && restartApp(),
                      },
                    ],
                  );
                },
              },
            ])
          }
        >
          <Text
            style={{
              color: c.danger,
              fontWeight: "700",
              fontSize: 15,
              paddingVertical: 10,
            }}
          >
            {tr("profile.eraseButton")}
          </Text>
        </Pressable>
      </Card>
      <Pressable
        testID="version-line"
        accessibilityLabel={tr("screens.moreVersionLabel")}
        onPress={() => {
          const n = taps.current + 1;
          taps.current = n;
          if (tapTimer.current) clearTimeout(tapTimer.current);
          if (n >= 7) {
            taps.current = 0;
            router.push("/graph-test" as never);
            return;
          }
          // The hidden admin screen exists only in development builds (App Review 2.3.1).
          tapTimer.current = setTimeout(() => {
            if (__DEV__ && taps.current === 5) router.push("/tools/admin" as never);
            taps.current = 0;
          }, 1200);
        }}
      >
        <Muted style={{ textAlign: "center", fontSize: 12.5 }}>
          {tr("screens.moreVersion", {
            version: Constants.expoConfig?.version ?? "",
          })}
        </Muted>
      </Pressable>
    </Screen>
  );
}
