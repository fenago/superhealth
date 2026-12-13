import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, Text, TextInput, View } from "react-native";

import { GlassButton, GlassCard, useReduceMotion } from "@/components/glass";
import { RedFlagCard } from "@/components/red-flag-card";
import { Screen } from "@/components/ui";
import { Radius, Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import { announce, press, success, tick } from "@/lib/haptics";
import { useLang } from "@/lib/i18n";
import { usePeople } from "@/lib/people";
import { detectRedFlags, type RedFlag } from "@/lib/red-flags";
import { hear, saidNone, TOPICS, type Heard } from "@/lib/tell";
import { useDictation } from "@/lib/voice";
import { suggestRows } from "@/lib/you";

/**
 * "Tell me about you" (/you/tell): one question at a time about medicines, conditions, allergies,
 * doctor, insurance and language. The person types or taps the mic and talks. Each answer becomes
 * suggestions in "Things I learned"; nothing is confirmed until the person says yes there.
 * Every answer is checked for emergency or crisis words first (911 / 988 card).
 */
export default function TellScreen() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const [step, setStep] = useState(0);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [heard, setHeard] = useState<{ items: Heard[]; none: boolean } | null>(
    null,
  );
  const [saved, setSaved] = useState(0);
  const [flag, setFlag] = useState<RedFlag | null>(null);
  const done = step >= TOPICS.length;
  const topic = TOPICS[Math.min(step, TOPICS.length - 1)];
  const question = t(`you.tell_q_${topic}` as never);

  const onSpoken = useCallback((text: string) => {
    setAnswer((a) => (a ? `${a} ${text}` : text));
  }, []);
  const mic = useDictation(onSpoken, lang);

  // A buzz when listening starts and when it stops (also when the phone stops it after a pause).
  const was = useRef(false);
  useEffect(() => {
    if (mic.listening !== was.current) {
      if (mic.listening) press();
      else tick();
      announce(mic.listening ? t("you.tellListening") : "");
      was.current = mic.listening;
    }
  }, [mic.listening, t]);

  const next = async (skip = false) => {
    if (mic.listening) mic.stop();
    const a = skip ? "" : answer.trim();
    if (a) {
      const f = detectRedFlags(a);
      if (f.level) setFlag(f);
    }
    setBusy(true);
    try {
      const items = a
        ? await hear(topic, question, a, (k, v) =>
            t(`you.${k}` as never, v as never),
          )
        : [];
      const n = items.length
        ? await suggestRows(
            active,
            items.map((h) => ({
              kind: h.kind,
              values: h.values,
              extra: h.extra,
              ref: h.ref,
            })),
          )
        : 0;
      setSaved((x) => x + n);
      setHeard(a ? { items, none: saidNone(a) } : null);
      if (items.length) success();
    } catch (e) {
      console.warn("tell: save failed", e);
    } finally {
      setBusy(false);
      setAnswer("");
      setStep((s) => s + 1);
    }
  };

  return (
    <Screen noTopInset>
      <Text key="intro" style={[Type.body, { color: c.textSecondary }]}>
        {t("you.tellIntro")}
      </Text>

      {/* One stable block, so cards coming and going don't reshuffle Screen's entrance animation. */}
      <View key="body" style={{ gap: 16 }}>
      {flag?.level ? <RedFlagCard key="flag" flag={flag} /> : null}

      {heard ? (
        <GlassCard key="heard" gap={6} testID="tell-heard">
          <Text
            accessibilityLiveRegion="polite"
            style={[Type.subheadline, { color: c.textSecondary }]}
          >
            {heard.items.length
              ? t("you.tellHeard")
              : heard.none
                ? t("you.tellNone")
                : t("you.tellNothing")}
          </Text>
          {heard.items.map((h, i) => (
            <Text key={i} style={[Type.headline, { color: c.text }]}>
              {`• ${h.text}`}
            </Text>
          ))}
        </GlassCard>
      ) : null}

      {done ? (
        <GlassCard key="done" gap={10} tint="primary" testID="tell-done">
          <Text
            accessibilityRole="header"
            style={[Type.title2, { color: c.text }]}
          >
            {t("you.tellDone")}
          </Text>
          <Text style={[Type.body, { color: c.text }]}>
            {saved
              ? t("you.tellDoneBody", { n: saved })
              : t("you.tellDoneNone")}
          </Text>
          <GlassButton
            testID="tell-review"
            title={t("you.tellReview")}
            onPress={() =>
              router.canGoBack()
                ? router.back()
                : router.replace("/you" as never)
            }
          />
          <GlassButton
            testID="tell-again"
            title={t("you.tellAgain")}
            variant="glass"
            onPress={() => {
              setStep(0);
              setHeard(null);
              setSaved(0);
              setFlag(null);
            }}
          />
        </GlassCard>
      ) : (
        <GlassCard key={`q-${step}`} gap={12} testID={`tell-q-${topic}`}>
          <Text style={[Type.footnote, { color: c.textSecondary }]}>
            {t("you.tellStep", { n: step + 1, total: TOPICS.length })}
          </Text>
          <Text
            accessibilityRole="header"
            style={[Type.title3, { color: c.text }]}
          >
            {question}
          </Text>

          <MicCircle
            available={mic.available}
            listening={mic.listening}
            onPress={mic.listening ? mic.stop : mic.start}
          />
          {mic.error || !mic.available ? (
            <Text style={[Type.footnote, { color: c.textSecondary }]}>
              {mic.error || t("you.tellNoMic")}
            </Text>
          ) : null}

          <TextInput
            testID="tell-answer"
            accessibilityLabel={question}
            placeholder={t("you.tellPh")}
            placeholderTextColor={c.textSecondary}
            value={answer}
            onChangeText={setAnswer}
            multiline
            style={{
              minHeight: 88,
              textAlignVertical: "top",
              borderWidth: 0.5,
              borderColor: c.glassStroke,
              backgroundColor: c.glassFill,
              borderRadius: Radius.control,
              paddingHorizontal: 14,
              paddingVertical: 12,
              fontSize: 17,
              color: c.text,
            }}
          />
          {busy ? (
            <Text
              accessibilityLiveRegion="polite"
              style={[Type.subheadline, { color: c.textSecondary }]}
            >
              {t("you.tellThinking")}
            </Text>
          ) : null}
          <GlassButton
            testID="tell-next"
            title={t("you.tellNext")}
            onPress={() => next(false)}
            loading={busy}
            disabled={busy || !answer.trim()}
          />
          <View style={{ flexDirection: "row", gap: 10 }}>
            {step > 0 ? (
              <GlassButton
                testID="tell-back"
                title={t("you.tellBack")}
                variant="glass"
                disabled={busy}
                onPress={() => {
                  if (mic.listening) mic.stop();
                  setHeard(null);
                  setStep((s) => Math.max(0, s - 1));
                }}
                style={{ flex: 1 }}
              />
            ) : null}
            <GlassButton
              testID="tell-skip"
              title={t("you.tellSkip")}
              variant="glass"
              disabled={busy}
              onPress={() => next(true)}
              style={{ flex: 1 }}
            />
          </View>
        </GlassCard>
      )}
      </View>
    </Screen>
  );
}

/** The big mic: a pulsing ring and "Listening…" while it hears you; a still ring with Reduce Motion. */
function MicCircle({
  available,
  listening,
  onPress,
}: {
  available: boolean;
  listening: boolean;
  onPress: () => void;
}) {
  const c = useTheme();
  const t = useT();
  const still = useReduceMotion();
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!listening || still) {
      pulse.stopAnimation();
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 1300,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [listening, still, pulse]);
  if (!available) return null;
  const size = 76;
  return (
    <View style={{ alignItems: "center", gap: 8, paddingVertical: 4 }}>
      <View
        style={{
          width: size + 28,
          height: size + 28,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {listening ? (
          <Animated.View
            pointerEvents="none"
            style={{
              position: "absolute",
              width: size + 24,
              height: size + 24,
              borderRadius: (size + 24) / 2,
              borderWidth: 3,
              borderColor: c.human,
              opacity: still
                ? 0.7
                : pulse.interpolate({ inputRange: [0, 1], outputRange: [0.8, 0] }),
              transform: still
                ? []
                : [
                    {
                      scale: pulse.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0.85, 1.2],
                      }),
                    },
                  ],
            }}
          />
        ) : null}
        <Pressable
          testID="tell-mic"
          accessibilityRole="button"
          accessibilityLabel={
            listening ? t("you.tellStopLabel") : t("you.tellMicLabel")
          }
          accessibilityState={{ selected: listening }}
          onPress={onPress}
          style={({ pressed }) => ({
            width: size,
            height: size,
            borderRadius: size / 2,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: listening ? c.human : c.glassFill,
            borderWidth: 1,
            borderColor: listening ? c.human : c.glassStroke,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Text accessible={false} style={{ fontSize: 32 }}>
            {listening ? "⏹" : "🎙️"}
          </Text>
        </Pressable>
      </View>
      <Text
        accessibilityLiveRegion="polite"
        style={[
          Type.headline,
          { color: listening ? c.human : c.textSecondary },
        ]}
      >
        {listening ? t("you.tellListening") : t("you.tellMic")}
      </Text>
    </View>
  );
}
