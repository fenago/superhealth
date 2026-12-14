import { NativeTabs } from "expo-router/native-tabs";

import { NATIVE_GLASS } from "@/components/glass";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import { usePeople } from "@/lib/people";
import { usePendingCount } from "@/lib/you";

/**
 * Four tabs (architecture.md §2): Home (the three promises and every tool), You (the person's record),
 * Map (the health map: their graph and what needs them) and More (Learn, settings, privacy). The AI
 * chat is a button floating on every screen (voice-mode.tsx), and /ask still opens it full screen. Each tab is a route group, so the old URLs
 * (/build, /chat, /guide/…, /more/…) still open, now inside the tab they belong to.
 */
export default function AppTabs() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const pending = usePendingCount(active);
  return (
    <NativeTabs
      // Older iPhones (before iOS 26) and Android: a solid bar in the page color, so nothing shows through
      // it and looks tappable when the bar is really in the way. Colors come from the theme (light and dark).
      backgroundColor={NATIVE_GLASS ? undefined : c.meshBase}
      blurEffect={NATIVE_GLASS ? undefined : "none"}
      disableTransparentOnScrollEdge={!NATIVE_GLASS}
      minimizeBehavior="onScrollDown"
      indicatorColor={c.primarySoft}
      tintColor={c.accent}
      iconColor={NATIVE_GLASS ? undefined : c.textSecondary}
      labelStyle={
        NATIVE_GLASS
          ? { selected: { color: c.accent } }
          : { color: c.textSecondary, selected: { color: c.accent } }
      }
    >
      <NativeTabs.Trigger name="(home)">
        <NativeTabs.Trigger.Label>
          {t("tools.tabHome")}
        </NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "house", selected: "house.fill" }}
          md="home"
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(you)">
        <NativeTabs.Trigger.Label>{t("tools.tabYou")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{
            default: "person.crop.circle",
            selected: "person.crop.circle.fill",
          }}
          md="person"
        />
        <NativeTabs.Trigger.Badge hidden={!pending}>
          {pending ? String(pending) : undefined}
        </NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(map)">
        <NativeTabs.Trigger.Label>{t("tools.tabMap")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "point.3.connected.trianglepath.dotted", selected: "point.3.filled.connected.trianglepath.dotted" }}
          md="hub"
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(more)">
        <NativeTabs.Trigger.Label>
          {t("tools.tabMore")}
        </NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "ellipsis.circle", selected: "ellipsis.circle.fill" }}
          md="more_horiz"
        />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
