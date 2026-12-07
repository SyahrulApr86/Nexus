import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Text } from "./text";

type Props = {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "text" | "danger";
  busy?: boolean;
  disabled?: boolean;
  accessibilityHint?: string;
};

/** DESIGN.md buttons: primary = blue fill with navy label (one per screen), secondary = control edge, text = blue ink. */
export function Button({ label, onPress, variant = "secondary", busy, disabled, accessibilityHint }: Props) {
  const { colors } = useTheme();
  const off = disabled || busy;
  const fill = variant === "primary" ? colors.accent : "transparent";
  const edge = variant === "secondary" ? colors.controlEdge : variant === "danger" ? colors.negative : "transparent";
  const tone = variant === "primary" ? "onAccent" : variant === "text" ? "accentInk" : variant === "danger" ? "negative" : "text";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: fill, borderColor: edge, opacity: off ? 0.55 : 1 },
        pressed && { backgroundColor: variant === "primary" ? colors.accentInk : colors.hover },
      ]}
    >
      <View style={styles.row}>
        {busy ? <ActivityIndicator size="small" color={variant === "primary" ? colors.onAccent : colors.slate} /> : null}
        <Text variant="bodyMedium" tone={tone}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: touch.min,
    paddingHorizontal: space[4],
    borderRadius: radius.panel,
    borderWidth: StyleSheet.hairlineWidth * 2,
    alignItems: "center",
    justifyContent: "center",
  },
  row: { flexDirection: "row", alignItems: "center", gap: space[2] },
});
