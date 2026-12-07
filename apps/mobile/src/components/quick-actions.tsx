import * as QuickActions from "expo-quick-actions";
import { useQuickActionRouting, type RouterAction } from "expo-quick-actions/router";
import { useEffect } from "react";
import { Platform } from "react-native";

/**
 * Home-screen shortcuts (long-press the app icon): new note, today, search, quick switcher. Mounted
 * inside the signed-in tabs, so a shortcut never navigates before sign-in.
 */
const ACTIONS: RouterAction[] = [
  { id: "new-note", title: "New note", icon: Platform.select({ ios: "symbol:square.and.pencil", default: undefined }), params: { href: "/name?mode=new-note" } },
  { id: "today", title: "Today", icon: Platform.select({ ios: "symbol:sun.max", default: undefined }), params: { href: "/today" } },
  { id: "search", title: "Search", icon: Platform.select({ ios: "symbol:magnifyingglass", default: undefined }), params: { href: "/search" } },
  { id: "switcher", title: "Jump to note", icon: Platform.select({ ios: "symbol:arrow.right.circle", default: undefined }), params: { href: "/switcher" } },
];

export function QuickActionsHost() {
  useQuickActionRouting();
  useEffect(() => {
    if (Platform.OS === "web") return;
    void QuickActions.isSupported()
      .then((ok) => (ok ? QuickActions.setItems(ACTIONS) : undefined))
      .catch(() => undefined);
    // Signing out unmounts the tabs: the shortcuts go with the session.
    return () => void QuickActions.setItems([]).catch(() => undefined);
  }, []);
  return null;
}
