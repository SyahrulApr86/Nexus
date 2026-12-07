import { router, Stack } from "expo-router";
import { CalendarDays } from "lucide-react-native";
import { Pressable, StyleSheet } from "react-native";
import { Icon } from "@/components/icon";
import { touch } from "@/theme/tokens";
import { headerOptions } from "@/theme/navigation";
import { useTheme } from "@/theme/theme";

function CalendarButton() {
  return (
    <Pressable
      onPress={() => router.push("/calendar")}
      accessibilityRole="button"
      accessibilityLabel="Calendar"
      accessibilityHint="Open the daily note for another day"
      hitSlop={8}
      style={styles.button}
    >
      <Icon icon={CalendarDays} size={22} tone="accentInk" />
    </Pressable>
  );
}

export default function TodayStack() {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={headerOptions(colors)}>
      {/* The note editor owns the right side of the header (its menu); the calendar sits on the left. */}
      <Stack.Screen name="index" options={{ title: "Today", headerLeft: () => <CalendarButton /> }} />
    </Stack>
  );
}

const styles = StyleSheet.create({ button: { minWidth: touch.min, minHeight: touch.min, justifyContent: "center" } });
