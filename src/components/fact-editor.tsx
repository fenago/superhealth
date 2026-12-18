import { useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { GlassButton, useReduceMotion } from "@/components/glass";
import { Chip } from "@/components/ui";
import { Radius, Type } from "@/constants/theme";
import { LAB_TESTS, testById } from "@/data/lab-catalog";
import { useTheme } from "@/hooks/use-theme";
import { useT, type MessageKey } from "@/i18n";
import { BLOOD_TYPES } from "@/lib/blood-type";
import { LOOSE_CATEGORIES } from "@/lib/care-parse";
import { FACT_FIELDS, type FactKind, type FactValue } from "@/lib/fact-edit";

/**
 * One editor for anything the app found or saved (owner request): a medicine, a lab result, an
 * allergy, a health problem, a contact, a personal fact, the blood type or an appointment. Each kind
 * gets its own fields, so a wrong dose is fixed in the dose box, not by retyping a sentence.
 *
 *   <FactEditor kind="medicine" value={{ name: 'Metformin', dose: '500 mg' }} onSave={(v) => …} onCancel={…} />
 *
 * A full-screen sheet: VoiceOver reads it as a modal with labeled fields, text grows with the
 * person's text size, and Save / Cancel sit in a bar that stays above the keyboard (iPhone and
 * Android). Android's back button closes it like Cancel. `quote` shows
 * what the source said, so the person can compare. Saving and provenance are the caller's job
 * (lib/fact-edit.ts has the savers).
 */
export function FactEditor({
  kind,
  value,
  quote,
  visible = true,
  onSave,
  onCancel,
}: {
  kind: FactKind;
  value: FactValue;
  quote?: string | null;
  visible?: boolean;
  onSave: (v: FactValue) => void | Promise<void>;
  onCancel: () => void;
}) {
  const c = useTheme();
  const t = useT();
  const reduce = useReduceMotion();
  const [v, setV] = useState<FactValue>(() => ({ ...value }));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const set = (k: string, x: string) => setV((o) => ({ ...o, [k]: x }));
  const L = (k: string) => t(`learn.f_${k}` as MessageKey);

  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (kind !== "lab" || s.length < 2) return [];
    return LAB_TESTS.filter(
      (x) =>
        x.name.toLowerCase().includes(s) ||
        x.aliases.some((a) => a.toLowerCase().includes(s)),
    ).slice(0, 8);
  }, [q, kind]);

  const save = async () => {
    const need = FACT_FIELDS[kind].required.find((k) => !(v[k] ?? "").trim());
    if (need && !(kind === "lab" && need === "name" && v.testId)) {
      setErr(t("learn.required", { field: L(need) }));
      return;
    }
    if (kind === "lab" && !(v.value ?? "").trim() && !(v.qual ?? "").trim()) {
      setErr(t("learn.required", { field: L("value") }));
      return;
    }
    setBusy(true);
    try {
      await onSave(v);
    } finally {
      setBusy(false);
    }
  };

  const box = {
    borderWidth: 1,
    borderColor: c.line,
    backgroundColor: c.surface,
    borderRadius: Radius.control,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 17,
    color: c.text,
  } as const;
  const field = (
    k: string,
    opts: {
      numeric?: boolean;
      phone?: boolean;
      email?: boolean;
      multiline?: boolean;
    } = {},
  ) => (
    <View key={k} style={{ gap: 4 }}>
      <Text
        nativeID={`fe-${k}`}
        style={[
          Type.subheadline,
          { color: c.textSecondary, fontWeight: "600" },
        ]}
      >
        {L(k)}
      </Text>
      <TextInput
        testID={`fe-field-${k}`}
        accessibilityLabel={L(k)}
        accessibilityLabelledBy={`fe-${k}`}
        value={v[k] ?? ""}
        onChangeText={(x) => set(k, x)}
        multiline={opts.multiline}
        autoCorrect={!!opts.multiline}
        spellCheck={!!opts.multiline}
        keyboardType={
          opts.numeric
            ? "decimal-pad"
            : opts.phone
              ? "phone-pad"
              : opts.email
                ? "email-address"
                : "default"
        }
        autoCapitalize={opts.email ? "none" : "sentences"}
        placeholderTextColor={c.textSecondary}
        style={[
          box,
          opts.multiline ? { minHeight: 90, textAlignVertical: "top" } : null,
        ]}
      />
    </View>
  );
  const chips = (k: string, options: { id: string; label: string }[]) => (
    <View
      key={k}
      style={{ gap: 6 }}
      accessibilityRole="radiogroup"
      accessibilityLabel={L(k)}
    >
      <Text
        style={[
          Type.subheadline,
          { color: c.textSecondary, fontWeight: "600" },
        ]}
      >
        {L(k)}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {options.map((o) => (
          <Chip
            key={o.id}
            label={o.label}
            selected={v[k] === o.id}
            onPress={() => set(k, v[k] === o.id ? "" : o.id)}
          />
        ))}
      </View>
    </View>
  );

  const test = testById(v.testId);
  let body: React.ReactNode = null;
  switch (kind) {
    case "medicine":
      body = [field("name"), field("dose"), field("often"), field("times")];
      break;
    case "lab":
      body = [
        <View key="test" style={{ gap: 6 }}>
          <Text
            style={[
              Type.subheadline,
              { color: c.textSecondary, fontWeight: "600" },
            ]}
          >
            {L("test")}
          </Text>
          {test ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${L("test")}: ${test.name}. ${t("learn.edit")}`}
              onPress={() => {
                setQ(test.name);
                set("testId", "");
              }}
              style={[box, { flexDirection: "row", alignItems: "center" }]}
            >
              <Text
                style={[
                  Type.body,
                  { color: c.text, flex: 1, fontWeight: "600" },
                ]}
              >
                {test.name}
              </Text>
              <Text style={[Type.subheadline, { color: c.link }]}>
                {t("learn.edit")}
              </Text>
            </Pressable>
          ) : (
            <>
              <TextInput
                testID="fe-test-search"
                autoCorrect={false}
                accessibilityLabel={t("learn.f_testSearch")}
                placeholder={t("learn.f_testSearch")}
                placeholderTextColor={c.textSecondary}
                value={q || v.name || ""}
                onChangeText={(x) => {
                  setQ(x);
                  set("name", x);
                }}
                style={box}
              />
              {matches.map((m) => (
                <Pressable
                  key={m.id}
                  testID={`fe-test-${m.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={m.name}
                  onPress={() => {
                    setV((o) => ({
                      ...o,
                      testId: m.id,
                      name: m.name,
                      unit: o.unit || (m.unit === "—" ? "" : m.unit),
                    }));
                    setQ("");
                  }}
                  style={({ pressed }) => ({
                    minHeight: 44,
                    justifyContent: "center",
                    paddingHorizontal: 8,
                    borderTopWidth: 0.5,
                    borderTopColor: c.line,
                    opacity: pressed ? 0.6 : 1,
                  })}
                >
                  <Text style={[Type.body, { color: c.text }]}>{m.name}</Text>
                </Pressable>
              ))}
              {q.trim().length >= 2 && !matches.length ? (
                <Text style={[Type.footnote, { color: c.textSecondary }]}>
                  {t("learn.f_testNone")}
                </Text>
              ) : null}
            </>
          )}
        </View>,
        field("value", { numeric: true }),
        field("unit"),
        test?.resultType === "numeric"
          ? null
          : chips(
              "qual",
              (
                [
                  "negative",
                  "positive",
                  "normal",
                  "abnormal",
                  "detected",
                  "notDetected",
                ] as const
              ).map((x) => ({
                id: t(`learn.q_${x}` as MessageKey),
                label: t(`learn.q_${x}` as MessageKey),
              })),
            ),
        field("date"),
      ];
      break;
    case "allergy":
      body = [
        field("name"),
        field("reaction"),
        chips(
          "severity",
          (["mild", "moderate", "severe"] as const).map((x) => ({
            id: x,
            label: t(`learn.sev_${x}`),
          })),
        ),
      ];
      break;
    case "condition":
      body = [
        field("name"),
        field("since"),
        <Pressable
          key="resolved"
          accessibilityRole="switch"
          accessibilityLabel={L("resolved")}
          accessibilityState={{ checked: v.resolved === "1" }}
          onPress={() => set("resolved", v.resolved === "1" ? "" : "1")}
          style={{
            flexDirection: "row",
            alignItems: "center",
            minHeight: 52,
            gap: 12,
          }}
        >
          <Text style={[Type.body, { color: c.text, flex: 1 }]}>
            {L("resolved")}
          </Text>
          <Switch
            accessible={false}
            importantForAccessibility="no"
            value={v.resolved === "1"}
            onValueChange={(x) => set("resolved", x ? "1" : "")}
          />
        </Pressable>,
      ];
      break;
    case "contact":
      body = [
        field("name"),
        field("role"),
        field("org"),
        <View key="ph" style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 3 }}>{field("phone", { phone: true })}</View>
          <View style={{ flex: 1.2 }}>{field("ext", { numeric: true })}</View>
        </View>,
        field("email", { email: true }),
      ];
      break;
    case "fact":
      body = [
        field("text", { multiline: true }),
        chips(
          "category",
          LOOSE_CATEGORIES.map((x) => ({ id: x, label: t(`learn.cat_${x}`) })),
        ),
      ];
      break;
    case "blood":
      body = [
        chips("blood", [
          ...BLOOD_TYPES.map((x) => ({ id: x, label: x })),
          { id: "unknown", label: t("learn.blood_unknown") },
        ]),
      ];
      break;
    case "appointment":
      body = [field("name"), field("date"), field("time")];
      break;
  }

  return (
    // onRequestClose: Android's back button (and iOS swipe-down) closes it like Cancel.
    <Modal
      visible={visible}
      animationType={reduce ? "none" : "slide"}
      presentationStyle="pageSheet"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onCancel}
    >
      {/* A modal is its own window on Android: it needs its own safe-area provider. */}
      <SafeAreaProvider>
        <SafeAreaView
          style={{ flex: 1, backgroundColor: c.background }}
          edges={["top", "bottom"]}
        >
          {/* 'padding' on both: Android apps are edge-to-edge, so the window no longer resizes for the keyboard. */}
          <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
              contentContainerStyle={{ padding: 20, gap: 14 }}
              keyboardShouldPersistTaps="handled"
              accessibilityViewIsModal
              testID="fact-editor"
            >
              <Text
                accessibilityRole="header"
                style={[Type.title2, { color: c.text }]}
              >
                {t(`learn.k_${kind}` as MessageKey)}
              </Text>
              {quote ? (
                <Text style={[Type.footnote, { color: c.textSecondary }]}>
                  {t("learn.saidAs", { quote: quote.slice(0, 200) })}
                </Text>
              ) : null}
              {body}
              {err ? (
                <Text
                  accessibilityRole="alert"
                  style={[Type.subheadline, { color: c.danger }]}
                >
                  {err}
                </Text>
              ) : null}
            </ScrollView>
            {/* Inside the keyboard-avoiding view: Save and Cancel stay visible above the keyboard. */}
            <View
              style={{
                flexDirection: "row",
                gap: 10,
                padding: 16,
                borderTopWidth: 0.5,
                borderTopColor: c.line,
                backgroundColor: c.background,
              }}
            >
              <GlassButton
                testID="fe-save"
                title={t("learn.save")}
                onPress={save}
                loading={busy}
                style={{ flex: 1 }}
              />
              <GlassButton
                testID="fe-cancel"
                title={t("learn.cancel")}
                variant="glass"
                onPress={onCancel}
                disabled={busy}
                style={{ flex: 1 }}
              />
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}
