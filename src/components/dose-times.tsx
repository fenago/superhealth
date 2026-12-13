import { useState } from "react";
import { AccessibilityInfo, Pressable, Text, View } from "react-native";

import { GlassButton, GlassCard } from "@/components/glass";
import { Chip } from "@/components/ui";
import { Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import {
  clockLabel,
  setDoseSchedule,
  SLOT_TIME,
  SLOTS,
  slotOf,
  type DoseSchedule,
} from "@/lib/dose-times";
import { success, tick } from "@/lib/haptics";
import { useLang } from "@/lib/i18n";
import { refreshYou } from "@/lib/you";

/** "Morning (8:00 AM), Bedtime (9:00 PM)" or "As needed". */
export function useDoseText() {
  const t = useT();
  const { lang } = useLang();
  return (s: DoseSchedule | null): string => {
    if (!s) return "";
    if (s.mode === "as_needed") return t("you.doseAsNeeded");
    return s.times
      .map((x) => {
        const slot = slotOf(x);
        return slot
          ? `${t(`you.slot_${slot}` as never)} (${clockLabel(x, lang)})`
          : clockLabel(x, lang);
      })
      .join(", ");
  };
}

/**
 * "When do you take it?": morning, noon, evening, bedtime, exact times, or "as needed". Nothing is
 * picked for the person (no assumed morning); a guess from the label's directions is only a
 * starting point they can change. Saving sets a daily reminder at each time; "as needed" gets none.
 */
export function DoseEditor({
  personId,
  medId,
  medName,
  initial,
  guess,
  onDone,
}: {
  personId: string;
  medId: string;
  medName: string;
  initial: DoseSchedule | null;
  guess?: string[];
  onDone: () => void;
}) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const [asNeeded, setAsNeeded] = useState(initial?.mode === "as_needed");
  const [times, setTimes] = useState<string[]>(
    initial?.mode === "times" ? initial.times : (guess ?? []),
  );
  const [custom, setCustom] = useState(7 * 60);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const toggle = (x: string) => {
    tick();
    setAsNeeded(false);
    setTimes((cur) =>
      cur.includes(x) ? cur.filter((y) => y !== x) : [...cur, x].sort(),
    );
  };
  const hhmm = (m: number) =>
    `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

  const save = async () => {
    setBusy(true);
    try {
      const sched: DoseSchedule = asNeeded
        ? { mode: "as_needed", times: [] }
        : { mode: "times", times };
      const r = await setDoseSchedule(personId, medId, medName, sched);
      refreshYou();
      const text = asNeeded
        ? t("you.doseSavedPrn")
        : r.denied
          ? t("you.doseSavedNoNotif")
          : r.reminders
            ? t("you.doseSaved", { n: r.reminders })
            : t("you.doseSavedPlain");
      setMsg(text);
      AccessibilityInfo.announceForAccessibility(text);
      success();
      setTimeout(onDone, 900);
    } catch (e) {
      console.warn("dose save", e);
      setMsg(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const customTimes = times.filter((x) => !slotOf(x));
  return (
    <GlassCard gap={10} testID={`dose-editor-${medId}`}>
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t("you.doseAsk", { name: medName })}
      </Text>
      <Text style={[Type.subheadline, { color: c.textSecondary }]}>
        {t("you.doseWhy")}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {SLOTS.map((s) => (
          <Chip
            key={s}
            label={`${t(`you.slot_${s}` as never)} · ${clockLabel(SLOT_TIME[s], lang)}`}
            selected={!asNeeded && times.includes(SLOT_TIME[s])}
            onPress={() => toggle(SLOT_TIME[s])}
          />
        ))}
        <Chip
          label={t("you.doseAsNeeded")}
          selected={asNeeded}
          onPress={() => {
            tick();
            setAsNeeded((x) => !x);
          }}
        />
      </View>
      {!asNeeded ? (
        <View style={{ gap: 8 }}>
          <Text style={[Type.subheadline, { color: c.textSecondary, fontWeight: "600" }]}>
            {t("you.doseExact")}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <Step label={t("you.doseEarlier")} sign="−" onPress={() => setCustom((m) => (m - 15 + 1440) % 1440)} />
            <Text
              accessibilityLiveRegion="polite"
              style={[Type.title3, { color: c.text, minWidth: 100, textAlign: "center" }]}
            >
              {clockLabel(hhmm(custom), lang)}
            </Text>
            <Step label={t("you.doseLater")} sign="+" onPress={() => setCustom((m) => (m + 15) % 1440)} />
            <Chip label={t("you.doseAddTime")} onPress={() => !times.includes(hhmm(custom)) && toggle(hhmm(custom))} />
          </View>
          {customTimes.length ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {customTimes.map((x) => (
                <Chip key={x} label={`${clockLabel(x, lang)}  ✕`} selected onPress={() => toggle(x)} />
              ))}
            </View>
          ) : null}
        </View>
      ) : (
        <Text style={[Type.subheadline, { color: c.textSecondary }]}>
          {t("you.dosePrnNote")}
        </Text>
      )}
      {msg ? (
        <Text accessibilityLiveRegion="polite" style={[Type.subheadline, { color: c.text }]}>
          {msg}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <GlassButton
          testID="dose-save"
          title={t("you.save")}
          onPress={save}
          loading={busy}
          disabled={busy || (!asNeeded && !times.length)}
          style={{ flex: 1 }}
        />
        <GlassButton
          title={t("you.doseLaterBtn")}
          variant="glass"
          onPress={onDone}
          style={{ flex: 1 }}
        />
      </View>
    </GlassCard>
  );
}

function Step({ label, sign, onPress }: { label: string; sign: string; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: c.glassStroke,
        backgroundColor: c.glassFill,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ color: c.text, fontSize: 22, fontWeight: "700" }}>{sign}</Text>
    </Pressable>
  );
}
