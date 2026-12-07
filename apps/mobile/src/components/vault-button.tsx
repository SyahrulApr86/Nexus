import { router } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { useVaults } from "@/data/hooks";
import { useActiveVault } from "@/data/vault-store";
import { radius, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Text } from "./text";

/** The scope first (DESIGN.md, Shell): the vault's initial in a ruled tile; opens the vault switcher. */
export function VaultButton() {
  const { colors } = useTheme();
  const vaults = useVaults();
  const active = useActiveVault();
  const current = vaults.data?.find((v) => (active ? v.id === active : v.isDefault)) ?? vaults.data?.[0];
  const name = current?.name ?? "Vault";
  return (
    <Pressable
      onPress={() => router.push("/vaults")}
      accessibilityRole="button"
      accessibilityLabel={`Vault: ${name}`}
      accessibilityHint="Switch to another vault"
      hitSlop={6}
      style={styles.hit}
    >
      <View style={[styles.tile, { borderColor: colors.controlEdge, backgroundColor: colors.sheet }]}>
        <Text variant="label" tone="text">
          {name.trim().charAt(0).toUpperCase() || "V"}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hit: { minWidth: touch.min, minHeight: touch.min, justifyContent: "center" },
  tile: { width: 30, height: 30, borderRadius: radius.control, borderWidth: 1, alignItems: "center", justifyContent: "center" },
});
