import { Stack } from "expo-router";
import { Platform } from "react-native";
import { headerOptions } from "@/theme/navigation";
import { useTheme } from "@/theme/theme";

export default function NotesStack() {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={headerOptions(colors)}>
      <Stack.Screen name="index" options={{ title: "Notes", headerLargeTitle: Platform.OS === "ios" }} />
      <Stack.Screen name="folder" options={{ title: "" }} />
    </Stack>
  );
}
