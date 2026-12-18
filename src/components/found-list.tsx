import { useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";

import { FactEditor } from "@/components/fact-editor";
import { Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import { FOUND_ORDER, VISIT_NAME, type Found, type FoundType } from "@/lib/extract";
import { foundKind, foundQuote, foundToValue, valueToFound } from "@/lib/fact-edit";
import { tick } from "@/lib/haptics";

/** The words for one found item: the main line and a smaller detail line. */
export function useFoundText() {
  const t = useT();
  return (f: Found): { main: string; sub: string } => {
    const join = (...x: (string | undefined)[]) => x.filter(Boolean).join(" · ");
    switch (f.type) {
      case "none":
        return { main: t(`you.none_${f.none ?? "allergies"}` as never), sub: "" };
      case "medication":
        return { main: join(f.name, f.detail), sub: join(f.status === "stopped" ? t("you.foundStopped") : undefined, f.how, f.date) };
      case "allergy":
        return { main: f.name, sub: f.detail ?? "" };
      case "vital":
        return { main: `${f.name}: ${[f.value, f.detail].filter(Boolean).join(" ")}`, sub: f.date ?? "" };
      case "family":
        return { main: f.name, sub: f.relation ?? "" };
      case "provider":
        return { main: f.name, sub: join(f.detail, f.phone) };
      case "lab":
        return {
          main: `${f.name}: ${[f.value, f.detail, f.flag].filter(Boolean).join(" ")}`,
          sub: join(f.date, f.range ? t("you.foundRange", { range: f.range }) : undefined),
        };
      case "contact":
        return { main: join(f.name, f.org), sub: join(f.detail, f.phone && (f.ext ? `${f.phone} ext. ${f.ext}` : f.phone), f.email) };
      case "visit":
        return { main: join(f.date, f.detail), sub: f.name === VISIT_NAME ? "" : f.name };
      case "appointment":
        return { main: join(f.date, f.name), sub: join(f.detail, f.at, f.phone) };
      case "order":
        return { main: f.name, sub: join(f.state && f.state !== "open" ? f.state : undefined, f.due ? `${f.due}` : undefined, f.by) };
      case "bill":
        return { main: join(f.name, f.money?.owe != null ? `$${(f.money.owe / 100).toFixed(2)}` : undefined), sub: join(f.date, f.due) };
      default:
        return { main: f.name, sub: f.date ?? "" };
    }
  };
}

/**
 * "I found these. Save?": every item the AI (or the simple rules) found, grouped by kind, each with
 * a switch. Everything starts on; the person turns off what's wrong. The words open the fact editor
 * (a medicine's dose, a lab result's test and value…) to fix what was found before saving; the
 * switch keeps or drops it. VoiceOver reads "Medicines: Rosuvastatin 10 mg, on" on the switch and
 * "Edit" on the words.
 */
export function FoundList({
  items,
  onChange,
}: {
  items: Found[];
  onChange: (next: Found[]) => void;
}) {
  const c = useTheme();
  const t = useT();
  const text = useFoundText();
  const groups = FOUND_ORDER.map((type) => ({
    type,
    rows: items.filter((x) => x.type === type),
  })).filter((g) => g.rows.length);
  const flip = (key: string, on?: boolean) => {
    tick();
    onChange(
      items.map((x) => (x.key === key ? { ...x, on: on ?? !x.on } : x)),
    );
  };
  const allOn = items.every((x) => x.on);
  const [editing, setEditing] = useState<Found | null>(null);
  const editKind = editing ? foundKind(editing) : null;

  return (
    <View style={{ gap: 14 }} testID="found-list">
      <Text
        accessibilityRole="button"
        onPress={() => onChange(items.map((x) => ({ ...x, on: !allOn })))}
        style={[
          Type.subheadline,
          { color: c.link, fontWeight: "600", alignSelf: "flex-end", paddingVertical: 6 },
        ]}
      >
        {allOn ? t("you.foundNone") : t("you.foundAll")}
      </Text>
      {groups.map((g) => (
        <View key={g.type} style={{ gap: 2 }}>
          <Text
            accessibilityRole="header"
            style={[Type.subheadline, { color: c.textSecondary, fontWeight: "700" }]}
          >
            {t(`you.ft_${g.type as FoundType}` as never)}
          </Text>
          {g.rows.map((f) => {
            const w = text(f);
            const note = f.check ? t("you.foundCheck", { value: f.check }) : f.check === "" ? t("you.foundNotSeen") : f.suggested && (f.type === "lab" || f.type === "vital") ? t("you.foundSuggested") : "";
            const label = `${t(`you.ft_${f.type}` as never)}: ${w.main}${w.sub ? `, ${w.sub}` : ""}${note ? `. ${note}` : ""}`;
            return (
              <View
                key={f.key}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  minHeight: 52,
                  paddingVertical: 8,
                  borderTopWidth: 0.5,
                  borderTopColor: c.line,
                }}
              >
                <Pressable
                  testID={`found-edit-${f.key}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${label}. ${foundKind(f) ? t("learn.edit") : ""}`}
                  accessibilityHint={foundKind(f) ? t("learn.editHint") : undefined}
                  onPress={() => (foundKind(f) ? setEditing(f) : flip(f.key))}
                  style={({ pressed }) => ({ flex: 1, gap: 2, minHeight: 44, justifyContent: "center", opacity: pressed ? 0.6 : 1 })}
                >
                  <Text
                    style={[
                      Type.body,
                      { color: f.on ? c.text : c.textSecondary, fontWeight: "600" },
                    ]}
                  >
                    {w.main}
                  </Text>
                  {w.sub ? (
                    <Text style={[Type.footnote, { color: c.textSecondary }]}>
                      {w.sub}
                    </Text>
                  ) : null}
                  {/* The second reader (reader/*.ts): a value read two ways, or found only by the AI. */}
                  {note ? <Text style={[Type.footnote, { color: c.modest, fontWeight: "700" }]}>{note}</Text> : null}
                  {foundKind(f) ? (
                    <Text style={[Type.footnote, { color: c.link }]} importantForAccessibility="no">
                      {f.quote ? t("learn.edit") : t("learn.tapToFix")}
                    </Text>
                  ) : null}
                </Pressable>
                <Switch
                  testID={`found-${f.key}`}
                  accessibilityLabel={label}
                  value={f.on}
                  onValueChange={(v) => flip(f.key, v)}
                />
              </View>
            );
          })}
        </View>
      ))}
      {editing && editKind ? (
        <FactEditor
          kind={editKind}
          value={foundToValue(editing)}
          quote={editing.quote ?? foundQuote(editing)}
          onCancel={() => setEditing(null)}
          onSave={(v) => {
            const next = valueToFound(editing, v);
            onChange(items.map((x) => (x.key === editing.key ? next : x)));
            setEditing(null);
          }}
        />
      ) : null}
    </View>
  );
}
