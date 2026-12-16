import { createElement } from "react";
import { Platform, Text } from "react-native";

import { HeaderActions } from "@/components/snap-button";

import { useTheme } from "@/hooks/use-theme";
import { useThemePref } from "@/lib/theme-pref";

/**
 * Header style shared by every tab's Stack: see-through blur on iOS, the page color elsewhere, and
 * theme colors for the title and back arrow so light mode stays readable (no hard-coded white).
 * Every screen with a header gets Magic Snap and a small "Emergency?" link at the top right, so 911 / 988 / Poison
 * Control are always two deliberate taps away without a loud bar on every screen.
 */
export function useStackOptions() {
  const c = useTheme();
  const { scheme } = useThemePref();
  return {
    headerTintColor: c.text,
    ...(Platform.OS === "ios"
      ? {
          headerTransparent: true,
          headerBlurEffect:
            scheme === "light"
              ? ("systemUltraThinMaterialLight" as const)
              : ("systemUltraThinMaterialDark" as const),
        }
      : { headerStyle: { backgroundColor: c.meshBase } }),
    headerTitleStyle: { color: c.text },
    // A long title (or big text) wraps to two lines and shrinks a little instead of "Chat wi…".
    headerTitle: ({ children }: { children: string }) =>
      createElement(
        Text,
        {
          accessibilityRole: "header",
          numberOfLines: 2,
          adjustsFontSizeToFit: true,
          minimumFontScale: 0.75,
          maxFontSizeMultiplier: 1.4,
          style: { color: c.text, fontSize: Platform.OS === "ios" ? 17 : 20, fontWeight: Platform.OS === "ios" ? "600" : "500", flexShrink: 1 },
        },
        children,
      ),
    headerShadowVisible: false,
    headerBackButtonDisplayMode: "minimal" as const,
    headerRight: () => createElement(HeaderActions),
  };
}
