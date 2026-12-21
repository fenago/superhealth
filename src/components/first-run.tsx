import AsyncStorage from "@/lib/store";
import { router } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentRef,
  type PropsWithChildren,
  type RefObject,
} from "react";
import {
  AccessibilityInfo,
  Modal,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon } from "@/components/calm";
import { IconBadge } from "@/components/feature-ui";
import { MedCheck, swapMed, useMedCheck } from "@/components/med-check";
import { FreeScene, Frost, OnScene, sceneShadow } from "@/components/scene";
import {
  FadeIn,
  GlassButton,
  GlassCard,
  PressableScale,
  useReduceMotion,
} from "@/components/glass";
import { Spacing, Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { translate, useT } from "@/i18n";
import { ACK, useAck } from "@/lib/consent";
import { aiSupported, MODEL, startAI, useAI } from "@/lib/ai";
import { tick } from "@/lib/haptics";
import { isAvailable as healthAvailable, openHealthStore, requestAccess } from "@/lib/health-source";
import {
  applyProfile,
  INTERVIEW_KEY,
  useMemory,
} from "@/lib/memory";
import { useLang, type Lang } from "@/lib/i18n";
import {
  LanguageList,
  quickLanguages,
  usePickLanguage,
} from "@/components/language-picker";
import { langInfo } from "@/lib/languages";
import { saveNoneAnswer } from "@/lib/onboarding";
import { activeId } from "@/lib/people";
import { fwd } from "@/lib/rtl";
import { useWins } from "@/lib/wins";

/** 911 and 988 in the person's language. */
const safetyLine = (lang: Lang) => translate("safety.emergencyLine", lang);

const safety = (lang: Lang): [string, string, string][] => [
  ["stethoscope", "🩺", translate("safety.weExplain", lang)],
  ["phone.fill", "📞", safetyLine(lang)],
  ["lock.fill", "🔒", translate("onboarding.privacy", lang)],
];

/** VoiceOver: put focus on `ref` (a step's header) whenever `key` changes. */
function useFocusOn(
  ref: RefObject<ComponentRef<typeof Text> | null>,
  on: boolean,
  key: unknown,
) {
  useEffect(() => {
    if (!on) return;
    const id = setTimeout(() => {
      if (Platform.OS === "web" || !ref.current) return;
      try {
        AccessibilityInfo.sendAccessibilityEvent(ref.current, "focus");
      } catch {}
    }, 350);
    return () => clearTimeout(id);
  }, [ref, on, key]);
}

/** The three safety notes, as rows. Shared by the welcome card and the welcome steps. */
function SafetyNotes({ scene }: { scene?: boolean }) {
  const c = useTheme();
  const { lang } = useLang();
  return (
    <>
      {safety(lang).map(([sf, emoji, text]) =>
        scene ? (
          <View
            key={sf}
            style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
          >
            <Icon
              sf={sf}
              size={20}
              color={sf === "phone.fill" ? "#FFB4AE" : OnScene.text}
            />
            <Text
              style={{
                color: OnScene.text,
                fontSize: 15,
                lineHeight: 21,
                flex: 1,
                ...sceneShadow,
              }}
            >
              {text}
            </Text>
          </View>
        ) : (
          <GlassCard
            key={sf}
            padding={16}
            style={{ flexDirection: "row", alignItems: "center", gap: 14 }}
          >
            <IconBadge
              sf={sf}
              emoji={emoji}
              tint={sf === "phone.fill" ? "danger" : "primary"}
              size={42}
            />
            <Text style={[Type.callout, { color: c.text, flex: 1 }]}>
              {text}
            </Text>
          </GlassCard>
        ),
      )}
    </>
  );
}

/** The phone's language, English · Español · Kreyòl as chips, plus "More languages" (the full picker). One tap switches the whole app. */
export function LanguageChips() {
  const t = useT();
  const { lang } = useLang();
  const pick = usePickLanguage();
  const chip = {
    minHeight: 44,
    paddingHorizontal: 16,
    justifyContent: "center",
    borderRadius: 999,
    borderWidth: 1,
  } as const;
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={t("onboarding.cardLangLabel")}
      style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
    >
      {quickLanguages(lang)
        .map((code) => ({ id: code, label: langInfo(code).native }))
        .map((l) => {
          const on = lang === l.id;
          return (
            <PressableScale
              key={l.id}
              testID={`welcome-lang-${l.id}`}
              accessibilityRole="radio"
              accessibilityLabel={l.label}
              accessibilityState={{ selected: on, checked: on }}
              haptic="selection"
              onPress={() => pick(l.id)}
              style={{
                ...chip,
                backgroundColor: on ? "#FFFFFF" : "rgba(255,255,255,0.14)",
                borderColor: on ? "#FFFFFF" : "rgba(255,255,255,0.45)",
              }}
            >
              <Text
                style={{
                  color: on ? "#14161F" : OnScene.text,
                  fontSize: 16,
                  fontWeight: "600",
                }}
              >
                {l.label}
              </Text>
            </PressableScale>
          );
        })}
      <PressableScale
        testID="welcome-lang-more"
        accessibilityRole="button"
        haptic="selection"
        onPress={() => router.push("/more/language" as never)}
        style={{
          ...chip,
          backgroundColor: "rgba(255,255,255,0.08)",
          borderColor: "rgba(255,255,255,0.45)",
        }}
      >
        <Text style={{ color: OnScene.text, fontSize: 16, fontWeight: "600" }}>
          {t("language.moreLangs")} {fwd()}
        </Text>
      </PressableScale>
    </View>
  );
}

/**
 * Home's entrance: each block fades up, staggered. Unlike a layout `entering` animation, this one
 * can't leave a block invisible: a timer always lands it fully visible (opacity 1, no offset) once
 * the animation should be over, even if the animation never ran (app in the background, splash
 * still up, a dropped frame). Reduce Motion (or Moving backgrounds off): no animation at all.
 */
const ENTER_MS = 360;
const ENTER_STAGGER = 70;
export function Entrance({
  index = 0,
  style,
  children,
}: PropsWithChildren<{ index?: number; style?: StyleProp<ViewStyle> }>) {
  const reduce = useReduceMotion();
  const delay = Math.min(Math.max(index, 0), 5) * ENTER_STAGGER;
  const p = useSharedValue(reduce ? 1 : 0);
  const [done, setDone] = useState(reduce);
  useEffect(() => {
    if (reduce) {
      p.value = 1;
      return;
    }
    p.value = withDelay(
      delay,
      withTiming(1, { duration: ENTER_MS, easing: Easing.out(Easing.cubic) }),
    );
    const id = setTimeout(
      () => {
        p.value = 1;
        setDone(true);
      },
      delay + ENTER_MS + 250,
    );
    return () => clearTimeout(id);
    // Runs once per mount: the entrance plays only when the block first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduce]);
  const anim = useAnimatedStyle(() => ({
    opacity: p.value,
    transform: [{ translateY: (1 - p.value) * 14 }],
  }));
  if (reduce) return <View style={style}>{children}</View>;
  // Once settled, plain visible styles win over anything the animation left behind.
  return (
    <Animated.View
      style={[
        style,
        done ? { opacity: 1, transform: [{ translateY: 0 }] } : anim,
      ]}
    >
      {children}
    </Animated.View>
  );
}

/* ------------------------------------------------------------------------------------------------
 * "Tell us about you": an optional, up-front invitation to the get-to-know-you interview. On the
 * welcome card, and on Home until the profile has the basics (age plus conditions or medicines) or
 * the interview is done. Never blocks; "Not now" hides it for this visit, and the one-question
 * asks after a win still run for people who skip.
 * ---------------------------------------------------------------------------------------------- */

let aboutSkipped = false;
const aboutSubs = new Set<() => void>();
const skipAbout = () => {
  aboutSkipped = true;
  aboutSubs.forEach((f) => f());
};
const useAboutSkipped = () =>
  useSyncExternalStore(
    (l) => {
      aboutSubs.add(l);
      return () => aboutSubs.delete(l);
    },
    () => aboutSkipped,
  );

/** "Got it" on the welcome card, shared live with Home (useAck keeps its own copy per component). */
let welcomeClosed = false;
const closeWelcome = () => {
  welcomeClosed = true;
  aboutSubs.forEach((f) => f());
};
/** True once the welcome card is gone (this visit or an earlier one). */
export function useWelcomeDone() {
  const { done } = useAck(ACK.firstRun);
  const closed = useSyncExternalStore(
    (l) => {
      aboutSubs.add(l);
      return () => aboutSubs.delete(l);
    },
    () => welcomeClosed,
  );
  return done === true || closed;
}

/** True when Home should invite the person to fill out their profile. */
export function useProfileInviteDue() {
  const mem = useMemory();
  const skipped = useAboutSkipped();
  const [interviewed, setInterviewed] = useState<boolean | null>(null);
  useEffect(() => {
    AsyncStorage.getItem(INTERVIEW_KEY)
      .then((v) => setInterviewed(v === "1"))
      .catch(() => setInterviewed(false));
  }, [mem.form]);
  if (skipped || interviewed !== false || !mem.loaded) return false;
  const f = mem.form;
  const basics =
    !!f.age &&
    (f.on.some((x) => x.startsWith("c_")) ||
      !!f.meds ||
      mem.facts.some((x) => x.kind === "med"));
  return !basics;
}

const openInterview = () => router.push("/tools/interview" as never);

/** The "Tell us about you" button with its why line. `inCard`: the version inside the welcome card. */
export function AboutYouInvite({ inCard }: { inCard?: boolean }) {
  const t = useT();
  const c = useTheme();
  const go = (
    <PressableScale
      testID={inCard ? "welcome-about" : "home-about"}
      accessibilityRole="button"
      accessibilityLabel={`${t("onboarding.aboutTitle")}. ${t("onboarding.aboutWhy")}`}
      accessibilityHint={t("onboarding.aboutHint")}
      haptic="selection"
      onPress={openInterview}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          minHeight: 56,
          paddingVertical: 12,
          paddingHorizontal: 14,
          borderRadius: 18,
          backgroundColor: c.primary,
        }}
      >
        <Icon
          sf="person.crop.circle.badge.plus"
          size={24}
          color={c.onPrimary}
        />
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            style={{
              color: c.onPrimary,
              fontSize: 16,
              fontWeight: "700",
              lineHeight: 21,
            }}
          >
            {t("onboarding.aboutTitle")}
          </Text>
          <Text
            style={{
              color: c.onPrimary,
              fontSize: 14,
              lineHeight: 19,
              opacity: 0.92,
            }}
          >
            {t("onboarding.aboutWhy")}
          </Text>
        </View>
        <Icon sf="chevron.right" size={15} color={c.onPrimary} />
      </View>
    </PressableScale>
  );
  const lock = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Icon sf="lock.fill" size={13} color={OnScene.soft} />
      <Text style={{ color: OnScene.soft, fontSize: 13, ...sceneShadow }}>
        {t("onboarding.inviteLock")}
      </Text>
    </View>
  );
  if (inCard)
    return (
      <View style={{ gap: 8 }}>
        {go}
        {lock}
      </View>
    );
  return (
    <Frost radius={24} style={{ padding: 16, gap: 10 }}>
      <View testID="about-invite" style={{ gap: 10 }}>
        {go}
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          {lock}
          <PressableScale
            testID="about-later"
            accessibilityRole="button"
            accessibilityHint={t("onboarding.aboutLaterHint")}
            haptic="selection"
            onPress={skipAbout}
            style={{
              minHeight: 44,
              justifyContent: "center",
              paddingHorizontal: 4,
            }}
          >
            <Text
              style={{
                color: OnScene.text,
                fontSize: 15,
                fontWeight: "600",
                ...sceneShadow,
              }}
            >
              {t("onboarding.notNow")}
            </Text>
          </PressableScale>
        </View>
      </View>
    </Frost>
  );
}

/**
 * First launch: a small welcome card at the top of Home. Not a blocking screen: the three doors and
 * 911/988 stay right there. Language chips switch the app live; the safety notes are optional.
 * "Got it" writes ACK.firstRun so it doesn't come back.
 */
export function WelcomeCard() {
  const t = useT();
  const { done, accept } = useAck(ACK.firstRun);
  const aboutDue = useProfileInviteDue();
  const [notes, setNotes] = useState(false);
  const notesHeader = useRef<ComponentRef<typeof Text>>(null);
  useFocusOn(notesHeader, notes, notes);
  if (done !== false) return null;
  return (
    <Entrance index={1}>
      <Frost radius={24} style={{ padding: 18, gap: 14 }}>
        <View testID="welcome-card" style={{ gap: 14 }}>
          <Text
            accessibilityRole="header"
            style={{
              color: OnScene.text,
              fontSize: 20,
              fontWeight: "700",
              lineHeight: 26,
              ...sceneShadow,
            }}
          >
            {t("onboarding.cardHello")}
          </Text>
          <LanguageChips />
          <Text
            style={{
              color: OnScene.soft,
              fontSize: 15,
              lineHeight: 21,
              ...sceneShadow,
            }}
          >
            {t("onboarding.cardStart")}
          </Text>
          <Text
            style={{
              color: OnScene.soft,
              fontSize: 15,
              lineHeight: 21,
              ...sceneShadow,
            }}
          >
            {t("onboarding.cardTeach")}
          </Text>
          {aboutDue ? <AboutYouInvite inCard /> : null}
          {notes ? (
            <View style={{ gap: 12 }}>
              <Text
                ref={notesHeader}
                accessibilityRole="header"
                style={{
                  color: OnScene.text,
                  fontSize: 17,
                  fontWeight: "700",
                  ...sceneShadow,
                }}
              >
                {t("onboarding.beforeTitle")}
              </Text>
              <SafetyNotes scene />
            </View>
          ) : null}
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            {notes ? (
              <View />
            ) : (
              <PressableScale
                testID="welcome-safety"
                accessibilityRole="button"
                accessibilityHint={t("onboarding.cardSafetyHint")}
                haptic="selection"
                onPress={() => setNotes(true)}
                style={{ minHeight: 44, justifyContent: "center" }}
              >
                <Text
                  style={{
                    color: OnScene.text,
                    fontSize: 15,
                    fontWeight: "600",
                    textDecorationLine: "underline",
                    ...sceneShadow,
                  }}
                >
                  {t("onboarding.cardSafetyOpen")}
                </Text>
              </PressableScale>
            )}
            <PressableScale
              testID="welcome-ok"
              accessibilityRole="button"
              accessibilityHint={t("onboarding.cardGotItHint")}
              haptic="selection"
              onPress={() => {
                accept();
                closeWelcome();
              }}
              style={{
                minHeight: 44,
                paddingHorizontal: 20,
                justifyContent: "center",
                borderRadius: 999,
                backgroundColor: "#FFFFFF",
              }}
            >
              <Text
                style={{ color: "#14161F", fontSize: 16, fontWeight: "600" }}
              >
                {t("onboarding.cardGotIt")}
              </Text>
            </PressableScale>
          </View>
        </View>
      </Frost>
    </Entrance>
  );
}

/**
 * How the welcome steps sit on top of the app when re-run from More: the app is already settled,
 * so a native full-screen modal is fine there.
 */
function Shell({
  onRequestClose,
  children,
}: PropsWithChildren<{ onRequestClose: () => void }>) {
  return (
    <Modal
      animationType="fade"
      presentationStyle="fullScreen"
      visible
      onRequestClose={onRequestClose}
    >
      {children}
    </Modal>
  );
}

/**
 * Mounted at the app root. On first launch it never blocks: it only hides the splash once the
 * welcome flag is read and picks the phone's language. Home shows the WelcomeCard instead.
 * With `forceOpen` (More > See the welcome screens again) it shows the five welcome steps.
 */
export function FirstRun({
  forceOpen,
  startStep = 0,
  onClose,
}: { forceOpen?: boolean; startStep?: number; onClose?: () => void } = {}) {
  const { done } = useAck(ACK.firstRun);

  // Keep the splash up until we know whether this is a first launch. (_layout.tsx has a fallback.)
  useEffect(() => {
    if (done !== null) SplashScreen.hideAsync().catch(() => {});
  }, [done]);

  // The phone's language is the default until the person picks one (LanguageProvider, expo-localization).

  if (!forceOpen) return null;
  return <WelcomeSteps startStep={startStep} onClose={() => onClose?.()} />;
}

function WelcomeSteps({
  startStep,
  onClose,
}: {
  startStep: number;
  onClose: () => void;
}) {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const { lang } = useLang();
  const [allLangs, setAllLangs] = useState(false);
  const ai = useAI();
  const healthOK = healthAvailable();
  const [rawStep, setStep] = useState(startStep);
  const step = rawStep >= 0 && rawStep <= 4 ? rawStep : 0;
  const header = useRef<ComponentRef<typeof Text>>(null);
  useFocusOn(header, true, step);

  const dots = (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t("onboarding.step", { n: step + 1, total: 5 })}
      style={{ flexDirection: "row", gap: 6, justifyContent: "center" }}
    >
      {[0, 1, 2, 3, 4].map((i) => (
        <View
          key={i}
          style={{
            width: i === step ? 22 : 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: i === step ? c.primary : c.line,
          }}
        />
      ))}
    </View>
  );
  const title = (key: Parameters<typeof t>[0], large?: boolean) => (
    <Text
      ref={header}
      accessibilityRole="header"
      style={[large ? Type.largeTitle : Type.title1, { color: c.text }]}
    >
      {t(key)}
    </Text>
  );
  const row = (sf: string, emoji: string, text: string, tint?: "human") => (
    <GlassCard
      padding={16}
      style={{ flexDirection: "row", alignItems: "center", gap: 14 }}
    >
      <IconBadge sf={sf} emoji={emoji} tint={tint} size={42} />
      <Text style={[Type.callout, { color: c.text, flex: 1 }]}>{text}</Text>
    </GlassCard>
  );
  const afterAI = () => setStep(healthOK ? 3 : 4);

  return (
    <Shell onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: c.meshBase }}>
        <FreeScene />
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            paddingHorizontal: Spacing.four,
            paddingTop: insets.top + Spacing.four,
            paddingBottom: insets.bottom + Spacing.four,
            gap: Spacing.three,
          }}
        >
          <PressableScale
            testID="ob-close"
            accessibilityRole="button"
            accessibilityLabel={t("onboarding.close")}
            haptic="selection"
            hitSlop={12}
            onPress={onClose}
            style={{
              alignSelf: "flex-end",
              marginBottom: -Spacing.two,
              paddingVertical: 6,
              paddingHorizontal: 12,
            }}
          >
            <Text style={[Type.headline, { color: c.link }]}>
              {t("onboarding.close")}
            </Text>
          </PressableScale>
          {dots}

          {step === 0 ? (
            <FadeIn key="s0" style={{ gap: Spacing.three }}>
              {title("onboarding.welcomeTitle", true)}
              <Text style={[Type.body, { color: c.textSecondary }]}>
                {t("onboarding.welcome")}
              </Text>
              <LanguageList
                codes={allLangs ? undefined : quickLanguages(lang)}
              />
              {allLangs ? null : (
                <PressableScale
                  testID="ob-more-langs"
                  accessibilityRole="button"
                  haptic="selection"
                  onPress={() => setAllLangs(true)}
                  style={{ minHeight: 44, justifyContent: "center" }}
                >
                  <Text style={[Type.headline, { color: c.link }]}>
                    {t("language.moreLangs")} {fwd()}
                  </Text>
                </PressableScale>
              )}
              <Text style={[Type.footnote, { color: c.textSecondary }]}>
                {t("onboarding.moreLangs")}
              </Text>
              <Text
                testID="ob-safety-line"
                style={[Type.footnote, { color: c.text }]}
              >
                {safetyLine(lang)}
              </Text>
              <View style={{ flex: 1 }} />
              <GlassButton
                testID="ob-next"
                title={t("onboarding.next")}
                size="lg"
                onPress={() => setStep(1)}
              />
            </FadeIn>
          ) : null}

          {step === 1 ? (
            <FadeIn key="s1" style={{ gap: Spacing.three }}>
              {title("onboarding.beforeTitle")}
              <SafetyNotes />
              <Text style={[Type.footnote, { color: c.textSecondary }]}>
                {t("onboarding.terms")}
              </Text>
              <View style={{ flex: 1 }} />
              <GlassButton
                testID="first-run-ok"
                title={t("onboarding.understand")}
                size="lg"
                onPress={() => setStep(2)}
              />
            </FadeIn>
          ) : null}

          {step === 2 ? (
            <FadeIn key="s2" style={{ gap: Spacing.three }}>
              {title("onboarding.aiTitle")}
              {row("sparkles", "✨", t("onboarding.aiWhat"))}
              {row(
                "lock.fill",
                "🔒",
                t("onboarding.aiPrivate", { size: MODEL.sizeGB }),
              )}
              {ai.status === "downloading" ||
              ai.status === "loading" ||
              ai.status === "ready" ? (
                <Text style={[Type.footnote, { color: c.textSecondary }]}>
                  {ai.status === "ready"
                    ? t("onboarding.aiReady")
                    : t("onboarding.aiProgress", {
                        pct: Math.round(ai.progress * 100),
                      })}
                </Text>
              ) : null}
              <View style={{ flex: 1 }} />
              {aiSupported() ? (
                <>
                  <GlassButton
                    testID="ob-ai-on"
                    title={
                      ai.status === "off" || ai.status === "error"
                        ? t("onboarding.aiOn")
                        : t("onboarding.next")
                    }
                    size="lg"
                    onPress={() => {
                      if (ai.status === "off" || ai.status === "error")
                        startAI();
                      afterAI();
                    }}
                  />
                  <GlassButton
                    testID="ob-ai-later"
                    title={t("onboarding.notNow")}
                    variant="glass"
                    onPress={afterAI}
                  />
                </>
              ) : (
                <>
                  <Text style={[Type.footnote, { color: c.textSecondary }]}>
                    {t("onboarding.aiLater")}
                  </Text>
                  <GlassButton
                    testID="ob-next"
                    title={t("onboarding.next")}
                    size="lg"
                    onPress={afterAI}
                  />
                </>
              )}
            </FadeIn>
          ) : null}

          {step === 3 ? (
            <FadeIn key="s3" style={{ gap: Spacing.three }}>
              {title("onboarding.healthTitle")}
              {row("heart.fill", "❤️", t("onboarding.healthWhat"), "human")}
              {row("sparkles", "✨", t("onboarding.healthWhy"))}
              {Platform.OS === "ios" ? row("checkmark.circle", "✅", t("steps.hHow")) : null}
              <View style={{ flex: 1 }} />
              <GlassButton
                testID="ob-health"
                title={t("onboarding.connect")}
                size="lg"
                onPress={async () => {
                  // Saves the "connected" flag on success. Android: Health Connect missing or old opens the Play Store.
                  const r = await requestAccess();
                  if (!r.ok && (r.reason === 'not_installed' || r.reason === 'update_required')) openHealthStore();
                  setStep(4);
                }}
              />
              <GlassButton
                testID="ob-health-later"
                title={t("onboarding.notNow")}
                variant="glass"
                onPress={() => setStep(4)}
              />
            </FadeIn>
          ) : null}

          {step === 4 ? (
            <FadeIn key="s4" style={{ gap: Spacing.three }}>
              {title("onboarding.knowTitle")}
              <Text style={[Type.body, { color: c.textSecondary }]}>
                {t("onboarding.knowBody")}
              </Text>
              <View style={{ flex: 1 }} />
              <GlassButton
                testID="ob-interview"
                title={t("onboarding.knowGo")}
                icon="mic.fill"
                size="lg"
                onPress={() => {
                  onClose();
                  router.push("/tools/interview" as never);
                }}
              />
              <GlassButton
                testID="ob-done"
                title={t("onboarding.skipForNow")}
                variant="glass"
                onPress={onClose}
              />
            </FadeIn>
          ) : null}
        </ScrollView>
      </View>
    </Shell>
  );
}

/* ------------------------------------------------------------------------------------------------
 * One question after a win. The profile is earned a little at a time: never before the first win,
 * never more than one ask per visit (one app launch), each with a one-line reason.
 * ---------------------------------------------------------------------------------------------- */

type AskId = "age" | "conditions" | "meds";
const ASKS: AskId[] = ["age", "conditions", "meds"];
const INVITE_KEY = "hsl-invite-v1";
const CONDS = [
  ["c_sugar", "onboarding.condSugar"],
  ["c_bp", "onboarding.condBp"],
  ["c_chol", "onboarding.condChol"],
] as const;

/** This visit's ask: undefined = not picked yet, null = nothing to ask, else the question. Resets on app launch. */
let visit: { ask: AskId | null | undefined; finished: boolean } = {
  ask: undefined,
  finished: false,
};
const subs = new Set<() => void>();
const setVisit = (v: Partial<typeof visit>) => {
  visit = { ...visit, ...v };
  subs.forEach((f) => f());
};
const useVisit = () =>
  useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => subs.delete(l);
    },
    () => visit,
  );

/** True when this visit has (or had) a profile question, so other asks (setup checklist) wait for the next visit. */
export function useInviteAsking() {
  return !!useVisit().ask;
}

export function ProfileInvite() {
  const t = useT();
  const wins = useWins();
  const mem = useMemory();
  const v = useVisit();
  const [answered, setAnswered] = useState<AskId[] | null>(null);
  const [thanks, setThanks] = useState(false);
  const [age, setAge] = useState("");
  const [conds, setConds] = useState<string[]>([]);
  const med = useRef("");
  const [medText, setMedText] = useState("");
  const medCheck = useMedCheck();
  const header = useRef<ComponentRef<typeof Text>>(null);

  useEffect(() => {
    AsyncStorage.getItem(INVITE_KEY)
      .then((s) => setAnswered(s ? (JSON.parse(s) as AskId[]) : []))
      .catch(() => setAnswered([]));
  }, []);

  // Pick this visit's one question, only after the first win and once the profile is loaded.
  useEffect(() => {
    if (
      v.ask !== undefined ||
      answered === null ||
      !mem.loaded ||
      wins.length === 0
    )
      return;
    const f = mem.form;
    const known: Record<AskId, boolean> = {
      age: !!f.age,
      conditions: f.on.some((x) => x.startsWith("c_")),
      meds: !!f.meds || mem.facts.some((x) => x.kind === "med"),
    };
    setVisit({
      ask: ASKS.find((a) => !answered.includes(a) && !known[a]) ?? null,
    });
  }, [v.ask, answered, mem, wins.length]);

  if (!v.ask || (v.finished && !thanks)) return null;
  const ask = v.ask;

  const finish = async (save?: () => Promise<void>) => {
    if (save) await save().catch(() => {});
    const next = [...new Set([...(answered ?? []), ask])];
    AsyncStorage.setItem(INVITE_KEY, JSON.stringify(next)).catch(() => {});
    setAnswered(next);
    if (save) {
      tick();
      setThanks(true);
      AccessibilityInfo.announceForAccessibility(t("onboarding.inviteThanks"));
    }
    setVisit({ finished: true });
  };

  if (thanks)
    return (
      <Frost
        radius={24}
        style={{
          padding: 18,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
        }}
      >
        <Icon sf="checkmark.circle.fill" size={22} color={OnScene.text} />
        <Text
          accessibilityLiveRegion="polite"
          style={{
            color: OnScene.text,
            fontSize: 15,
            lineHeight: 21,
            flex: 1,
            ...sceneShadow,
          }}
        >
          {t("onboarding.inviteThanks")}
        </Text>
      </Frost>
    );

  const ageN = parseInt(age, 10);
  const ageOK = ageN > 0 && ageN < 120;
  const q =
    ask === "age"
      ? "onboarding.inviteAgeQ"
      : ask === "conditions"
        ? "onboarding.inviteCondQ"
        : "onboarding.inviteMedQ";
  const why =
    ask === "age"
      ? "onboarding.inviteAgeWhy"
      : ask === "conditions"
        ? "onboarding.inviteCondWhy"
        : "onboarding.inviteMedWhy";
  const field = {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.45)",
    backgroundColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 14,
    color: OnScene.text,
    fontSize: 18,
  } as const;
  const chip = (
    label: string,
    on: boolean,
    onPress: () => void,
    testID: string,
  ) => (
    <PressableScale
      key={testID}
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      haptic="selection"
      onPress={onPress}
      style={{
        minHeight: 44,
        paddingHorizontal: 14,
        justifyContent: "center",
        borderRadius: 999,
        backgroundColor: on ? "#FFFFFF" : "rgba(255,255,255,0.14)",
        borderWidth: 1,
        borderColor: on ? "#FFFFFF" : "rgba(255,255,255,0.45)",
      }}
    >
      <Text
        style={{
          color: on ? "#14161F" : OnScene.text,
          fontSize: 15,
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
    </PressableScale>
  );

  const canSave =
    ask === "age"
      ? ageOK
      : ask === "conditions"
        ? conds.length > 0
        : !!medText.trim();
  const save = () => {
    if (ask === "age") return finish(() => applyProfile({ age: String(ageN) }));
    if (ask === "conditions") {
      // "None of these" is a none answer the graph keeps (answered_none), not just a skipped question.
      if (conds.includes("none")) saveNoneAnswer("conditions", activeId()).catch(() => {});
      return finish(
        conds.includes("none") ? undefined : () => applyProfile({ on: conds }),
      );
    }
    const name = med.current.trim();
    if (name && medCheck.check([name])) return;
    return finish(name ? () => applyProfile({ meds: [name] }) : undefined);
  };

  return (
    <Frost radius={24} style={{ padding: 18, gap: 12 }}>
      <View testID={`invite-${ask}`} style={{ gap: 12 }}>
        <Text
          style={{
            color: OnScene.soft,
            fontSize: 13,
            fontWeight: "600",
            ...sceneShadow,
          }}
        >
          {t("onboarding.inviteKicker")}
        </Text>
        <Text
          ref={header}
          accessibilityRole="header"
          style={{
            color: OnScene.text,
            fontSize: 19,
            fontWeight: "700",
            lineHeight: 25,
            ...sceneShadow,
          }}
        >
          {t(q)}
        </Text>
        <Text
          style={{
            color: OnScene.soft,
            fontSize: 15,
            lineHeight: 21,
            ...sceneShadow,
          }}
        >
          {t(why)}
        </Text>

        {ask === "age" ? (
          <TextInput
            testID="invite-age-input"
            accessibilityLabel={t("onboarding.inviteAgeLabel")}
            value={age}
            onChangeText={(s) => setAge(s.replace(/\D/g, "").slice(0, 3))}
            keyboardType="number-pad"
            returnKeyType="done"
            maxLength={3}
            placeholder={t("onboarding.inviteAgeLabel")}
            placeholderTextColor={OnScene.faint}
            onSubmitEditing={() => ageOK && save()}
            style={[field, { width: 180 }]}
          />
        ) : null}
        {ask === "conditions" ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {CONDS.map(([id, key]) =>
              chip(
                t(key),
                conds.includes(id),
                () =>
                  setConds((x) =>
                    x.includes(id)
                      ? x.filter((y) => y !== id)
                      : [...x.filter((y) => y !== "none"), id],
                  ),
                `invite-${id}`,
              ),
            )}
            {chip(
              t("onboarding.condNone"),
              conds.includes("none"),
              () => setConds((x) => (x.includes("none") ? [] : ["none"])),
              "invite-none",
            )}
          </View>
        ) : null}
        {ask === "meds" ? (
          <TextInput
            testID="invite-med-input"
            accessibilityLabel={t("onboarding.inviteMedLabel")}
            value={medText}
            onChangeText={(s) => {
              med.current = s;
              setMedText(s);
              medCheck.clear();
            }}
            // Commit what the keyboard really holds (dictation and autocorrect can land late).
            onEndEditing={(e) => {
              med.current = e.nativeEvent.text;
            }}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            placeholder={t("onboarding.inviteMedPh")}
            placeholderTextColor={OnScene.faint}
            style={field}
          />
        ) : null}
        {ask === "meds" ? (
          <MedCheck
            check={medCheck}
            onPick={(typed, name) => {
              med.current = swapMed(med.current, typed, name);
              setMedText(med.current);
            }}
          />
        ) : null}

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon sf="lock.fill" size={13} color={OnScene.soft} />
          <Text style={{ color: OnScene.soft, fontSize: 13, ...sceneShadow }}>
            {t("onboarding.inviteLock")}
          </Text>
        </View>
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <PressableScale
            testID="invite-later"
            accessibilityRole="button"
            haptic="selection"
            onPress={() => finish()}
            style={{ minHeight: 44, justifyContent: "center" }}
          >
            <Text
              style={{
                color: OnScene.text,
                fontSize: 15,
                fontWeight: "600",
                ...sceneShadow,
              }}
            >
              {t("onboarding.notNow")}
            </Text>
          </PressableScale>
          <PressableScale
            testID="invite-save"
            accessibilityRole="button"
            disabled={!canSave}
            haptic="selection"
            onPress={save}
            style={{
              minHeight: 44,
              paddingHorizontal: 22,
              justifyContent: "center",
              borderRadius: 999,
              backgroundColor: "#FFFFFF",
            }}
          >
            <Text style={{ color: "#14161F", fontSize: 16, fontWeight: "600" }}>
              {t("onboarding.inviteSave")}
            </Text>
          </PressableScale>
        </View>
      </View>
    </Frost>
  );
}
