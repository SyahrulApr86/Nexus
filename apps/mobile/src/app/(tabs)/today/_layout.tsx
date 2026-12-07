import { Stack } from "expo-router";
import { headerOptions } from "@/theme/navigation";
import { useTheme } from "@/theme/theme";

export default function TodayStack() {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={headerOptions(colors)}>
      <Stack.Screen name="index" options={{ title: "Today" }} />
    </Stack>
  );
}
