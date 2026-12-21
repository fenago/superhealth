import { Image } from "expo-image";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Pressable, Text, TextInput, View } from "react-native";

import { DoseEditor, useDoseText } from "@/components/dose-times";
import { TechniqueLink } from "@/components/technique-link";
import { CodeSuggest } from "@/components/lab-words-ui";
import { GlassButton, GlassCard, PressableScale } from "@/components/glass";
import { MedCheck, swapMed, useMedCheck } from "@/components/med-check";
import { useAgeSex } from "@/components/motion-check-ui";
import { numberInWords, rangeText } from "@/components/number-meaning";
import { QuietLinks } from "@/components/quiet-links";
import { Chip } from "@/components/ui";
import type { RowLinks } from "@/lib/next-steps/use-row-links";
import { meaningKey, normFor } from "@/lib/number-meaning";
import { Radius, Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { translateOr, useT } from "@/i18n";
import { guessTimes, type DoseSchedule } from "@/lib/dose-times";
import { useLang } from "@/lib/i18n";
import { deviceFromText } from "@/lib/technique";
import { docShape, openDocument } from "@/lib/open-document";
import {
  addRow,
  completeness,
  confirmRow,
  CONTACT_KINDS,
  editRow,
  FIELDS,
  rejectRow,
  removeRow,
  recentRows,
  restoreRow,
  setNone,
  type ContactKind,
  type YouData,
  type YouKind,
  type YouRow,
} from "@/lib/you";
import { localeOf } from "@/lib/format";
import { editText, readStart, showPartial } from "@/lib/med-start-input";
import { labKeyOrSlug, matchLabName } from "@/lib/lab-name";
import { partialDate } from "@/lib/partial-date";
import { CopyTap } from "@/components/copy-tap";
import type { Suggestion, SuggestKind } from "@/lib/lab-words-core";

/** Days typed by hand ("March 2025"): saved so charts and the health map can read them. A medicine's start has its own rules. */
const DATE_FIELDS = new Set(["observed_on", "visited_on", "done_on", "given_on", "measured_on", "happened_on"]);

/** A fact's display name: document kinds and contact types are translated, everything else is the person's own words. */
export function useRowTitle() {
  const { lang } = useLang();
  return (r: YouRow) =>
    r.kind === "documents"
      ? translateOr(`you.d_${r.title}`, lang, r.title)
      : r.title || "—";
}

/** "You typed it, Dec 3": where a fact came from, shown under every fact (B-043, team brief "show the source"). */
export function useSourceLine() {
  const t = useT();
  const { lang } = useLang();
  return (r: YouRow) => {
    // Every place it came from, once: "You typed it · From a photo, Dec 3".
    const source = (r.sources?.length ? r.sources : [r.source])
      // A tapped choice says "You chose it", not "You typed it".
      .map((s) => (r.chosen && s === "typed" ? "chose" : s))
      .map((s) => translateOr(`you.s_${s}`, lang, t("you.s_other")))
      .filter((x, i, a) => a.indexOf(x) === i)
      .join(" · ");
    const date = new Date(r.createdAt).toLocaleDateString(
      localeOf(lang),
      { month: "short", day: "numeric", year: "numeric" },
    );
    return t("you.sourceOn", { source, date });
  };
}

const inputStyle = (c: ReturnType<typeof useTheme>) => ({
  borderWidth: 0.5,
  borderColor: c.glassStroke,
  backgroundColor: c.glassFill,
  borderRadius: Radius.control,
  paddingHorizontal: 14,
  paddingVertical: 12,
  fontSize: 16,
  color: c.text,
});

/** Add or edit one fact. Saves only this row (never the whole list), so nothing else can be lost. */
export function RowForm({
  kind,
  personId,
  row,
  only,
  onDone,
  onSaved,
}: {
  kind: YouKind;
  personId: string;
  row?: YouRow;
  /** Ask just this one field ("Add the date you started"), ready to type. */
  only?: string;
  onDone: () => void;
  /** After a new row is added: its id and the values typed (medicines then ask when they're taken). */
  onSaved?: (id: string | null, vals: Record<string, string>) => void;
}) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const fields = only ? FIELDS[kind].filter((f) => f.key === only) : FIELDS[kind];
  /** What the box starts with: a lab result shows its name ("LDL Cholesterol"), not the key it is filed under. */
  const was = (k: string) => (kind === "labs" && k === "test_key" && row ? row.title : (row?.values[k] ?? ""));
  const [vals, setVals] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, f.key === "started_on" && row?.values[f.key] ? editText(row.values[f.key], localeOf(lang)) : was(f.key)])),
  );
  const [startWas] = useState(vals.started_on);
  const [ck, setCk] = useState<ContactKind>(row?.contactKind ?? "doctor");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // Autocomplete (NLM Clinical Tables) on the name field of a condition, medicine or lab test:
  // a picked suggestion saves its standard code (ICD-10, RxNorm, LOINC) so the app and the AI match it.
  const suggestKind = SUGGEST[kind];
  const nameKey = fields[0]?.key ?? "";
  const [picked, setPicked] = useState<Suggestion | null>(null);
  const label = (k: string) => t(`you.f_${k}` as never);
  const medCheck = useMedCheck();
  const medTitle = row?.title ?? "";
  const startRead = kind === "meds" ? readStart(vals.started_on ?? "", new Date(), row?.stoppedOn).date : null;

  /** The code columns to save: the picked suggestion's code, or none when the name changed by hand. */
  const codeColumns = (): Record<string, unknown> => {
    if (!suggestKind) return {};
    const name = (vals[nameKey] ?? "").trim();
    const isPicked = !!picked && picked.label.toLowerCase() === name.toLowerCase();
    const changed = name !== was(nameKey).trim();
    if (kind === "conditions") {
      if (isPicked && picked!.icd10) return { code: picked!.icd10 };
      // A ticked health-form box keeps its own code.
      return changed && row && !row.chosen ? { code: null } : {};
    }
    if (kind === "meds") return isPicked && picked!.rxcui ? { rxcui: picked!.rxcui, display: picked!.label } : {};
    if (kind === "labs") return isPicked && picked!.loinc ? { loinc: picked!.loinc } : changed && row ? { loinc: null } : {};
    return {};
  };

  const save = async () => {
    const missing = fields.find((f) => f.required && !vals[f.key]?.trim());
    if (missing) {
      setErr(t("you.required", { field: label(missing.key) }));
      return;
    }
    let out = vals;
    if (kind === "meds" && row && vals.started_on === startWas) out = { ...vals, started_on: row.values.started_on ?? "" };
    else if (kind === "meds") {
      const start = readStart(vals.started_on ?? "", new Date(), row?.stoppedOn);
      if (start.problem) {
        setErr(t(`you.start_${start.problem}` as never));
        return;
      }
      out = { ...vals, started_on: start.date ?? "" };
    }
    for (const f of fields) {
      const typed = (vals[f.key] ?? "").trim();
      if (!DATE_FIELDS.has(f.key) || !typed || typed === (row?.values[f.key] ?? "").trim()) continue;
      const day = partialDate(typed);
      if (!day) {
        setErr(t("rowlink.dateUnread"));
        return;
      }
      out = { ...out, [f.key]: day };
    }
    const lab = kind === "labs" ? (vals.test_key ?? "").trim() : "";
    const renamed = !!lab && lab !== was("test_key").trim();
    // Filed under the test it is ("LDL" → ldl), so a typed result joins the same test from a report.
    if (kind === "labs" && "test_key" in out) out = { ...out, test_key: renamed ? labKeyOrSlug(lab) : (row?.values.test_key ?? "") };
    // A new or changed name we don't know: ask before it is saved.
    if (kind === "meds" && (!row || vals.raw_text !== was("raw_text")) && !picked && medCheck.check([(vals.raw_text ?? "").trim()])) return;
    setBusy(true);
    try {
      const extra = kind === "contacts" ? { kind: ck } : { ...codeColumns(), ...(renamed ? { name: lab } : {}) };
      // Only what changed is saved: editing a date must not clear the medicine's drug code.
      if (row) await editRow(kind, row.id, Object.fromEntries(Object.entries(out).filter(([k, v]) => v.trim() !== (row.values[k] ?? "").trim())), extra);
      else {
        const id = await addRow(kind, personId, out, extra);
        onSaved?.(id, out);
      }
      onDone();
    } catch (e) {
      console.warn("save row", e);
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassCard gap={10} testID={`you-form-${kind}`}>
      {fields.map((f) => (
        <View key={f.key} style={{ gap: 4 }}>
          <Text
            nativeID={`lbl-${kind}-${f.key}`}
            style={[
              Type.subheadline,
              { color: c.textSecondary, fontWeight: "600" },
            ]}
          >
            {label(f.key)}
          </Text>
          <TextInput
            testID={`you-field-${f.key}`}
            accessibilityLabel={only === "started_on" && row ? t("you.startAskLabel", { name: medTitle }) : label(f.key)}
            autoFocus={!!only}
            // iOS turned "Losartan" into "Lisa Ryan": names, doses and dates are kept as typed.
            autoCorrect={!!f.multiline}
            spellCheck={!!f.multiline}
            returnKeyType={only ? "done" : undefined}
            onSubmitEditing={only ? save : undefined}
            accessibilityLabelledBy={`lbl-${kind}-${f.key}`}
            value={vals[f.key]}
            onChangeText={(v) => {
              if (f.key === "raw_text") medCheck.clear();
              setVals((x) => ({ ...x, [f.key]: v }));
            }}
            multiline={f.multiline}
            keyboardType={f.numeric ? "decimal-pad" : "default"}
            placeholder={f.key === "started_on" ? t("you.startPlaceholder") : DATE_FIELDS.has(f.key) ? t("rowlink.datePlaceholder") : f.key === "dose_text" ? t("rowlink.dosePlaceholder") : undefined}
            placeholderTextColor={c.textSecondary}
            style={[
              inputStyle(c),
              f.multiline ? { minHeight: 80, textAlignVertical: "top" } : null,
            ]}
          />
          {f.key === "started_on" ? (
            <Text
              testID="you-start-note"
              accessibilityLiveRegion="polite"
              style={[Type.footnote, { color: c.textSecondary }]}
            >
              {startRead ? t("you.startRead", { date: showPartial(startRead, localeOf(lang)) }) : t("you.startHint")}
            </Text>
          ) : null}
          {suggestKind && f.key === nameKey && (!row || vals[f.key] !== was(f.key)) && !(kind === "labs" && matchLabName(vals[f.key] ?? "")) ? (
            <CodeSuggest
              kind={suggestKind}
              text={vals[f.key] ?? ""}
              picked={picked?.label ?? null}
              onPick={(s) => {
                setPicked(s);
                setVals((x) => ({ ...x, [f.key]: s.label }));
              }}
            />
          ) : null}
          {kind === "meds" && f.key === "raw_text" ? <MedCheck check={medCheck} onPick={(typed, name) => setVals((x) => ({ ...x, raw_text: swapMed(x.raw_text ?? "", typed, name) }))} /> : null}
        </View>
      ))}
      {kind === "contacts" ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {CONTACT_KINDS.map((k) => (
            <Chip
              key={k}
              label={t(`you.ck_${k}` as never)}
              selected={ck === k}
              onPress={() => setCk(k)}
            />
          ))}
        </View>
      ) : null}
      {err ? (
        <Text
          accessibilityRole="alert"
          style={[Type.subheadline, { color: c.danger }]}
        >
          {err}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <GlassButton
          testID="you-save"
          title={t("you.save")}
          onPress={save}
          loading={busy}
          style={{ flex: 1 }}
        />
        <GlassButton
          testID="you-cancel"
          title={t("you.cancel")}
          variant="glass"
          onPress={onDone}
          style={{ flex: 1 }}
        />
      </View>
    </GlassCard>
  );
}

/** Which profile parts get NLM autocomplete on their name field. */
const SUGGEST: Partial<Record<YouKind, SuggestKind>> = { conditions: "condition", meds: "medicine", labs: "lab" };

/** A small rounded photo (pill bottle, scanned page). Decorative unless `label` is given. */
export function Thumb({
  uri,
  size = 56,
  label,
}: {
  uri: string;
  size?: number;
  label?: string;
}) {
  const c = useTheme();
  return (
    <Image
      source={{ uri }}
      accessible={!!label}
      accessibilityLabel={label}
      accessibilityRole={label ? "image" : undefined}
      contentFit="cover"
      transition={150}
      style={{
        width: size,
        height: size,
        borderRadius: Radius.sm,
        borderWidth: 0.5,
        borderColor: c.glassStroke,
        backgroundColor: c.glassFill,
      }}
    />
  );
}

/** One fact: its name, details, where it came from, and Edit / Delete (with Undo). */
/** A reading's number with its unit in words and the usual adult range, so it's never a bare "94 bpm". */
function ReadingWords({ values }: { values: YouRow["values"] }) {
  const c = useTheme();
  const t = useT();
  const who = useAgeSex();
  const name = String(values.name ?? "");
  const key = meaningKey(name);
  if (!key) return null;
  // Sugar's range depends on eating, which this row doesn't carry.
  const norm = key === "sugar" ? null : normFor(key, who);
  return (
    <Text style={[Type.subheadline, { color: c.text }]}>
      {numberInWords({ name, value_text: String(values.value_text ?? ""), unit: String(values.unit ?? "") }, t)}
      {norm ? ` (${t("numbers.short", { range: rangeText(norm, t) })})` : ""}
    </Text>
  );
}

export function FactRow({
  row,
  personId,
  first,
  dose,
  links,
}: {
  row: YouRow;
  personId: string;
  first?: boolean;
  /** The page's quiet links (one per row). */
  links: RowLinks;
  /** Medicines: when it's taken (null = not asked yet). */
  dose?: (DoseSchedule & { medId?: string }) | null;
}) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const title = useRowTitle()(row);
  const sourceLine = useSourceLine()(row);
  const doseText = useDoseText();
  const [editing, setEditing] = useState(false);
  // The one missing thing being filled in right on the row ("Add when it started").
  const [askField, setAskField] = useState<string | null>(null);
  const [doseOpen, setDoseOpen] = useState(false);
  const [big, setBig] = useState(false);
  const canEdit = FIELDS[row.kind].length > 0;
  const isMed = row.kind === "meds" && !row.stoppedOn;
  // Inhalers, insulin, eye drops, nasal sprays, auto-injectors: link the how-to coach.
  const device = isMed ? deviceFromText(`${row.title} ${row.values.raw_text ?? ""}`, `${row.values.form ?? ""} ${row.values.dose_text ?? ""}`) : null;

  if (editing)
    return (
      <RowForm
        kind={row.kind}
        personId={personId}
        row={row}
        onDone={() => setEditing(false)}
      />
    );

  const del = async () => {
    await removeRow(row.kind, row.ids);
    AccessibilityInfo.announceForAccessibility(
      t("you.deleted", { name: title }),
    );
    lastDeleted.set({ kind: row.kind, ids: row.ids, title });
  };

  return (
    <View
      testID={`you-row-${row.id}`}
      style={{
        paddingVertical: 10,
        gap: 4,
        borderTopWidth: first ? 0 : 0.5,
        borderTopColor: c.line,
      }}
    >
      <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
        {row.thumb ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              big ? t("you.photoHide") : t("you.photoShow", { name: title })
            }
            onPress={() => setBig((x) => !x)}
            hitSlop={6}
          >
            <Thumb uri={row.thumb} />
          </Pressable>
        ) : null}
        <CopyTap text={title} style={{ flex: 1 }}>
          <Text style={[Type.headline, { color: c.text }]}>{title}</Text>
        </CopyTap>
      </View>
      {big && row.thumb ? (
        <Image
          source={{ uri: row.thumb }}
          accessibilityLabel={t("you.photoOf", { name: title })}
          accessibilityRole="image"
          accessible
          contentFit="contain"
          style={{
            width: "100%",
            aspectRatio: 3 / 4,
            borderRadius: Radius.md,
            backgroundColor: c.glassFill,
            marginVertical: 6,
          }}
        />
      ) : null}
      {row.kind === "documents" && docShape(row.values.mime, null) ? (
        <Pressable
          testID={`you-doc-open-${row.id}`}
          accessibilityRole="button"
          accessibilityLabel={`${t("share.docOpen")}: ${title}`}
          accessibilityHint={t("share.docOpenHint")}
          hitSlop={8}
          onPress={() => openDocument(row.id)}
          style={{ minHeight: 44, justifyContent: "center", alignSelf: "flex-start" }}
        >
          <Text style={[Type.subheadline, { color: c.link, fontWeight: "700" }]}>{t("share.docOpen")} ›</Text>
        </Pressable>
      ) : null}
      {row.contactKind ? (
        <Text style={[Type.subheadline, { color: c.textSecondary }]}>
          {t(`you.ck_${row.contactKind}` as never)}
        </Text>
      ) : null}
      {row.sub ? (
        <Text style={[Type.subheadline, { color: c.textSecondary }]}>
          {row.sub}
        </Text>
      ) : null}
      {row.kind === "vitals" ? <ReadingWords values={row.values} /> : null}
      {row.followUp ? (
        <Text style={[Type.subheadline, { color: c.text }]}>
          {t("you.visitFollowLine", { what: row.followUp })}
        </Text>
      ) : null}
      {row.kind === "meds" && row.values.started_on ? (
        <Text testID={`med-start-${row.id}`} style={[Type.subheadline, { color: c.textSecondary }]}>
          {t("you.startedOn", { date: showPartial(row.values.started_on, localeOf(lang)) })}
        </Text>
      ) : null}
      {row.stoppedOn ? (
        <Text style={[Type.subheadline, { color: c.textSecondary }]}>
          {t("you.stoppedOn", { date: row.stoppedOn })}
        </Text>
      ) : null}
      {row.unconfirmed ? (
        <Text style={[Type.subheadline, { color: c.textSecondary, fontWeight: "600" }]}>
          {t("you.notConfirmed")}
        </Text>
      ) : null}
      {isMed && !doseOpen ? (
        dose ? (
          <Text
            accessibilityRole="button"
            accessibilityLabel={t("you.doseChangeLabel", { name: title, when: doseText(dose) })}
            onPress={() => setDoseOpen(true)}
            style={[Type.subheadline, { color: c.text, paddingVertical: 6 }]}
          >
            {`⏰ ${doseText(dose)}  `}
            <Text style={{ color: c.link, fontWeight: "600" }}>{t("you.doseChange")}</Text>
          </Text>
        ) : null
      ) : null}
      {isMed && doseOpen ? (
        <DoseEditor
          personId={personId}
          medId={dose?.medId ?? row.ids[0]}
          medName={title}
          initial={dose ?? null}
          guess={guessTimes(row.values.dose_text)}
          onDone={() => setDoseOpen(false)}
        />
      ) : null}
      {device ? <TechniqueLink device={device} compact /> : null}
      {askField ? (
        <RowForm kind={row.kind} personId={personId} row={row} only={askField} onDone={() => setAskField(null)} />
      ) : doseOpen ? null : (
        <QuietLinks id={row.id} about={title} use={links} onAsk={(go) => ("times" in go ? setDoseOpen(true) : setAskField(go.ask))} />
      )}
      <Text style={[Type.footnote, { color: c.textSecondary }]}>
        {sourceLine}
      </Text>
      <FromSource sourceRef={row.sourceRef} />
      <View style={{ flexDirection: "row", gap: 18 }}>
        {canEdit ? (
          <Text
            accessibilityRole="button"
            accessibilityLabel={t("you.editLabel", { name: title })}
            onPress={() => setEditing(true)}
            style={[
              Type.subheadline,
              { color: c.link, fontWeight: "600", paddingVertical: 8 },
            ]}
          >
            {t("you.edit")}
          </Text>
        ) : null}
        <Text
          accessibilityRole="button"
          accessibilityLabel={row.kind === "meds" ? t("you.removeMedLabel", { name: title }) : t("you.deleteLabel", { name: title })}
          onPress={del}
          style={[
            Type.subheadline,
            { color: c.danger, fontWeight: "600", paddingVertical: 8 },
          ]}
        >
          {row.kind === "meds" ? t("you.removeMed") : t("you.delete")}
        </Text>
      </View>
    </View>
  );
}

/* The last thing deleted, so the screen can offer Undo. */
type Deleted = { kind: YouKind; ids: string[]; title: string };
const undoSubs = new Set<(d: Deleted | null) => void>();
const lastDeleted = {
  set(d: Deleted | null) {
    undoSubs.forEach((f) => f(d));
  },
};

/** Other screens (care team, a doctor's page) report a delete so the Undo bar can offer it back. */
export const noteDeleted = (d: Deleted) => lastDeleted.set(d);

/** "“Metformin” deleted. Undo" bar, shown after a delete until the next one or a tap. */
export function UndoBar() {
  const c = useTheme();
  const t = useT();
  const [d, setD] = useState<Deleted | null>(null);
  useEffect(() => {
    undoSubs.add(setD);
    return () => {
      undoSubs.delete(setD);
    };
  }, []);
  if (!d) return null;
  return (
    <GlassCard padding={12} testID="you-undo">
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Text
          accessibilityLiveRegion="polite"
          style={[Type.subheadline, { color: c.text, flex: 1 }]}
        >
          {t("you.deleted", { name: d.title })}
        </Text>
        <Text
          accessibilityRole="button"
          onPress={async () => {
            await restoreRow(d.kind, d.ids);
            setD(null);
          }}
          style={[
            Type.headline,
            { color: c.link, paddingVertical: 8, paddingHorizontal: 4 },
          ]}
        >
          {t("you.undo")}
        </Text>
      </View>
    </GlassCard>
  );
}

/** "Things I learned": suggestions from photos, chat and the AI, waiting for a yes or no. */
export function LearnedCard({ rows }: { rows: YouRow[] }) {
  const c = useTheme();
  const t = useT();
  const title = useRowTitle();
  const sourceLine = useSourceLine();
  const [busyAll, setBusyAll] = useState(false);
  // "Yes, add all": at the top, and again at the bottom of a long list.
  const addAll = (id: string) =>
    rows.length > 1 ? (
        <GlassButton
          testID={id}
          title={busyAll ? t("you.addingAll") : t("you.addAll", { n: String(rows.length) })}
          loading={busyAll}
          disabled={busyAll}
          onPress={async () => {
            setBusyAll(true);
            try {
              // One at a time: each yes also clears its own duplicates.
              for (const r of rows) await confirmRow(r.kind, r.ids);
            } finally {
              setBusyAll(false);
            }
          }}
        />
    ) : null;
  if (!rows.length) return null;
  return (
    <GlassCard tint="primary" gap={8} testID="you-learned">
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
        {t("you.learned")}
      </Text>
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>
        {t("you.learnedSub")}
      </Text>
      {addAll("you-confirm-all")}
      {rows.map((r, i) => (
        <View
          key={r.id}
          style={{
            gap: 6,
            paddingTop: 10,
            borderTopWidth: i ? 0.5 : 0,
            borderTopColor: c.line,
          }}
        >
          <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
          {r.thumb ? <Thumb uri={r.thumb} size={44} /> : null}
          <Text
            accessibilityLabel={t("you.learnedA11y", {
              kind: t(`you.k_${r.kind}` as never),
              name: title(r),
              source: sourceLine(r),
            })}
            style={[Type.headline, { color: c.text, flex: 1 }]}
          >
            {title(r)}
            <Text
              style={[
                Type.subheadline,
                { color: c.textSecondary, fontWeight: "400" },
              ]}
            >{`  ${t(`you.k_${r.kind}` as never)}`}</Text>
          </Text>
          </View>
          {r.sub ? (
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>
              {r.sub}
            </Text>
          ) : null}
          <Text style={[Type.footnote, { color: c.textSecondary }]}>
            {sourceLine(r)}
          </Text>
          <FromSource sourceRef={r.sourceRef} />
          <View style={{ flexDirection: "row", gap: 10 }}>
            <GlassButton
              testID={`you-confirm-${r.id}`}
              title={t("you.yesAdd")}
              onPress={() => confirmRow(r.kind, r.ids)}
              style={{ flex: 1 }}
            />
            <GlassButton
              testID={`you-reject-${r.id}`}
              title={t("you.wrong")}
              variant="glass"
              onPress={() => rejectRow(r.kind, r.ids)}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      ))}
      {rows.length > 3 ? addAll("you-confirm-all-bottom") : null}
    </GlassCard>
  );
}

/** A tappable row with a chevron, used for the record sections and links on You. */
export function LinkRow({
  title,
  sub,
  onPress,
  testID,
  first,
  badge,
}: {
  title: string;
  sub?: string;
  onPress: () => void;
  testID?: string;
  first?: boolean;
  badge?: number;
}) {
  const c = useTheme();
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[title, badge ? String(badge) : "", sub]
        .filter(Boolean)
        .join(", ")}
      haptic="selection"
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: 12,
        minHeight: 56,
        borderTopWidth: first ? 0 : 0.5,
        borderTopColor: c.line,
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[Type.headline, { color: c.text }]}>
          {title}
          {badge ? (
            <Text
              style={{ color: c.textSecondary, fontWeight: "400" }}
            >{`  ${badge}`}</Text>
          ) : null}
        </Text>
        {sub ? (
          <Text style={[Type.subheadline, { color: c.textSecondary }]}>
            {sub}
          </Text>
        ) : null}
      </View>
      <Text accessible={false} style={{ color: c.textSecondary, fontSize: 22 }}>
        ›
      </Text>
    </PressableScale>
  );
}

/**
 * Top of You: how much of the basics the app knows (a bar, not a grade), the count of each part
 * with a tap to open it, what's still missing, and the newest things added, with their photos.
 */
export function YouHeader({ data, personId }: { data: YouData; personId?: string }) {
  const c = useTheme();
  const t = useT();
  const rowTitle = useRowTitle();
  const { score, missing } = completeness(data);
  const pct = Math.round(score * 100);
  const parts = (["meds", "conditions", "allergies", "documents"] as const).map(
    (k) => ({ k, n: data[k].length }),
  );
  const counts = parts
    .map((p) => `${t(`you.k_${p.k}` as never)} ${p.n}`)
    .join(", ");
  const recent = recentRows(data, 3);
  return (
    <GlassCard gap={10} testID="you-header">
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={t("you.headA11y", { pct, counts })}
        accessibilityValue={{ min: 0, max: 100, now: pct }}
        style={{ gap: 8 }}
      >
        <Text style={[Type.headline, { color: c.text }]}>
          {t("you.headTitle", { pct })}
        </Text>
        <View
          style={{
            height: 6,
            borderRadius: 3,
            backgroundColor: c.backgroundElement,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              width: `${pct}%`,
              height: "100%",
              backgroundColor: c.primary,
            }}
          />
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {parts.map((p) => (
          <Chip
            key={p.k}
            label={`${t(`you.k_${p.k}` as never)}  ${p.n}`}
            onPress={() => router.push(`/you/${p.k}` as never)}
          />
        ))}
      </View>
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>
        {missing.length
          ? t("you.headMissing", {
              list: missing.map((m) => t(`you.b_${m}` as never)).join(", "),
            })
          : t("you.headDone")}
      </Text>
      {personId && missing.includes("allergies") ? (
        <View style={{ flexDirection: "row" }}>
          <Chip
            label={t("you.none_allergies")}
            onPress={() => setNone(personId, "allergies", true)}
          />
        </View>
      ) : null}
      {recent.length ? (
        <View style={{ gap: 8, paddingTop: 4 }}>
          <Text
            accessibilityRole="header"
            style={[
              Type.subheadline,
              { color: c.textSecondary, fontWeight: "600" },
            ]}
          >
            {t("you.recent")}
          </Text>
          {recent.map((r) => (
            <PressableScale
              key={`${r.kind}-${r.id}`}
              accessibilityRole="button"
              accessibilityLabel={`${rowTitle(r)}, ${t(`you.k_${r.kind}` as never)}`}
              haptic="selection"
              onPress={() => router.push(`/you/${r.kind}` as never)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                minHeight: 44,
              }}
            >
              {r.thumb ? <Thumb uri={r.thumb} size={40} /> : null}
              <View style={{ flex: 1 }}>
                <Text
                  numberOfLines={1}
                  style={[Type.subheadline, { color: c.text, fontWeight: "600" }]}
                >
                  {rowTitle(r)}
                </Text>
                <Text style={[Type.footnote, { color: c.textSecondary }]}>
                  {t(`you.k_${r.kind}` as never)}
                </Text>
              </View>
            </PressableScale>
          ))}
        </View>
      ) : null}
    </GlassCard>
  );
}

/** The document id in a source_ref like "doc:abc" or "said|doc:abc", or null. */
export const docIdOf = (ref: string | null | undefined) => /(?:^|\|)doc:([A-Za-z0-9_-]+)/.exec(ref ?? "")?.[1] ?? null;

/** "From this message ›": opens the original pasted email or text a fact was taken from. */
export function FromSource({ sourceRef }: { sourceRef: string | null | undefined }) {
  const c = useTheme();
  const t = useT();
  const id = docIdOf(sourceRef);
  if (!id) return null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("care.fromThis")}
      hitSlop={8}
      onPress={() => router.push(`/you/source/${id}` as never)}
      style={{ minHeight: 32, justifyContent: "center", alignSelf: "flex-start" }}
    >
      <Text style={[Type.footnote, { color: c.link, fontWeight: "700" }]}>{t("care.fromThis")} ›</Text>
    </Pressable>
  );
}
