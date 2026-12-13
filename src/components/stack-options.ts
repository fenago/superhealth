import { createElement } from "react";
import { Platform } from "react-native";

import { EmergencyLink } from "@/components/safety-bar";

import { useTheme } from "@/hooks/use-theme";
import { useThemePref } from "@/lib/theme-pref";

/**
 * Header style shared by every tab's Stack: see-through blur on iOS, the page color elsewhere, and
 * theme colors for the title and back arrow so light mode stays readable (no hard-coded white).
 * Every screen with a header gets a small "Emergency?" link at the top right, so 911 / 988 / Poison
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
    headerShadowVisible: false,
    headerBackButtonDisplayMode: "minimal" as const,
    headerRight: () => createElement(EmergencyLink, { compact: true }),
  };
}
