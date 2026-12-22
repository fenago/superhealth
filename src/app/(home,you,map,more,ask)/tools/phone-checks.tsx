import { useMemo } from "react";
import { Text, View } from "react-native";

import { Icon } from "@/components/calm";
import { FeatureList } from "@/components/feature-ui";
import { OnScene, sceneShadow } from "@/components/scene";
import { Muted, Screen } from "@/components/ui";
import { useT, type MessageKey } from "@/i18n";
import { phoneCheckGroups, type CheckGroup } from "@/lib/phone-checks";

const HEAD: Record<CheckGroup, { sf: string; title: MessageKey }> = {
  heart: { sf: "heart.fill", title: "tools.pcHeart" },
  breathing: { sf: "lungs", title: "tools.pcBreathing" },
  movement: { sf: "figure.walk", title: "tools.pcMovement" },
  eyes: { sf: "eye", title: "tools.pcEyes" },
  mind: { sf: "brain.head.profile", title: "tools.pcMind" },
  other: { sf: "square.grid.2x2", title: "tools.pcOther" },
};

/**
 * Phone checks: every measurement the phone can run (camera, microphone, motion), grouped by what it
 * looks at. The Tools list shows one row for this page instead of 30-odd separate rows. Each row opens
 * the tool's own screen. The list is built from the skills catalog (lib/phone-checks.ts).
 */
export default function PhoneChecks() {
  const t = useT();
  const groups = useMemo(() => phoneCheckGroups(), []);
  return (
    <Screen noTopInset>
      <Muted key="intro" style={{ fontSize: 15 }}>
        {t("tools.pcIntro")}
      </Muted>
      {groups.map((g) => (
        <View key={g.group} style={{ gap: 10 }} testID={`phone-checks-${g.group}`}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 }}>
            <Icon sf={HEAD[g.group].sf} size={16} color={OnScene.text} />
            <Text
              accessibilityRole="header"
              style={{ flex: 1, color: OnScene.text, fontSize: 20, fontWeight: "600", ...sceneShadow }}
            >
              {t(HEAD[g.group].title)}
            </Text>
          </View>
          <FeatureList ids={g.items.map((f) => f.id)} />
        </View>
      ))}
      <Muted key="advice" style={{ fontSize: 13, textAlign: "center" }}>
        {t("tools.pcNote")}
      </Muted>
    </Screen>
  );
}
