import type { Row } from "@nexus/core/diff";
import { memo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Text } from "./text";

/**
 * One row of a line diff from @nexus/core/diff: unchanged lines plain, removed lines on the
 * highlight ground and added lines on the accent wash, changed words underlined; a gap row counts
 * the unchanged lines it hides. Shared by the compare sheet (other version vs this phone) and the
 * assistant's proposal cards (before vs after); `labels` names the two sides for screen readers.
 *
 * `hunkToggle` (compare sheet): the first row of each change gets a "use the other version here"
 * switch, and `usingOld` dims the side that is not kept.
 */
export const DiffRow = memo(function DiffRow({
  row,
  labels,
  sign,
  hunkToggle,
}: {
  row: Row;
  labels: { old: string; new: string };
  /** Show + and − in the gutter (proposal cards). */
  sign?: boolean;
  hunkToggle?: { start: boolean; usingOld: boolean; onToggle: (hunk: number) => void };
}) {
  const { colors } = useTheme();
  if (row.kind === "gap")
    return (
      <Text variant="meta" tone="fog" style={styles.gap}>
        {sign ? "⋯ " : ""}
        {row.count} unchanged {row.count === 1 ? "line" : "lines"}
      </Text>
    );
  if (row.kind === "same")
    return (
      <Text variant="code" tone="slate" style={styles.line}>
        {sign ? "  " : ""}
        {row.text || " "}
      </Text>
    );
  const old = row.kind === "del";
  const bg = old ? colors.highlight : colors.accentWash;
  const dim = hunkToggle ? (old ? !hunkToggle.usingOld : hunkToggle.usingOld) : false;
  return (
    <View>
      {hunkToggle?.start ? (
        <Pressable
          onPress={() => hunkToggle.onToggle(row.hunk)}
          accessibilityRole="switch"
          accessibilityState={{ checked: hunkToggle.usingOld }}
          accessibilityLabel="Use the other version for this change"
          style={[styles.hunkBar, { borderTopColor: colors.hairline }]}
        >
          <Text variant="label" tone="accentInk">
            {hunkToggle.usingOld ? "Using the other version here · Undo" : "Use the other version here"}
          </Text>
        </Pressable>
      ) : null}
      <Text
        variant="code"
        style={[styles.line, { backgroundColor: bg, opacity: dim ? 0.55 : 1 }]}
        accessibilityLabel={`${old ? labels.old : labels.new}: ${row.text || "empty line"}`}
      >
        {sign ? (old ? "− " : "+ ") : ""}
        {row.segments.map((s, i) => (
          <Text key={i} variant="code" style={s.changed ? styles.changed : undefined}>
            {s.text}
          </Text>
        ))}
        {row.text ? "" : " "}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  line: { paddingHorizontal: space[4], paddingVertical: 2, fontSize: 13, lineHeight: 19 },
  gap: { paddingHorizontal: space[4], paddingVertical: space[2] },
  hunkBar: { minHeight: touch.min, justifyContent: "center", paddingHorizontal: space[4], borderTopWidth: StyleSheet.hairlineWidth, marginTop: space[2] },
  changed: { textDecorationLine: "underline", fontFamily: undefined },
});
