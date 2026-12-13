import { useEffect, useState } from "react";
import { AccessibilityInfo, Text, TextInput, View } from "react-native";

import { GlassButton, GlassCard, PressableScale } from "@/components/glass";
import { Chip } from "@/components/ui";
import { Radius, Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { translateOr, useT } from "@/i18n";
import { useLang } from "@/lib/i18n";
import {
  addRow,
  confirmRow,
  CONTACT_KINDS,
  editRow,
  FIELDS,
  rejectRow,
  removeRow,
  restoreRow,
  type ContactKind,
  type YouKind,
  type YouRow,
} from "@/lib/you";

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
    const source = translateOr(`you.s_${r.source}`, lang, t("you.s_other"));
    const date = new Date(r.createdAt).toLocaleDateString(
      lang === "en" ? "en-US" : lang === "es" ? "es-US" : "fr-HT",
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
  onDone,
}: {
  kind: YouKind;
  personId: string;
  row?: YouRow;
  onDone: () => void;
}) {
  const c = useTheme();
  const t = useT();
  const fields = FIELDS[kind];
  const [vals, setVals] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, row?.values[f.key] ?? ""])),
  );
  const [ck, setCk] = useState<ContactKind>(row?.contactKind ?? "doctor");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const label = (k: string) => t(`you.f_${k}` as never);

  const save = async () => {
    const missing = fields.find((f) => f.required && !vals[f.key]?.trim());
    if (missing) {
      setErr(t("you.required", { field: label(missing.key) }));
      return;
    }
    setBusy(true);
    try {
      const extra = kind === "contacts" ? { kind: ck } : {};
      if (row) await editRow(kind, row.id, vals, extra);
      else await addRow(kind, personId, vals, extra);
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
            accessibilityLabel={label(f.key)}
            accessibilityLabelledBy={`lbl-${kind}-${f.key}`}
            value={vals[f.key]}
            onChangeText={(v) => setVals((x) => ({ ...x, [f.key]: v }))}
            multiline={f.multiline}
            keyboardType={f.numeric ? "decimal-pad" : "default"}
            placeholderTextColor={c.textSecondary}
            style={[
              inputStyle(c),
              f.multiline ? { minHeight: 80, textAlignVertical: "top" } : null,
            ]}
          />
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

/** One fact: its name, details, where it came from, and Edit / Delete (with Undo). */
export function FactRow({
  row,
  personId,
  first,
}: {
  row: YouRow;
  personId: string;
  first?: boolean;
}) {
  const c = useTheme();
  const t = useT();
  const title = useRowTitle()(row);
  const sourceLine = useSourceLine()(row);
  const [editing, setEditing] = useState(false);
  const canEdit = FIELDS[row.kind].length > 0;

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
    await removeRow(row.kind, row.id);
    AccessibilityInfo.announceForAccessibility(
      t("you.deleted", { name: title }),
    );
    lastDeleted.set({ kind: row.kind, id: row.id, title });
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
      <Text style={[Type.headline, { color: c.text }]}>{title}</Text>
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
      <Text style={[Type.footnote, { color: c.textSecondary }]}>
        {sourceLine}
      </Text>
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
          accessibilityLabel={t("you.deleteLabel", { name: title })}
          onPress={del}
          style={[
            Type.subheadline,
            { color: c.danger, fontWeight: "600", paddingVertical: 8 },
          ]}
        >
          {t("you.delete")}
        </Text>
      </View>
    </View>
  );
}

/* The last thing deleted, so the screen can offer Undo. */
type Deleted = { kind: YouKind; id: string; title: string };
const undoSubs = new Set<(d: Deleted | null) => void>();
const lastDeleted = {
  set(d: Deleted | null) {
    undoSubs.forEach((f) => f(d));
  },
};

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
            await restoreRow(d.kind, d.id);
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
  if (!rows.length) return null;
  return (
    <GlassCard tint="primary" gap={8} testID="you-learned">
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
        {t("you.learned")}
      </Text>
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>
        {t("you.learnedSub")}
      </Text>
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
          <Text
            accessibilityLabel={t("you.learnedA11y", {
              kind: t(`you.k_${r.kind}` as never),
              name: title(r),
              source: sourceLine(r),
            })}
            style={[Type.headline, { color: c.text }]}
          >
            {title(r)}
            <Text
              style={[
                Type.subheadline,
                { color: c.textSecondary, fontWeight: "400" },
              ]}
            >{`  ${t(`you.k_${r.kind}` as never)}`}</Text>
          </Text>
          {r.sub ? (
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>
              {r.sub}
            </Text>
          ) : null}
          <Text style={[Type.footnote, { color: c.textSecondary }]}>
            {sourceLine(r)}
          </Text>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <GlassButton
              testID={`you-confirm-${r.id}`}
              title={t("you.yesAdd")}
              onPress={() => confirmRow(r.kind, r.id)}
              style={{ flex: 1 }}
            />
            <GlassButton
              testID={`you-reject-${r.id}`}
              title={t("you.wrong")}
              variant="glass"
              onPress={() => rejectRow(r.kind, r.id)}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      ))}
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
