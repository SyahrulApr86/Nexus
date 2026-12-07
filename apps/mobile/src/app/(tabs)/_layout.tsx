import { NativeTabs } from "expo-router/native-tabs";
import { QuickActionsHost } from "@/components/quick-actions";
import { fonts } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/**
 * The phone's bottom bar (DESIGN.md, Phone: a labelled bottom bar). Native tab bars on both
 * platforms; each tab keeps its own stack so going back never leaves the tab.
 */
export default function TabsLayout() {
  const { colors } = useTheme();
  return (
    <>
    <QuickActionsHost />
    <NativeTabs
      backgroundColor={colors.frame}
      tintColor={colors.accentInk}
      iconColor={{ default: colors.fog, selected: colors.accentInk }}
      indicatorColor={colors.accentWash}
      labelStyle={{ default: { color: colors.fog, fontFamily: fonts.uiMedium }, selected: { color: colors.text, fontFamily: fonts.uiMedium } }}
    >
      <NativeTabs.Trigger name="notes">
        <NativeTabs.Trigger.Label>Notes</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "doc.text", selected: "doc.text.fill" }} md="description" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="search">
        <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="magnifyingglass" md="search" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="today">
        <NativeTabs.Trigger.Label>Today</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "calendar", selected: "calendar" }} md="today" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "gearshape", selected: "gearshape.fill" }} md="settings" />
      </NativeTabs.Trigger>
    </NativeTabs>
    </>
  );
}
