import { Pressable, Switch, Text, View } from "react-native";

import { Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import { FOUND_ORDER, type Found, type FoundType } from "@/lib/extract";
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
        return { main: join(f.name, f.detail), sub: f.how ?? "" };
      case "allergy":
        return { main: f.name, sub: f.detail ?? "" };
      case "vital":
        return { main: `${f.name}: ${[f.value, f.detail].filter(Boolean).join(" ")}`, sub: f.date ?? "" };
      case "family":
        return { main: f.name, sub: f.relation ?? "" };
      case "provider":
        return { main: f.name, sub: join(f.detail, f.phone) };
      case "lab":
        return { main: `${f.name}: ${[f.value, f.detail].filter(Boolean).join(" ")}`, sub: f.date ?? "" };
      case "contact":
        return { main: join(f.name, f.org), sub: join(f.detail, f.phone && (f.ext ? `${f.phone} ext. ${f.ext}` : f.phone), f.email) };
      default:
        return { main: f.name, sub: f.date ?? "" };
    }
  };
}

/**
 * "I found these. Save?": every item the AI (or the simple rules) found, grouped by kind, each with
 * a switch. Everything starts on; the person turns off what's wrong. Big rows (whole row is the
 * switch), VoiceOver reads "Medicines: Rosuvastatin 10 mg, on".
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
            const label = `${t(`you.ft_${f.type}` as never)}: ${w.main}${w.sub ? `, ${w.sub}` : ""}`;
            return (
              <Pressable
                key={f.key}
                testID={`found-${f.key}`}
                accessibilityRole="switch"
                accessibilityLabel={label}
                accessibilityState={{ checked: f.on }}
                onPress={() => flip(f.key)}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  minHeight: 52,
                  paddingVertical: 8,
                  borderTopWidth: 0.5,
                  borderTopColor: c.line,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <View style={{ flex: 1, gap: 2 }}>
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
                </View>
                <Switch
                  accessible={false}
                  importantForAccessibility="no"
                  value={f.on}
                  onValueChange={(v) => flip(f.key, v)}
                />
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}
