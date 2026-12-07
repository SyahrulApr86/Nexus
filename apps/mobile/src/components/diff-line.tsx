import type { Row } from "@nexus/core/diff";
import { StyleSheet, View } from "react-native";
import { space } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Text } from "./text";

/**
 * One row of an inline diff (rowsOf from @nexus/core/diff): unchanged lines in slate, removed lines
 * on the highlight wash, added lines on the accent wash, word changes underlined (not color alone).
 * `oldLabel` / `newLabel` name the two sides for screen readers.
 */
export function DiffLine({ row, oldLabel, newLabel, dimOld, dimNew }: { row: Row; oldLabel: string; newLabel: string; dimOld?: boolean; dimNew?: boolean }) {
  const { colors } = useTheme();
  if (row.kind === "gap")
    return (
      <Text variant="meta" tone="fog" style={styles.gap}>
        {row.count} unchanged {row.count === 1 ? "line" : "lines"}
      </Text>
    );
  if (row.kind === "same")
    return (
      <Text variant="code" tone="slate" style={styles.line}>
        {row.text || " "}
      </Text>
    );
  const old = row.kind === "del";
  const dim = old ? dimOld : dimNew;
  return (
    <View style={{ backgroundColor: old ? colors.highlight : colors.accentWash, opacity: dim ? 0.55 : 1 }}>
      <Text variant="code" style={styles.line} accessibilityLabel={`${old ? oldLabel : newLabel}: ${row.text || "empty line"}`}>
        <Text variant="code" tone="slate">
          {old ? "− " : "+ "}
        </Text>
        {row.segments.map((s, i) => (
          <Text key={i} variant="code" style={s.changed ? styles.changed : undefined}>
            {s.text}
          </Text>
        ))}
        {row.text ? "" : " "}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { paddingHorizontal: space[4], paddingVertical: 2, fontSize: 13, lineHeight: 19 },
  gap: { paddingHorizontal: space[4], paddingVertical: space[2] },
  changed: { textDecorationLine: "underline" },
});
