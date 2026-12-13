import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";

import { Field } from "@/components/tool-ui";
import { Button, Card, H, Hero, Muted, Screen } from "@/components/ui";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import {
  appleAvailable,
  authAvailable,
  lastMethod,
  providers,
  type Method,
  sendEmailLink,
  signInApple,
  signInGoogle,
} from "@/lib/auth";
import { success } from "@/lib/haptics";

function Last({ on }: { on: boolean }) {
  const t = useT();
  if (!on) return null;
  return (
    <View
      style={{
        alignSelf: "flex-start",
        backgroundColor: "#61D8FE",
        borderRadius: 99,
        paddingHorizontal: 8,
        paddingVertical: 2,
      }}
    >
      <Text style={{ color: "#0B0D14", fontSize: 11, fontWeight: "700" }}>
        {t("screens.signInLastUsed")}
      </Text>
    </View>
  );
}

export default function SignIn() {
  const c = useTheme();
  const t = useT();
  const [apple, setApple] = useState(false);
  const [ways, setWays] = useState({
    google: false,
    email: false,
    loaded: false,
  });
  const [last, setLast] = useState<Method | null>(null);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    appleAvailable().then(setApple);
    providers().then((p) =>
      setWays({ google: p.google, email: p.email, loaded: true }),
    );
    lastMethod().then(setLast);
  }, []);

  const run = async (f: () => Promise<unknown>) => {
    setErr("");
    setBusy(true);
    try {
      const r = await f();
      if (r !== false) {
        success();
        router.back();
      }
    } catch (e: any) {
      if (e?.code !== "ERR_REQUEST_CANCELED")
        setErr(e?.message ?? t("screens.signInFailed"));
    } finally {
      setBusy(false);
    }
  };

  if (!authAvailable) {
    return (
      <Screen>
        <Hero title={t("screens.signInTitle")} subtitle={t("screens.plusComingSoon")} />
        <Card>
          <Muted>{t("screens.signInAlmostReady")}</Muted>
          <Button
            title={t("screens.signInSkip")}
            onPress={() => router.back()}
          />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen>
      <Hero
        title={t("screens.signInTitle")}
        subtitle={t("screens.signInSubtitle")}
      />
      <Card>
        {apple ? (
          <View style={{ gap: 6 }}>
            <Last on={last === "apple"} />
            <Button
              testID="signin-apple"
              title={` ${t("screens.signInApple")}`}
              onPress={() => run(signInApple)}
            />
          </View>
        ) : null}
        {ways.google ? (
          <View style={{ gap: 6 }}>
            <Last on={last === "google"} />
            <Button
              testID="signin-google"
              title={t("screens.signInGoogle")}
              variant="ghost"
              onPress={() => run(signInGoogle)}
            />
          </View>
        ) : null}
        {!ways.loaded ? <ActivityIndicator color="#61D8FE" /> : null}
      </Card>
      {ways.email ? (
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <H level={3}>{t("screens.signInOrEmail")}</H>
            <Last on={last === "email"} />
          </View>
          {!sent ? (
            <>
              <Field
                testID="signin-email"
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                textContentType="emailAddress"
              />
              <Button
                testID="signin-email-send"
                title={t("screens.signInEmailLink")}
                variant="ghost"
                onPress={() =>
                  email.includes("@")
                    ? run(async () => {
                        await sendEmailLink(email);
                        setSent(true);
                        return false;
                      })
                    : setErr(t("screens.signInTypeEmail"))
                }
              />
            </>
          ) : (
            <>
              <H level={3}>{t("screens.signInCheckEmail")}</H>
              <Muted>{t("screens.signInSentTo", { email })}</Muted>
              <Button
                title={t("screens.signInSendAgain")}
                variant="ghost"
                onPress={() =>
                  run(async () => {
                    await sendEmailLink(email);
                    return false;
                  })
                }
              />
              <Button
                title={t("screens.signInDifferentEmail")}
                variant="ghost"
                onPress={() => setSent(false)}
              />
            </>
          )}
        </Card>
      ) : null}
      {busy ? <ActivityIndicator color="#61D8FE" /> : null}
      {err ? (
        <Text style={{ color: "#FF5CAD", fontSize: 15 }}>{err}</Text>
      ) : null}
      <Button
        testID="signin-skip"
        title={t("screens.signInSkip")}
        variant="ghost"
        onPress={() => router.back()}
      />
      <Muted style={{ fontSize: 13, color: c.textSecondary }}>
        {t("screens.signInLocalNote")}
      </Muted>
    </Screen>
  );
}
