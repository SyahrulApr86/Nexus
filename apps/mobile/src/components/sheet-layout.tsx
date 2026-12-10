import { useHeaderHeight } from "expo-router/react-navigation";
import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";

/**
 * On iOS 26+ react-native-screens lays every screen out under its navigation bar and insets the
 * content with a safe area view. In a form sheet that inset stays 0, so the sheet's own header
 * covered the first rows (an outline with one heading looked empty). Sheets with a header get the
 * header's height as top padding instead; their headers are opaque, nothing scrolls under them.
 */
export function SheetLayout({ children }: { children: ReactNode }) {
  const header = useHeaderHeight();
  return <View style={[styles.fill, { paddingTop: header }]}>{children}</View>;
}

export const sheetNeedsInset = Platform.OS === "ios" && Number.parseInt(String(Platform.Version), 10) >= 26;

const styles = StyleSheet.create({ fill: { flex: 1 } });
