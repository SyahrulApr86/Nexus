import type { LucideIcon } from "lucide-react-native";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { space } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Button } from "./button";
import { Icon } from "./icon";
import { Text } from "./text";

/** Centered placeholder for an empty list: what is missing and the one action that fixes it. */
export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: LucideIcon;
  title: string;
  body?: string;
  action?: { label: string; onPress: () => void };
}) {
  return (
    <View style={styles.wrap} accessibilityRole="summary">
      <Icon icon={icon} size={28} tone="fog" />
      <Text variant="heading" style={styles.center}>
        {title}
      </Text>
      {body ? (
        <Text tone="slate" style={styles.center}>
          {body}
        </Text>
      ) : null}
      {action ? (
        <View style={styles.action}>
          <Button label={action.label} onPress={action.onPress} />
        </View>
      ) : null}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={styles.wrap} accessibilityRole="alert">
      <Text variant="heading" style={styles.center}>
        Couldn’t load this
      </Text>
      <Text tone="slate" style={styles.center}>
        {message}
      </Text>
      {onRetry ? (
        <View style={styles.action}>
          <Button label="Try again" onPress={onRetry} />
        </View>
      ) : null}
    </View>
  );
}

export function LoadingState({ label = "Loading" }: { label?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.wrap} accessible accessibilityLabel={label} accessibilityRole="progressbar">
      <ActivityIndicator color={colors.slate} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: space[8], gap: space[2] },
  center: { textAlign: "center", maxWidth: 320 },
  action: { marginTop: space[3] },
});
