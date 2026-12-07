import { Check, ChevronRight } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Icon } from "./icon";
import { Text } from "./text";

export function Section({ title, children, footer }: { title: string; children: ReactNode; footer?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.section}>
      <Text variant="label" tone="slate" accessibilityRole="header" style={styles.sectionTitle}>
        {title}
      </Text>
      <View style={[styles.group, { backgroundColor: colors.sheet, borderColor: colors.hairline }]}>{children}</View>
      {footer ? (
        <Text variant="meta" tone="fog" style={styles.footer}>
          {footer}
        </Text>
      ) : null}
    </View>
  );
}

type RowProps = {
  label: string;
  value?: string;
  onPress?: () => void;
  checked?: boolean;
  danger?: boolean;
  last?: boolean;
  role?: "button" | "radio" | "link" | "text";
};

export function SettingsRow({ label, value, onPress, checked, danger, last, role = onPress ? "button" : "text" }: RowProps) {
  const { colors } = useTheme();
  const content = (
    <View style={[styles.row, !last && { borderBottomColor: colors.rule, borderBottomWidth: StyleSheet.hairlineWidth }]}>
      <Text variant="body" tone={danger ? "negative" : "text"} style={styles.label}>
        {label}
      </Text>
      {value ? (
        <Text tone="fog" numberOfLines={1} style={styles.value}>
          {value}
        </Text>
      ) : null}
      {checked ? <Icon icon={Check} tone="accentInk" /> : null}
      {onPress && role !== "radio" && !danger ? <Icon icon={ChevronRight} size={18} tone="fog" /> : null}
    </View>
  );
  if (!onPress) return <View accessible accessibilityLabel={value ? `${label}, ${value}` : label}>{content}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={role === "text" ? "button" : role}
      accessibilityState={role === "radio" ? { checked: !!checked } : undefined}
      accessibilityLabel={value ? `${label}, ${value}` : label}
      style={({ pressed }) => pressed && { backgroundColor: colors.active }}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[2] },
  sectionTitle: { paddingHorizontal: space[4] },
  group: { borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  footer: { paddingHorizontal: space[4] },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], minHeight: touch.row, paddingHorizontal: space[4] },
  label: { flexShrink: 0 },
  value: { flex: 1, textAlign: "right" },
});
