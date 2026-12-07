import { DarkTheme, DefaultTheme, type Theme } from "expo-router";
import { Platform } from "react-native";
import { fonts, type Palette } from "./tokens";

/** React Navigation theme from the palette, so native headers, tabs and sheets use Nexus colours. */
export function navigationTheme(colors: Palette, scheme: "dark" | "light"): Theme {
  const base = scheme === "dark" ? DarkTheme : DefaultTheme;
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: colors.accentInk,
      background: colors.frame,
      card: colors.frame,
      text: colors.text,
      border: colors.hairline,
      notification: colors.markInk,
    },
  };
}

/** Header options shared by every stack: the frame tone, Hanken titles, blue ink actions, no shadow. */
export function headerOptions(colors: Palette) {
  return {
    headerStyle: { backgroundColor: colors.frame },
    headerTintColor: colors.accentInk,
    headerTitleStyle: { fontFamily: fonts.uiSemiBold, color: colors.text },
    headerLargeTitleStyle: { fontFamily: fonts.uiMedium, color: colors.text },
    headerShadowVisible: false,
    headerBackButtonDisplayMode: "minimal" as const,
    contentStyle: { backgroundColor: colors.frame },
    ...(Platform.OS === "ios" ? { headerLargeTitleShadowVisible: false } : {}),
  };
}
