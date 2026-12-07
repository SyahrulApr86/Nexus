import { StyleSheet, View } from "react-native";
import { useData } from "@/data/provider";
import { useSyncStatusFrom, type SyncStatus } from "@/data/local/status";
import { space } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Text } from "./text";

const changes = (n: number) => `${n} ${n === 1 ? "change" : "changes"}`;

/** The line to show for a sync status, or null when everything is on the server. */
export function syncLine(s: SyncStatus): { text: string; tone: "warn" | "bad" | "quiet" } | null {
  if (s.conflicts) {
    const n = s.conflicts;
    return { text: `${n} ${n === 1 ? "note needs" : "notes need"} a choice · open ${n === 1 ? "it" : "them"} to compare versions`, tone: "bad" };
  }
  if (!s.online) {
    return { text: `Offline · showing what’s on this device${s.queued ? ` · ${changes(s.queued)} to sync` : ""}`, tone: "warn" };
  }
  if (s.queued) return { text: s.syncing ? `Syncing ${changes(s.queued)}…` : `${changes(s.queued)} waiting to sync`, tone: "quiet" };
  return null;
}

/**
 * DESIGN.md's status line, for the vault as a whole: offline, edits waiting for the server, or
 * conflicts held for the user. Hidden while everything is on the server.
 */
export function SyncBanner() {
  const { offline } = useData();
  const status = useSyncStatusFrom(offline?.session.status ?? null);
  const { colors } = useTheme();
  const line = syncLine(status);
  if (!line) return null;
  const dot = line.tone === "bad" ? colors.negative : line.tone === "warn" ? colors.markInk : colors.fog;
  return (
    <View style={[styles.row, { borderBottomColor: colors.hairline, backgroundColor: colors.sheet }]} accessibilityRole="summary">
      <View style={[styles.dot, { backgroundColor: dot }]} />
      <Text variant="meta" tone={line.tone === "bad" ? "negative" : "slate"} accessibilityLiveRegion="polite" style={styles.text}>
        {line.text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[2],
    paddingHorizontal: space[5],
    paddingVertical: space[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 32,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  text: { flexShrink: 1 },
});
