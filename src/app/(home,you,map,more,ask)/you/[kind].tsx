import { Redirect, router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Text, View } from "react-native";

import { DoseEditor } from "@/components/dose-times";
import { RecordsOrThings } from "@/components/graph-ui/records-or-things";
import { GlassButton, GlassCard } from "@/components/glass";
import { ShortageNote } from "@/components/rx-prices";
import { Screen } from "@/components/ui";
import { FactRow, RowForm, UndoBar } from "@/components/you-ui";
import { Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import { RANGES, type RangeKey } from "@/data/ranges";
import { labKeyOrSlug } from "@/lib/lab-name";
import { usePeople } from "@/lib/people";
import { guessTimes, saysAsNeeded, setDoseSchedule } from "@/lib/dose-times";
import type { NoneWhat } from "@/lib/extract";
import { subjectOf } from "@/lib/next-steps/links";
import { useRowLinks } from "@/lib/next-steps/use-row-links";
import { doseOf, FIELDS, isYouKind, refreshYou, setNone, useYou, type YouKind, type YouRow } from "@/lib/you";

/** Parts of the record where "none" is a real answer ("No known allergies"). */
const NONE_OF: Partial<Record<YouKind, NoneWhat>> = {
  meds: "meds",
  allergies: "allergies",
  conditions: "conditions",
};

/** The newest result of its test, outside the app's usual range for it. */
function labOff(r: YouRow, all: YouRow[]): boolean {
  const key = (x: YouRow) => (/[A-Z]/.test(x.values.test_key ?? "") ? labKeyOrSlug(x.values.test_key) : (x.values.test_key ?? ""));
  const day = (x: YouRow) => x.values.observed_on ?? "";
  const n = parseFloat(r.values.value_text ?? "");
  const usual = RANGES[key(r) as RangeKey];
  const unit = (r.values.unit ?? "").trim().toLowerCase();
  if (!usual || !Number.isFinite(n) || (unit && unit !== usual.unit.toLowerCase())) return false;
  return (n < usual.usual[0] || n > usual.usual[1]) && !all.some((o) => o !== r && key(o) === key(r) && day(o) > day(r));
}

/** One part of the record (medicines, allergies…): every fact with its source, Edit and Delete, and Add. */
export default function YouKindScreen() {
  const c = useTheme();
  const t = useT();
  const { kind } = useLocalSearchParams<{ kind: string }>();
  const { active } = usePeople();
  const { data } = useYou(active);
  const [adding, setAdding] = useState(false);
  // A medicine just added: ask when it's taken (nothing is assumed).
  const [askDose, setAskDose] = useState<{ id: string; name: string; guess: string[] } | null>(null);
  const subjects = useMemo(() => {
    const list = data && isYouKind(kind) ? data[kind] : [];
    const day = (r: (typeof list)[number]) => r.values.measured_on || new Date(r.createdAt).toISOString();
    return list.map((r) =>
      subjectOf(r, {
        dose: kind === "meds" && data ? doseOf(data, r) : undefined,
        off: kind === "labs" && labOff(r, list),
        newest: kind === "vitals" && !list.some((o) => o !== r && o.values.name === r.values.name && (day(o) > day(r) || (day(o) === day(r) && o.createdAt > r.createdAt))),
      }),
    );
  }, [data, kind]);
  const links = useRowLinks(subjects);
  if (!isYouKind(kind)) return <Redirect href={"/you" as never} />;
  const rows = data?.[kind] ?? [];
  const canAdd = FIELDS[kind].length > 0 && kind !== "visits";
  const noneWhat = NONE_OF[kind];
  const saidNone = !!noneWhat && !!data?.none.includes(noneWhat);

  return (
    <Screen noTopInset>
      <Stack.Screen
        key="opts"
        options={{ title: t(`you.k_${kind}` as never) }}
      />
      <Text key="why" style={[Type.body, { color: c.textSecondary }]}>
        {t(`you.why_${kind}` as never)}
      </Text>
      {/* One stable block, so adding or deleting doesn't reshuffle Screen's entrance animation. "Records | Things" on top. */}
      <RecordsOrThings key="body" kind={kind}>
      <View style={{ gap: 16 }}>
        <UndoBar key="undo" />
        {askDose ? (
          <DoseEditor
            key="dose-new"
            personId={active}
            medId={askDose.id}
            medName={askDose.name}
            initial={null}
            guess={askDose.guess}
            onDone={() => setAskDose(null)}
          />
        ) : null}
        {data && !rows.length && saidNone && noneWhat ? (
          <GlassCard key="said-none" gap={6} testID={`you-none-${kind}`}>
            <Text style={[Type.headline, { color: c.text }]}>
              {`✓ ${t(`you.none_${noneWhat}` as never)}`}
            </Text>
            <Text
              accessibilityRole="button"
              onPress={() => setNone(active, noneWhat, false)}
              style={[Type.subheadline, { color: c.link, fontWeight: "600", paddingVertical: 8 }]}
            >
              {t("you.noneUndo")}
            </Text>
          </GlassCard>
        ) : data && !rows.length ? (
          <Text key="none" style={[Type.body, { color: c.text }]}>
            {kind === "documents"
              ? `${t("you.documentsNote")} ${t("you.noPhotosYet")}`
              : kind === "visits"
                ? t("you.visitsNone")
                : t("you.none")}
          </Text>
        ) : null}
        {data && !rows.length && noneWhat && !saidNone ? (
          <GlassButton
            key="mark-none"
            testID={`you-mark-none-${kind}`}
            title={t(`you.none_${noneWhat}` as never)}
            variant="glass"
            icon="checkmark"
            onPress={() => setNone(active, noneWhat, true)}
          />
        ) : null}
        {rows.length ? (
          <GlassCard
            key="list"
            padding={14}
            gap={0}
            testID={`you-list-${kind}`}
          >
            {rows.map((r, i) => (
              <FactRow
                key={r.id}
                row={r}
                personId={active}
                first={i === 0}
                links={links}
                dose={kind === "meds" && data ? doseOf(data, r) : undefined}
              />
            ))}
          </GlassCard>
        ) : null}
        {/* FDA shortage warnings, matched on the phone from the bundled daily list (nothing is sent). */}
        {kind === "meds"
          ? rows.map((r) => (
              <ShortageNote key={`short-${r.id}`} name={r.values.raw_text || r.title} />
            ))
          : null}
        {canAdd ? (
          adding ? (
            <RowForm
              key="form"
              kind={kind}
              personId={active}
              onDone={() => setAdding(false)}
              onSaved={(id, vals) => {
                if (kind !== "meds" || !id) return;
                const raw = vals.raw_text?.trim() || "";
                const name = raw.charAt(0).toUpperCase() + raw.slice(1);
                // "As needed" said in the directions: no reminder, nothing to ask.
                if (saysAsNeeded(vals.dose_text))
                  setDoseSchedule(active, id, name, { mode: "as_needed", times: [] })
                    .then(refreshYou)
                    .catch(() => {});
                else setAskDose({ id, name, guess: guessTimes(vals.dose_text) });
              }}
            />
          ) : (
            <GlassButton
              key="add"
              testID="you-add"
              title={t(`you.a_${kind}` as never)}
              icon="plus"
              onPress={() => setAdding(true)}
            />
          )
        ) : null}
        {kind === "visits" ? (
          <GlassButton
            key="visit"
            testID="you-visit-add"
            title={t("you.visitBtn")}
            icon="stethoscope"
            onPress={() => router.push("/you/visit" as never)}
          />
        ) : null}
        {kind === "meds" ? (
          <GlassButton
            key="scan"
            title={t("you.scanMed")}
            variant="glass"
            icon="camera"
            onPress={() => router.push("/tools/pill-scan" as never)}
          />
        ) : null}
        {kind === "labs" ? (
          <GlassButton
            key="snap"
            title={t("you.snapLab")}
            variant="glass"
            icon="camera"
            onPress={() => router.push("/tools/lab-photo" as never)}
          />
        ) : null}
      </View>
      </RecordsOrThings>
    </Screen>
  );
}
