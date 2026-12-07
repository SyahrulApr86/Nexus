import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

/** Haptic feedback on key actions only (save conflict, delete, create). No-ops on web. */
export const haptic = {
  tap: () => Platform.OS !== "web" && void Haptics.selectionAsync().catch(() => undefined),
  success: () => Platform.OS !== "web" && void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined),
  warning: () => Platform.OS !== "web" && void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined),
  heavy: () => Platform.OS !== "web" && void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined),
};
