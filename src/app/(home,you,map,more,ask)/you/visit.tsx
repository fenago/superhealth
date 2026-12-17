import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Switch, Text, TextInput, View } from "react-native";

import { FoundList } from "@/components/found-list";
import { GlassButton, GlassCard } from "@/components/glass";
import { MicButton } from "@/components/mic-button";
import { RedFlagCard } from "@/components/red-flag-card";
import { Chip, Screen } from "@/components/ui";
import { Radius, Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import { extractFacts, summarizeVisit, type Found, type VisitSummary } from "@/lib/extract";
import { announce, success } from "@/lib/haptics";
import { useLang } from "@/lib/i18n";
import { usePeople } from "@/lib/people";
import { detectRedFlags, type RedFlag } from "@/lib/red-flags";
import { addReminder, askPermission, supported } from "@/lib/reminders";
import { medKey } from "@/lib/repo/dedupe";
import { markExtracted, markStopped, saveFound, saveSourceText, saveVisit, scheduleFollowUp, useYou } from "@/lib/you";
import { AddToCalendar } from "@/components/add-to-calendar";
import { ShareButton } from "@/components/share-button";
import { learningAllowedNow } from "@/lib/learn-prefs";
import { ActionPill, LearnedChip } from "@/components/care-ui";
import { careTeamOf, loadCareTeam, sameDoctor } from "@/lib/care-team";
import { partialDate } from "@/lib/partial-date";
import { learnFromExchange } from "@/lib/learn-exchange";
import { localeOf } from "@/lib/format";

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * "What did the doctor say?" (/you/visit, also offered after a video visit with ?video=1).
 * The person talks, types or pastes what happened. The AI they chose makes a short summary (what
 * was found, medicine changes, tests ordered, follow-up date) and pulls out facts like "paste or
 * talk". They check everything, then it is saved as a visit in their record; facts they keep go
 * into the record, medicines the doctor stopped can be marked stopped, and the follow-up can
 * become a reminder. Nothing is saved before they tap Save.
 */
export default function VisitSummaryScreen() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const { data } = useYou(active);
  const params = useLocalSearchParams<{ video?: string; quick?: string }>();
  const video = params.video === "1";
  // ?quick=1 (My Care's "I had a visit"): just the date, the doctor and why. Notes stay one tap away.
  const [quick, setQuick] = useState(params.quick === "1");
  const [reason, setReason] = useState("");
  const [dateErr, setDateErr] = useState("");
  const [text, setText] = useState("");
  const [day, setDay] = useState<"today" | "yesterday" | "other">("today");
  const [otherDate, setOtherDate] = useState("");
  const [doctor, setDoctor] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [flag, setFlag] = useState<RedFlag | null>(null);
  const [result, setResult] = useState<{ visit: VisitSummary; usedAI: boolean } | null>(null);
  const [items, setItems] = useState<Found[]>([]);
  const [remind, setRemind] = useState(true);
  const [followDate, setFollowDate] = useState("");
  const [stops, setStops] = useState<{ name: string; ids: string[]; on: boolean }[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const [learned, setLearned] = useState(0);
  const [doctorId, setDoctorId] = useState<string | null>(null);
  const [docId, setDocId] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ visit: VisitSummary; doctor: string; date: string; followOn?: string; orderId: string | null } | null>(null);

  // Quick mode starts with their primary doctor filled in (they can change it).
  const primaryName = data ? ((careTeamOf(data).find((m) => m.isPrimary && m.kind !== "telehealth") ?? careTeamOf(data).find((m) => m.kind === "doctor"))?.name ?? "") : "";
  const [doctorTouched, setDoctorTouched] = useState(false);
  const doctorQ = doctorTouched ? doctor : doctor || primaryName;

  const fmtDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(localeOf(lang), { month: "long", day: "numeric", year: "numeric" });

  /** Quick save: a past visit with no notes, saved as a visit (no AI). */
  const saveQuick = async () => {
    let visitedOn = visitDate();
    if (day === "other") {
      const p = partialDate(otherDate.trim().replace(/^(\d{1,2}\/\d{1,2}\/)(\d{2})$/, (_, a: string, y: string) => `${a}20${y}`));
      if (!p || !DATE_RE.test(p)) {
        setDateErr(t("care.quickVisitDateBad"));
        return;
      }
      if (p > iso(new Date())) {
        setDateErr(t("care.quickVisitFuture"));
        return;
      }
      visitedOn = p;
    }
    setDateErr("");
    setBusy(true);
    try {
      await saveVisit(active, {
        summary: reason.trim() || t("care.quickVisitDefault"),
        visitedOn,
        doctor: doctorQ.trim() || undefined,
        found: [],
        medChanges: [],
        tests: [],
        raw: "",
      });
      const msg = t("care.quickVisitSaved", { date: fmtDay(visitedOn) });
      setDone(msg);
      announce(msg);
      success();
    } catch (e) {
      console.warn("quick visit save", e);
      setDateErr(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  /** The visit date, worked out when it is used (not during render). */
  const visitDate = () => {
    const now = new Date();
    if (day === "yesterday") now.setDate(now.getDate() - 1);
    return day === "other" && DATE_RE.test(otherDate.trim()) ? otherDate.trim() : iso(now);
  };

  const make = async () => {
    const a = text.trim();
    if (!a) return;
    const f = detectRedFlags(a);
    if (f.level) setFlag(f);
    setBusy(true);
    setProgress(t("you.visitMaking"));
    // Store first: the notes are kept as a document before anything is read from them.
    const doc = await saveSourceText(active, a, t("you.visitTitle"), { subkind: "visit_notes", origin: "paste" }).catch(() => null);
    setDocId(doc);
    try {
      const r = await summarizeVisit(a);
      setProgress(t("you.visitFinding"));
      // "Learn about me" off for pasted text: the summary is made, but no facts are pulled out.
      const ex = (await learningAllowedNow("pastes"))
        ? await extractFacts(a, {
            onProgress: (d, n) => n > 1 && d < n && setProgress(t("you.pasteProgress", { n: d + 1, total: n })),
          })
        : { items: [] as Found[] };
      await markExtracted(doc, ex.items.length ? "done" : "skipped");
      // This screen saves the visit itself: a date the notes give fills in "When" (if left on today).
      const noted = ex.items.find((x) => x.type === "visit" && x.date && DATE_RE.test(x.date));
      if (noted?.date && day === "today" && noted.date < iso(new Date())) {
        setDay("other");
        setOtherDate(noted.date);
      }
      setResult(r);
      setItems(ex.items.filter((x) => x.type !== "visit"));
      setFollowDate(r.visit.followUp?.date ?? "");
      if (!doctor && r.visit.doctor) setDoctor(r.visit.doctor);
      // Medicines the doctor said to stop that are in the record: offer "Mark as stopped".
      const meds = data?.meds ?? [];
      setStops(
        r.visit.medChanges
          .filter((m) => m.change === "stop")
          .map((m) => {
            const k = medKey(m.name);
            const row = meds.find((x) => x.ids.length && (medKey(x.title) === k || medKey(x.values.raw_text) === k));
            return row ? { name: row.title, ids: row.ids, on: true } : null;
          })
          .filter((x): x is { name: string; ids: string[]; on: boolean } => !!x),
      );
      announce(t("you.visitReady"));
      success();
    } catch (e) {
      console.warn("visit summary", e);
      await markExtracted(doc, "failed");
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const save = async () => {
    if (!result) return;
    setBusy(true);
    try {
      const visitedOn = visitDate();
      const v = result.visit;
      const fu = DATE_RE.test(followDate.trim()) ? followDate.trim() : undefined;
      const label = t("you.visitLabel", {
        date: new Date(`${visitedOn}T12:00:00`).toLocaleDateString(localeOf(lang), {
          month: "short",
          day: "numeric",
          year: "numeric",
        }),
      });
      const sv = await saveVisit(active, {
        summary: v.summary,
        visitedOn,
        doctor: doctor.trim() || undefined,
        found: v.found,
        medChanges: v.medChanges,
        tests: v.tests,
        followUp: v.followUp || fu ? { what: v.followUp?.what ?? "", date: fu } : undefined,
        raw: text,
        video,
        docId,
      });
      setSaved({ visit: v, doctor: doctor.trim(), date: visitedOn, followOn: fu, orderId: sv.followUpOrderId });
      const n = await saveFound(active, items, {
        source: "interview",
        ref: docId ? `doc:${docId}` : video ? "visit:video" : "visit",
        label,
        insurance: (name) => (name ? t("you.tellInsHas", { text: name }) : t("you.tellInsNone")),
      });
      const stopIds = stops.filter((s) => s.on).flatMap((s) => s.ids);
      if (stopIds.length) await markStopped(stopIds);
      let reminded = false;
      if (remind && fu && supported && (await askPermission())) {
        // The day before the follow-up, at 10 AM (or the day itself if that is already past).
        const d = new Date(`${fu}T10:00:00`);
        const before = new Date(d.getTime() - 86_400_000);
        const when = before.getTime() > Date.now() ? before : d;
        if (when.getTime() > Date.now()) {
          const what = v.followUp?.what || t("you.visitFollowDefault");
          await addReminder({ title: `${t("you.visitReminder")}: ${what}`.slice(0, 120), repeat: "once", hour: 10, minute: 0, date: when.getTime() });
          reminded = true;
        }
      }
      const msg = [t("you.visitSaved"), n ? t("you.foundSaved", { n }) : "", reminded ? t("you.visitReminded") : ""].filter(Boolean).join(" ");
      setDone(msg);
      announce(msg);
      // The doctor's page offers "Is this your doctor?" (NPI Registry) to fill in their details.
      if (doctor.trim())
        loadCareTeam(active)
          .then((team) => setDoctorId(team.find((m) => sameDoctor(m.name, doctor.trim()))?.id ?? null))
          .catch(() => {});
      // Anything else they said about themselves (a doctor's role, a fear, work hours) goes to "I noticed".
      if (!flag?.level) learnFromExchange(active, text, v.summary, { source: "interview", ref: docId ? `doc:${docId}` : "visit" }).then(setLearned);
      success();
    } catch (e) {
      console.warn("visit save", e);
      setDone(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const inputStyle = {
    borderWidth: 0.5,
    borderColor: c.glassStroke,
    backgroundColor: c.glassFill,
    borderRadius: Radius.control,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 17,
    color: c.text,
  } as const;
  const section = (title: string, lines: string[]) =>
    lines.length ? (
      <View style={{ gap: 4 }}>
        <Text accessibilityRole="header" style={[Type.subheadline, { color: c.textSecondary, fontWeight: "700" }]}>
          {title}
        </Text>
        {lines.map((l, i) => (
          <Text key={i} style={[Type.body, { color: c.text }]}>
            {`• ${l}`}
          </Text>
        ))}
      </View>
    ) : null;
  const changeWord = (ch: string) => t(`you.chg_${ch.replace(" ", "_")}` as never);

  if (done)
    return (
      <Screen noTopInset>
        <GlassCard key="done" gap={10} tint="primary" testID="visit-done">
          <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
            {t("you.visitDoneTitle")}
          </Text>
          <Text style={[Type.body, { color: c.text }]}>{done}</Text>
          {doctorId ? (
            <View style={{ flexDirection: "row" }}>
              <ActionPill label={t("care.findDetails")} onPress={() => router.push(`/you/doctor/${doctorId}` as never)} />
            </View>
          ) : null}
          <LearnedChip count={learned} personId={active} />
          {saved?.followOn ? (
            <AddToCalendar
              kind="followup"
              title={saved.doctor ? t("you.visitFollowWith", { doctor: saved.doctor }) : saved.visit.followUp?.what || t("you.visitFollowDefault")}
              start={new Date(`${saved.followOn}T10:00:00`)}
              pickTime
              onAdded={(eventId) => scheduleFollowUp(active, saved.orderId, new Date(`${saved.followOn}T10:00:00`).getTime(), eventId, saved.visit.followUp?.what)}
              testID="visit-followup-calendar"
            />
          ) : null}
          {saved ? (
            <ShareButton
              kind="visit"
              visit={{
                date: saved.date,
                doctor: saved.doctor || undefined,
                said: saved.visit.summary,
                nextSteps: [...saved.visit.tests, ...saved.visit.found],
                medChanges: saved.visit.medChanges.map((m) => `${m.name}: ${changeWord(m.change)}${m.how ? ` (${m.how})` : ""}`),
                followUp: saved.visit.followUp ? [saved.visit.followUp.what, saved.followOn].filter(Boolean).join(" · ") : undefined,
              }}
              testID="visit-share"
            />
          ) : null}
          {quick ? (
            <GlassButton testID="visit-quick-back" title={t("care.re_done")} onPress={() => (router.canGoBack() ? router.back() : router.replace("/you" as never))} />
          ) : (
            <GlassButton title={t("you.visitSee")} onPress={() => router.replace("/you/visits" as never)} />
          )}
        </GlassCard>
      </Screen>
    );

  return (
    <Screen noTopInset>
      {quick ? null : (
        <Text key="intro" style={[Type.body, { color: c.textSecondary }]}>
          {video ? t("you.visitIntroVideo") : t("you.visitIntro")}
        </Text>
      )}
      <View key="body" style={{ gap: 16 }}>
        {flag?.level ? <RedFlagCard key="flag" flag={flag} /> : null}

        {quick && !result ? (
          <GlassCard key="quick" gap={12} testID="visit-quick">
            <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
              {t("care.quickVisitTitle")}
            </Text>
            <Text style={[Type.subheadline, { color: c.textSecondary, fontWeight: "600" }]}>{t("care.quickVisitWhen")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {(["today", "yesterday", "other"] as const).map((d) => (
                <Chip key={d} label={t(`you.visitDay_${d}` as never)} selected={day === d} onPress={() => setDay(d)} />
              ))}
            </View>
            {day === "other" ? (
              <TextInput
                testID="visit-quick-date"
                accessibilityLabel={t("care.quickVisitWhen")}
                placeholder={t("care.quickVisitDatePh")}
                placeholderTextColor={c.textSecondary}
                value={otherDate}
                onChangeText={(x) => {
                  setOtherDate(x);
                  setDateErr("");
                }}
                keyboardType="numbers-and-punctuation"
                style={inputStyle}
              />
            ) : null}
            {dateErr ? (
              <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={[Type.subheadline, { color: c.danger }]}>
                {dateErr}
              </Text>
            ) : null}
            <TextInput
              testID="visit-quick-doctor"
              accessibilityLabel={t("you.visitDoctorPh")}
              placeholder={t("you.visitDoctorPh")}
              placeholderTextColor={c.textSecondary}
              value={doctorQ}
              onChangeText={(x) => {
                setDoctor(x);
                setDoctorTouched(true);
              }}
              style={inputStyle}
            />
            <TextInput
              testID="visit-quick-reason"
              accessibilityLabel={t("care.quickVisitReason")}
              placeholder={t("care.quickVisitReason")}
              placeholderTextColor={c.textSecondary}
              value={reason}
              onChangeText={setReason}
              style={inputStyle}
            />
            <GlassButton testID="visit-quick-save" title={t("care.quickVisitSave")} onPress={saveQuick} loading={busy} disabled={busy} />
            <View style={{ flexDirection: "row" }}>
              <ActionPill testID="visit-quick-notes" label={t("care.quickVisitNotes")} onPress={() => {
                  setDoctor(doctorQ);
                  setQuick(false);
                }} />
            </View>
          </GlassCard>
        ) : !result ? (
          <GlassCard key="input" gap={12} testID="visit-input">
            <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
              {t("you.visitTitle")}
            </Text>
            <Text style={[Type.subheadline, { color: c.textSecondary, fontWeight: "600" }]}>{t("you.visitWhen")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {(["today", "yesterday", "other"] as const).map((d) => (
                <Chip key={d} label={t(`you.visitDay_${d}` as never)} selected={day === d} onPress={() => setDay(d)} />
              ))}
            </View>
            {day === "other" ? (
              <TextInput
                accessibilityLabel={t("you.f_visited_on")}
                placeholder={t("rowlink.datePlaceholder")}
                placeholderTextColor={c.textSecondary}
                value={otherDate}
                onChangeText={setOtherDate}
                style={inputStyle}
              />
            ) : null}
            <TextInput
              testID="visit-doctor"
              accessibilityLabel={t("you.visitDoctorPh")}
              placeholder={t("you.visitDoctorPh")}
              placeholderTextColor={c.textSecondary}
              value={doctor}
              onChangeText={setDoctor}
              style={inputStyle}
            />
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <MicButton big lang={lang} onText={(s) => setText((x) => (x ? `${x} ${s}` : s))} onRedFlag={(f) => setFlag(f)} />
              <Text style={[Type.subheadline, { color: c.textSecondary, flex: 1 }]}>{t("you.visitTalk")}</Text>
            </View>
            <TextInput
              testID="visit-text"
              accessibilityLabel={t("you.visitTitle")}
              placeholder={t("you.visitPh")}
              placeholderTextColor={c.textSecondary}
              value={text}
              onChangeText={setText}
              multiline
              style={[inputStyle, { minHeight: 160, maxHeight: 360, textAlignVertical: "top" }]}
            />
            {busy ? (
              <Text accessibilityLiveRegion="polite" style={[Type.subheadline, { color: c.textSecondary }]}>
                {progress}
              </Text>
            ) : null}
            <GlassButton
              testID="visit-make"
              title={t("you.visitMake")}
              icon="sparkles"
              onPress={make}
              loading={busy}
              disabled={busy || !text.trim()}
            />
          </GlassCard>
        ) : (
          <>
            <GlassCard key="summary" gap={12} testID="visit-summary">
              <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
                {t("you.visitSummaryTitle")}
              </Text>
              {!result.usedAI ? (
                <Text style={[Type.footnote, { color: c.textSecondary }]}>{t("you.visitNoAI")}</Text>
              ) : null}
              <Text style={[Type.body, { color: c.text }]}>{result.visit.summary}</Text>
              {section(t("you.visitFound"), result.visit.found)}
              {section(
                t("you.visitMeds"),
                result.visit.medChanges.map((m) => `${m.name}: ${changeWord(m.change)}${m.how ? ` (${m.how})` : ""}`),
              )}
              {section(t("you.visitTests"), result.visit.tests)}
              <View style={{ gap: 6 }}>
                <Text accessibilityRole="header" style={[Type.subheadline, { color: c.textSecondary, fontWeight: "700" }]}>
                  {t("you.visitFollow")}
                </Text>
                {result.visit.followUp?.what ? <Text style={[Type.body, { color: c.text }]}>{result.visit.followUp.what}</Text> : null}
                <TextInput
                  testID="visit-follow-date"
                  accessibilityLabel={t("you.visitFollowDate")}
                  placeholder={t("you.visitFollowDate")}
                  placeholderTextColor={c.textSecondary}
                  value={followDate}
                  onChangeText={setFollowDate}
                  style={inputStyle}
                />
                {supported && DATE_RE.test(followDate.trim()) ? (
                  <View
                    accessible
                    accessibilityRole="switch"
                    accessibilityLabel={t("you.visitRemind")}
                    accessibilityState={{ checked: remind }}
                    onAccessibilityTap={() => setRemind((x) => !x)}
                    style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 }}
                  >
                    <Text style={[Type.body, { color: c.text, flex: 1 }]}>{t("you.visitRemind")}</Text>
                    <Switch value={remind} onValueChange={setRemind} />
                  </View>
                ) : null}
              </View>
            </GlassCard>

            {stops.length ? (
              <GlassCard key="stops" gap={8} testID="visit-stops">
                <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                  {t("you.visitStopTitle")}
                </Text>
                {stops.map((s, i) => (
                  <View
                    key={s.name}
                    accessible
                    accessibilityRole="switch"
                    accessibilityLabel={t("you.visitStop", { name: s.name })}
                    accessibilityState={{ checked: s.on }}
                    onAccessibilityTap={() => setStops((all) => all.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))}
                    style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 }}
                  >
                    <Text style={[Type.body, { color: c.text, flex: 1 }]}>{t("you.visitStop", { name: s.name })}</Text>
                    <Switch value={s.on} onValueChange={(on) => setStops((all) => all.map((x, j) => (j === i ? { ...x, on } : x)))} />
                  </View>
                ))}
              </GlassCard>
            ) : null}

            {items.length ? (
              <GlassCard key="found" gap={8} testID="visit-found">
                <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                  {t("you.foundTitle")}
                </Text>
                <FoundList items={items} onChange={setItems} />
              </GlassCard>
            ) : null}

            <View key="actions" style={{ gap: 10 }}>
              <GlassButton testID="visit-save" title={t("you.visitSave")} onPress={save} loading={busy} disabled={busy} />
              <GlassButton title={t("you.visitEdit")} variant="glass" disabled={busy} onPress={() => setResult(null)} />
            </View>
          </>
        )}
      </View>
    </Screen>
  );
}
