import { router } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import type { SaveState } from "@/data/use-note-session";
import { space } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Text } from "./text";

const LABEL: Record<SaveState, string> = {
  saved: "Saved",
  unsaved: "Edited",
  saving: "Saving…",
  queued: "Saved on this device · syncs when online",
  offline: "Offline · will save when connected",
  conflict: "Changed elsewhere · Compare",
  error: "Couldn’t save · will retry",
  "signed-out": "Signed out · sign in to save",
  live: "Live · saved as you type",
};

/**
 * DESIGN.md's status line: a save dot and label (blue at rest, red on failure). A conflict turns
 * the line into the way to the compare sheet.
 */
const nf = new Intl.NumberFormat("en");

/** `counts`: the note's words and characters (the web status bar), left out for a canvas. */
export function SaveStatus({
  state,
  folder,
  noteId,
  peers = 0,
  counts,
}: {
  state: SaveState;
  folder: string;
  noteId: string;
  peers?: number;
  counts?: { words: number; chars: number };
}) {
  const { colors } = useTheme();
  const bad = state === "error" || state === "conflict" || state === "signed-out";
  const dot = bad ? colors.negative : state === "offline" || state === "queued" ? colors.markInk : state === "saved" || state === "live" ? colors.accent : colors.fog;
  // Live collaboration: who else is on the note.
  const label = state === "live" && peers > 0 ? `Live with ${peers} ${peers === 1 ? "other" : "others"}` : LABEL[state];
  const body = (
    <View style={[styles.row, { borderBottomColor: colors.hairline }]}>
      {folder ? (
        <Text variant="meta" tone="fog" numberOfLines={1} style={styles.folder}>
          {folder}
        </Text>
      ) : null}
      {counts ? (
        <Text
          variant="meta"
          tone="fog"
          numberOfLines={1}
          style={styles.counts}
          accessibilityLabel={`${counts.words} ${counts.words === 1 ? "word" : "words"}, ${counts.chars} ${counts.chars === 1 ? "character" : "characters"}`}
        >
          {nf.format(counts.words)} {counts.words === 1 ? "word" : "words"} · {nf.format(counts.chars)} {counts.chars === 1 ? "char" : "chars"}
        </Text>
      ) : null}
      <View style={styles.status}>
        <View style={[styles.dot, { backgroundColor: dot }]} />
        <Text variant="meta" tone={bad ? "negative" : "fog"} accessibilityLiveRegion="polite">
          {label}
        </Text>
      </View>
    </View>
  );
  if (state !== "conflict") return body;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="This note changed somewhere else. Compare the two versions."
      onPress={() => router.push({ pathname: "/conflict/[id]", params: { id: noteId } })}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space[3],
    paddingHorizontal: space[5],
    paddingVertical: space[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 32,
  },
  folder: { flexShrink: 1 },
  counts: { flexShrink: 0, fontVariant: ["tabular-nums"] },
  status: { flexDirection: "row", alignItems: "center", gap: space[2], marginLeft: "auto" },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
