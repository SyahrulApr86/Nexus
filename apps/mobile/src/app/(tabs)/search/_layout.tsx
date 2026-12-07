import { Stack } from "expo-router";
import { Platform } from "react-native";
import { headerOptions } from "@/theme/navigation";
import { useTheme } from "@/theme/theme";

export default function SearchStack() {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={headerOptions(colors)}>
      <Stack.Screen name="index" options={{ title: "Search", headerLargeTitle: Platform.OS === "ios" }} />
      <Stack.Screen name="tags" options={{ title: "Tags" }} />
      <Stack.Screen name="tag" options={{ title: "" }} />
    </Stack>
  );
}
