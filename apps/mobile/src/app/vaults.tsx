import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { Check } from "lucide-react-native";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { Icon } from "@/components/icon";
import { ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import type { VaultSummary } from "@/api/types";
import { useVaults } from "@/data/hooks";
import { useActiveVault, vaultStore } from "@/data/vault-store";
import { haptic } from "@/lib/haptics";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/** Vault switcher. Creating, renaming, deleting, export and import live in Settings → Manage vaults. */
export default function VaultsSheet() {
  const { colors } = useTheme();
  const vaults = useVaults();
  const active = useActiveVault();
  const qc = useQueryClient();

  if (vaults.isPending) return <LoadingState label="Loading vaults" />;
  if (vaults.isError) return <ErrorState message={vaults.error.message} onRetry={() => void vaults.refetch()} />;

  const isCurrent = (v: VaultSummary) => (active ? v.id === active : v.isDefault);
  const pick = (v: VaultSummary) => {
    haptic.tap();
    if (!isCurrent(v)) {
      vaultStore.set(v.isDefault ? null : v.id);
      void qc.invalidateQueries({ queryKey: ["vaults"] });
    }
    router.back();
  };

  return (
    <FlatList
      data={vaults.data}
      ListFooterComponent={
        <Pressable
          onPress={() => (router.back(), router.push("/settings/vaults"))}
          accessibilityRole="button"
          accessibilityLabel="Manage vaults"
          accessibilityHint="Create, rename, delete, export or import vaults"
          style={({ pressed }) => [styles.manage, pressed && { backgroundColor: colors.active }]}
        >
          <Text variant="bodyMedium" tone="accentInk">
            Manage vaults…
          </Text>
        </Pressable>
      }
      keyExtractor={(v) => v.id}
      contentContainerStyle={styles.list}
      renderItem={({ item }) => {
        const on = isCurrent(item);
        return (
          <Pressable
            onPress={() => pick(item)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={`${item.name}, ${item.notes} ${item.notes === 1 ? "note" : "notes"}`}
            style={({ pressed }) => [styles.row, { backgroundColor: pressed ? colors.active : "transparent", borderBottomColor: colors.rule }]}
          >
            {/* The one selection mark: a 1px accent line on the nearest edge. */}
            <View style={[styles.mark, { backgroundColor: on ? colors.accentLine : "transparent" }]} />
            <View style={[styles.tile, { borderColor: colors.controlEdge }]}>
              <Text variant="label">{item.name.trim().charAt(0).toUpperCase()}</Text>
            </View>
            <View style={styles.text}>
              <Text variant="bodyMedium" numberOfLines={1}>
                {item.name}
              </Text>
              <Text variant="meta" tone="fog" style={styles.tabular}>
                {item.notes} {item.notes === 1 ? "note" : "notes"}
                {item.isDefault ? " · default" : ""}
              </Text>
            </View>
            {on ? <Icon icon={Check} tone="accentInk" /> : null}
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  list: { paddingVertical: space[2] },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], minHeight: touch.row, paddingRight: space[4], borderBottomWidth: StyleSheet.hairlineWidth },
  mark: { width: 1, alignSelf: "stretch", marginRight: space[3] - 1 },
  tile: { width: 30, height: 30, borderRadius: 6, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  text: { flex: 1, paddingVertical: space[2] },
  tabular: { fontVariant: ["tabular-nums"] },
  manage: { minHeight: touch.row, justifyContent: "center", paddingHorizontal: space[4] },
});
