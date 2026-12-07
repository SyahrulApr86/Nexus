import { Redirect } from "expo-router";
import { ScrollView, StyleSheet, View } from "react-native";
import { Text } from "@/components/text";
import { runCoreSelfCheck } from "@/lib/core-self-check";
import { space } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/** Development builds only: runs the @nexus/core regex checks on this device's engine. */
export default function DevChecks() {
  const { colors } = useTheme();
  if (!__DEV__) return <Redirect href="/" />;
  const results = runCoreSelfCheck();
  const engine = (globalThis as { HermesInternal?: unknown }).HermesInternal ? "Hermes" : "not Hermes";
  return (
    <ScrollView style={{ backgroundColor: colors.frame }} contentContainerStyle={styles.content}>
      <Text variant="heading" testID="engine">Engine: {engine}</Text>
      {results.map((r) => (
        <View key={r.name} style={styles.row}>
          <Text tone={r.ok ? "accentInk" : "negative"} testID={`check-${r.name}`}>
            {r.ok ? "ok" : "FAIL"} {r.name}
          </Text>
          <Text variant="meta" tone="fog">{r.got}</Text>
        </View>
      ))}
      <Text testID="summary">{results.every((r) => r.ok) ? "all passed" : "some failed"}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({ content: { padding: space[5], gap: space[3] }, row: { gap: 2 } });
