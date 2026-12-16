import { NativeTabs } from "expo-router/native-tabs";

import { NATIVE_GLASS } from "@/components/glass";
import { useTheme } from "@/hooks/use-theme";
import { useT } from "@/i18n";
import { usePeople } from "@/lib/people";
import { usePendingCount } from "@/lib/you";

/**
 * Four tabs: Home (what's next, the three promises and every tool), My Care (the person's health map
 * on top, what needs them, things to confirm, and their whole record: You and the map, merged),
 * Ask (the AI chat, full screen) and More (Learn, settings, privacy). The floating chat button is on
 * every screen too. Each tab is a route group, so old URLs (/you, /map, /build, /chat, /more/…) still open.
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
      <NativeTabs.Trigger name="(home)" testID="tab-home">
        <NativeTabs.Trigger.Label>
          {t("tools.tabHome")}
        </NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "house", selected: "house.fill" }}
          md="home"
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(you)" testID="tab-care">
        <NativeTabs.Trigger.Label>{t("tools.tabMap")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "point.3.connected.trianglepath.dotted", selected: "point.3.filled.connected.trianglepath.dotted" }}
          md="hub"
        />
        <NativeTabs.Trigger.Badge hidden={!pending}>
          {pending ? String(pending) : undefined}
        </NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(ask)" testID="tab-ask">
        <NativeTabs.Trigger.Label>{t("tools.tabAsk")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "bubble.left.and.bubble.right", selected: "bubble.left.and.bubble.right.fill" }}
          md="forum"
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(more)" testID="tab-more">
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
