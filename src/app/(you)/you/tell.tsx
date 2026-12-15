import { router, useLocalSearchParams } from "expo-router";
import { intlLocale } from '@/lib/languages';
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, Text, TextInput, View } from "react-native";

import { FoundList } from "@/components/found-list";
import { GlassButton, GlassCard, useReduceMotion } from "@/components/glass";
import { RedFlagCard } from "@/components/red-flag-card";
import { Screen } from "@/components/ui";
import { Radius, Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import { type Found } from "@/lib/extract";
import { extractChecked } from "@/lib/reader/said";
import { announce, press, success, tick } from "@/lib/haptics";
import { useLang } from "@/lib/i18n";
import { usePeople } from "@/lib/people";
import { detectRedFlags, type RedFlag } from "@/lib/red-flags";
import { hear, isLongAnswer, meansNone, noneOfTopic, TOPICS, type Heard } from "@/lib/tell";
import { useDictation } from "@/lib/voice";
import { learningAllowedNow } from "@/lib/learn-prefs";
import { takeHandedText } from "@/lib/handoff";
import { pickAnyRecord } from "@/lib/add-record";
import { markExtracted, saveFound, saveSourceText, setNone, suggestRows } from "@/lib/you";
import { localeOf } from "@/lib/format";

/**
 * "Tell me about you" (/you/tell).
 *
 * First: paste or talk. Paste anything (a summary of health emails, a doctor's note, a list) or tap
 * the mic and just talk. The AI the person chose reads it all (long text in chunks) and lists what
 * it found: conditions, medicines with dose, allergies, surgeries, doctors, insurance, vaccines,
 * family history, vitals, and loose facts. "I found these. Save?" with a switch on each; only what
 * stays on is saved. "I don't have allergies" becomes "No known allergies".
 *
 * Or: one question at a time (medicines, conditions, allergies, doctor, insurance, language). Each
 * answer becomes suggestions in "Things I learned"; a long answer is read whole like a paste.
 * Everything is checked for emergency or crisis words first (911 / 988 card).
 */
export default function TellScreen() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const [mode, setMode] = useState<"free" | "steps">("free");
  const [step, setStep] = useState(0);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [heard, setHeard] = useState<{ items: Heard[]; none: boolean } | null>(
    null,
  );
  /** Paste or talk: what was found, waiting for "Save". */
  const [found, setFound] = useState<{ items: Found[]; usedAI: boolean; skipped?: number; read?: number; privateLines?: number; failed?: number; checking?: boolean } | null>(null);
  // The AI check after the instant rules read (reader/said.ts): stopped when they save or go back.
  const checkStop = useRef<AbortController | null>(null);
  useEffect(() => () => checkStop.current?.abort(), []);
  // The words they pasted or said, kept as a document so every fact can point back to them.
  const [sourceText, setSourceText] = useState("");
  // The pasted text is kept as a document before anything is read from it (store first).
  const [docId, setDocId] = useState<string | null>(null);
  const [learnOff, setLearnOff] = useState(false);
  const [savedFree, setSavedFree] = useState<number | null>(null);
  const [saved, setSaved] = useState(0);
  const [flag, setFlag] = useState<RedFlag | null>(null);
  const done = step >= TOPICS.length;
  const topic = TOPICS[Math.min(step, TOPICS.length - 1)];
  const question = t(`you.tell_q_${topic}` as never);

  const onSpoken = useCallback((text: string) => {
    setAnswer((a) => (a ? `${a} ${text}` : text));
  }, []);
  const mic = useDictation(onSpoken, lang);
  // Opened from You's "Talk" button: start listening right away (once).
  const { talk, file } = useLocalSearchParams<{ talk?: string; file?: string }>();
  const autoTalked = useRef(false);
  useEffect(() => {
    if (talk === "1" && mic.available && !autoTalked.current) {
      autoTalked.current = true;
      mic.start();
    }
  }, [talk, mic]);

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

  const checkFlags = (a: string) => {
    const f = detectRedFlags(a);
    if (f.level) setFlag(f);
  };

  /** Read the whole text and show "I found these. Save?". */
  const findFacts = async (text: string, name?: string) => {
    if (mic.listening) mic.stop();
    const a = text.trim();
    if (!a) return;
    checkFlags(a);
    setBusy(true);
    setSavedFree(null);
    setProgress(t("you.tellThinking"));
    const label = name || t("you.pasteLabel", { date: new Date().toLocaleDateString(intlLocale(lang), { month: "short", day: "numeric", year: "numeric" }) });
    const doc = await saveSourceText(active, a, label).catch(() => null);
    setDocId(doc);
    setSourceText(a);
    // "Learn about me" → pasted text is off or paused: the text is kept, nothing is read from it.
    const allowed = await learningAllowedNow("pastes");
    setLearnOff(!allowed);
    if (!allowed) {
      await markExtracted(doc, "skipped");
      setBusy(false);
      setProgress("");
      announce(t("you.learnOffPaste"));
      return;
    }
    checkStop.current?.abort();
    const stop = new AbortController();
    checkStop.current = stop;
    try {
      // Two readers: the rules' items show at once (and can be saved); the AI then reads the same text and
      // adds what is really in it, marking any value the two read differently (reader/said.ts).
      let shown = false;
      const r = await extractChecked(a, {
        signal: stop.signal,
        onRules: (rr) => {
          shown = true;
          setFound({ items: rr.items, usedAI: false, checking: true });
          setBusy(false);
          setProgress("");
          announce(t("you.aiChecking"));
        },
        onProgress: (d, n) => n > 1 && d < n && setProgress(t("you.pasteProgress", { n: d + 1, total: n })),
      });
      await markExtracted(doc, "done");
      if (stop.signal.aborted) return;
      // Keep any switch they already flipped on the instant list.
      setFound((prev) =>
        prev === null && shown
          ? null
          : {
              items: r.items.map((x) => ({ ...x, on: prev?.items.find((p) => p.key === x.key)?.on ?? x.on })),
              usedAI: r.usedAI,
              skipped: r.skippedChunks,
              read: r.chunks,
              privateLines: r.privateLines,
              failed: r.failedChunks,
            },
      );
      announce(r.items.length ? t("you.foundTitle") : t("you.foundEmpty"));
      if (r.items.length) success();
    } catch (e) {
      console.warn("tell: extract failed", e);
      await markExtracted(doc, "failed");
      setFound({ items: [], usedAI: false });
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  // Opened from "Add a record" with a file: read what it says (the text was handed over, never put in the URL).
  const tookFile = useRef(false);
  useEffect(() => {
    if (file !== "1" || tookFile.current) return;
    tookFile.current = true;
    const h = takeHandedText();
    // After this render, not inside it (reading sets state).
    if (h?.text) setTimeout(() => findFacts(h.text, h.name), 0);
    else
      // Opened without a file (e.g. from the VA screen): open the file picker here.
      setTimeout(async () => {
        const r = await pickAnyRecord(active).catch(() => ({ kind: "unreadable" as const }));
        if (!r) return;
        if (r.kind === "text") findFacts(r.text);
        else if (r.kind === "lab" || r.kind === "scanned") router.replace({ pathname: "/tools/lab-photo", params: { open: r.uri } } as never);
        else if (r.kind === "fhir") setProgress(t("care.addFhirDone", { n: String(r.result.added) }));
        else setProgress(t("care.addUnreadable"));
      }, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  const saveFree = async () => {
    if (!found) return;
    checkStop.current?.abort();
    setBusy(true);
    try {
      const d = new Date().toLocaleDateString(localeOf(lang), {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
      const label = t("you.pasteLabel", { date: d });
      const ref = docId ?? (sourceText ? await saveSourceText(active, sourceText, label).catch(() => null) : null);
      const n = await saveFound(active, found.items, {
        source: "interview",
        ref: ref ? `doc:${ref}` : "tell:paste",
        label,
        insurance: (name) => (name ? t("you.tellInsHas", { text: name }) : t("you.tellInsNone")),
      });
      setSavedFree(n);
      setFound(null);
      setAnswer("");
      announce(t("you.foundSaved", { n }));
      success();
    } catch (e) {
      console.warn("tell: save failed", e);
    } finally {
      setBusy(false);
    }
  };

  const next = async (skip = false) => {
    if (mic.listening) mic.stop();
    const a = skip ? "" : answer.trim();
    // A long answer is a paste or a ramble: read all of it, not just this topic.
    if (a && isLongAnswer(a)) {
      setMode("free");
      await findFacts(a);
      return;
    }
    if (a) checkFlags(a);
    setBusy(true);
    try {
      const none = !!a && meansNone(topic, a);
      // "I don't have allergies" is an answer: the record now says "No known allergies".
      const nw = noneOfTopic(topic);
      if (none && nw) await setNone(active, nw, true);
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
      setHeard(a ? { items, none } : null);
      if (items.length || none) success();
    } catch (e) {
      console.warn("tell: save failed", e);
    } finally {
      setBusy(false);
      setAnswer("");
      setStep((s) => s + 1);
    }
  };

  const input = (testID: string, label: string, big: boolean) => (
    <TextInput
      testID={testID}
      accessibilityLabel={label}
      placeholder={big ? t("you.pastePh") : t("you.tellPh")}
      placeholderTextColor={c.textSecondary}
      value={answer}
      onChangeText={setAnswer}
      multiline
      scrollEnabled
      style={{
        minHeight: big ? 160 : 88,
        maxHeight: big ? 360 : 220,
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
  );
  const micBlock = (
    <>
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
    </>
  );
  const thinking = busy ? (
    <Text
      accessibilityLiveRegion="polite"
      style={[Type.subheadline, { color: c.textSecondary }]}
    >
      {progress || t("you.tellThinking")}
    </Text>
  ) : null;

  return (
    <Screen noTopInset>
      <Text key="intro" style={[Type.body, { color: c.textSecondary }]}>
        {mode === "free" ? t("you.pasteIntro") : t("you.tellIntro")}
      </Text>

      {/* One stable block, so cards coming and going don't reshuffle Screen's entrance animation. */}
      <View key="body" style={{ gap: 16 }}>
      {flag?.level ? <RedFlagCard key="flag" flag={flag} /> : null}

      {mode === "free" ? (
        found ? (
          <GlassCard key="found" gap={10} testID="tell-found">
            <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
              {found.items.length ? t("you.foundTitle") : t("you.foundEmpty")}
            </Text>
            {found.checking ? (
              <Text accessibilityLiveRegion="polite" style={[Type.footnote, { color: c.textSecondary }]} testID="tell-ai-checking">
                {progress || t("you.aiChecking")}
              </Text>
            ) : !found.usedAI ? (
              <Text style={[Type.footnote, { color: c.textSecondary }]}>
                {t("you.foundNoAI")}
              </Text>
            ) : null}
            {found.skipped ? (
              <Text style={[Type.footnote, { color: c.textSecondary }]} testID="tell-partial">
                {t("you.foundPartial", { read: String(found.read ?? 0), rest: String(found.skipped) })}
              </Text>
            ) : null}
            {found.failed ? (
              <Text style={[Type.footnote, { color: c.textSecondary }]}>
                {t("you.foundFailed", { n: String(found.failed) })}
              </Text>
            ) : null}
            {found.privateLines ? (
              <Text style={[Type.footnote, { color: c.textSecondary }]}>
                {t("you.foundPrivate")}
              </Text>
            ) : null}
            {/* A long list: the same save button at the top, so they don't have to scroll to the end. */}
            {found.items.length > 3 ? (
              <GlassButton
                testID="tell-found-save-top"
                title={t("you.foundSave", { n: found.items.filter((x) => x.on).length })}
                onPress={saveFree}
                loading={busy}
                disabled={busy || !found.items.some((x) => x.on)}
              />
            ) : null}
            {found.items.length ? (
              <FoundList items={found.items} onChange={(items) => setFound({ ...found, items })} />
            ) : null}
            {found.items.length ? (
              <GlassButton
                testID="tell-found-save"
                title={t("you.foundSave", { n: found.items.filter((x) => x.on).length })}
                onPress={saveFree}
                loading={busy}
                disabled={busy || !found.items.some((x) => x.on)}
              />
            ) : null}
            <GlassButton
              testID="tell-found-back"
              title={t("you.foundBack")}
              variant="glass"
              disabled={busy}
              onPress={() => {
                checkStop.current?.abort();
                setFound(null);
              }}
            />
          </GlassCard>
        ) : (
          <GlassCard key="free" gap={12} testID="tell-free">
            {savedFree !== null ? (
              <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
                <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
                  {savedFree ? t("you.foundSaved", { n: savedFree }) : t("you.tellDoneNone")}
                </Text>
                <GlassButton
                  testID="tell-free-review"
                  title={t("you.foundSeeRecord")}
                  onPress={() => (router.canGoBack() ? router.back() : router.replace("/you" as never))}
                />
              </View>
            ) : null}
            {learnOff ? (
              <View accessibilityLiveRegion="polite" style={{ gap: 6 }}>
                <Text style={[Type.body, { color: c.text }]}>{t("you.learnOffPaste")}</Text>
                <GlassButton testID="tell-learn-settings" title={t("you.learnSettings")} variant="glass" onPress={() => router.push("/more/learn" as never)} />
              </View>
            ) : null}
            <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
              {t("you.pasteTitle")}
            </Text>
            {micBlock}
            {input("tell-paste", t("you.pasteTitle"), true)}
            {answer.length > 400 ? (
              <Text style={[Type.footnote, { color: c.textSecondary }]}>
                {t("you.pasteLength", { n: answer.length.toLocaleString() })}
              </Text>
            ) : null}
            {thinking}
            <GlassButton
              testID="tell-find"
              title={t("you.pasteFind")}
              icon="sparkles"
              onPress={() => findFacts(answer)}
              loading={busy}
              disabled={busy || !answer.trim()}
            />
            <Text
              testID="tell-steps"
              accessibilityRole="button"
              onPress={() => {
                if (mic.listening) mic.stop();
                setMode("steps");
              }}
              style={[Type.subheadline, { color: c.link, fontWeight: "600", paddingVertical: 8, textAlign: "center" }]}
            >
              {t("you.pasteOrSteps")}
            </Text>
          </GlassCard>
        )
      ) : null}

      {mode === "steps" && heard ? (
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

      {mode !== "steps" ? null : done ? (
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

          {micBlock}
          {input("tell-answer", question, false)}
          {thinking}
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
          <Text
            accessibilityRole="button"
            onPress={() => {
              if (mic.listening) mic.stop();
              setMode("free");
            }}
            style={[Type.subheadline, { color: c.link, fontWeight: "600", paddingVertical: 8, textAlign: "center" }]}
          >
            {t("you.stepsOrPaste")}
          </Text>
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
