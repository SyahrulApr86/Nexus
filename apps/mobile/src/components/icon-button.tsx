import type { LucideIcon } from "lucide-react-native";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { radius, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Icon } from "./icon";
import { Text } from "./text";

/**
 * A 44pt icon button with a spoken label: header actions and floating tool bars (graph, canvas,
 * assistant). `badge` shows a count; `selected` marks a toggle that is on.
 */
export function IconButton({
  label,
  icon,
  onPress,
  badge,
  selected,
  disabled,
  tone = "slate",
  style,
}: {
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  badge?: number;
  selected?: boolean;
  disabled?: boolean;
  tone?: "slate" | "accentInk" | "text" | "negative";
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, ...(selected === undefined ? {} : { selected }) }}
      hitSlop={4}
      style={({ pressed }) => [
        styles.button,
        selected && { backgroundColor: colors.accentWash },
        pressed && { backgroundColor: colors.active },
        disabled && { opacity: 0.45 },
        style,
      ]}
    >
      <Icon icon={icon} size={20} tone={selected ? "accentInk" : tone} />
      {badge ? (
        <View style={[styles.badge, { backgroundColor: colors.accent }]}>
          <Text variant="meta" tone="onAccent" style={styles.badgeText}>
            {badge > 99 ? "99+" : badge}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: touch.min, height: touch.min, alignItems: "center", justifyContent: "center", borderRadius: radius.control },
  badge: { position: "absolute", top: 4, right: 2, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, alignItems: "center", justifyContent: "center" },
  badgeText: { fontSize: 10, lineHeight: 12 },
});
