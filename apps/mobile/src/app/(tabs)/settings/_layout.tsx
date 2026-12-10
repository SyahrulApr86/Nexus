import { Stack } from "expo-router";
import { Platform } from "react-native";
import { headerOptions } from "@/theme/navigation";
import { useTheme } from "@/theme/theme";

export default function SettingsStack() {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={headerOptions(colors)}>
      <Stack.Screen name="index" options={{ title: "Settings", headerLargeTitle: Platform.OS === "ios" }} />
      <Stack.Screen name="editor" options={{ title: "Editor and properties" }} />
      <Stack.Screen name="daily" options={{ title: "Daily notes" }} />
      <Stack.Screen name="files" options={{ title: "Files and links" }} />
      <Stack.Screen name="hotkeys" options={{ title: "Keyboard shortcuts" }} />
      <Stack.Screen name="ai" options={{ title: "AI assistant" }} />
      <Stack.Screen name="tokens" options={{ title: "MCP tokens" }} />
      <Stack.Screen name="token-new" options={{ title: "New token" }} />
      <Stack.Screen name="vaults" options={{ title: "Manage vaults" }} />
      <Stack.Screen name="vault-name" options={{ title: "New vault" }} />
      <Stack.Screen name="vault-delete" options={{ title: "Delete vault" }} />
    </Stack>
  );
}
