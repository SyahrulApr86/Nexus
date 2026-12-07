import { MenuView } from "@react-native-menu/menu";
import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { Check, Ellipsis } from "lucide-react-native";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import type { VaultSummary } from "@/api/types";
import { vaultsApi } from "@/api/vaults";
import { Button } from "@/components/button";
import { Icon } from "@/components/icon";
import { Section, SettingsRow } from "@/components/settings-row";
import { SettingsPage } from "@/components/settings-controls";
import { ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useVaults } from "@/data/hooks";
import { keys } from "@/data/keys";
import { useData } from "@/data/provider";
import { useActiveVault, vaultStore } from "@/data/vault-store";
import { confirm, notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { pickImportFiles, shareVaultExport } from "@/lib/vault-transfer";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

const notesLabel = (n: number) => `${n} ${n === 1 ? "note" : "notes"}`;

/** Manage vaults (the web's Manage vaults dialog and Settings → Vault): create, rename, delete, export, import. */
export default function ManageVaults() {
  const { colors, scheme } = useTheme();
  const { api } = useData();
  const qc = useQueryClient();
  const vaults = useVaults();
  const active = useActiveVault();
  const [busy, setBusy] = useState<"export" | "import" | null>(null);

  if (vaults.isPending) return <LoadingState label="Loading vaults" />;
  if (vaults.isError) return <ErrorState message={vaults.error.message} onRetry={() => void vaults.refetch()} />;

  const list = vaults.data;
  const current = list.find((v) => (active ? v.id === active : v.isDefault)) ?? list[0];
  const v = vaultsApi(api);

  const switchTo = (x: VaultSummary) => {
    haptic.tap();
    vaultStore.set(x.isDefault ? null : x.id);
  };

  const onAction = (x: VaultSummary, action: string) => {
    if (action === "switch") switchTo(x);
    else if (action === "rename") router.push({ pathname: "/settings/vault-name", params: { id: x.id, name: x.name } });
    else if (action === "delete") router.push({ pathname: "/settings/vault-delete", params: { id: x.id } });
  };

  const exportVault = async () => {
    if (!current) return;
    setBusy("export");
    try {
      await shareVaultExport(await v.exportRequest(current.id), current.name);
    } catch (e) {
      notify("Couldn’t export the vault", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const importNotes = async () => {
    if (!current) return;
    let files;
    try {
      files = await pickImportFiles();
    } catch (e) {
      return notify("Couldn’t import", (e as Error).message);
    }
    if (!files) return;
    setBusy("import");
    try {
      const plan = await v.importPlan(files, current.id);
      const replaced = (plan.conflicts?.length ?? 0) + (plan.attachmentConflicts?.length ?? 0);
      const total = plan.total ?? 0;
      const ok = await confirm({
        title: `Import into “${current.name}”?`,
        body:
          `${notesLabel(total)}${plan.attachments ? ` and ${plan.attachments} ${plan.attachments === 1 ? "attachment" : "attachments"}` : ""}.` +
          (replaced ? ` ${replaced} existing ${replaced === 1 ? "item has" : "items have"} the same path and will be replaced.` : " Nothing will be replaced."),
        confirm: replaced ? "Import and replace" : "Import",
        danger: replaced > 0,
      });
      if (!ok) return;
      const r = await v.importFiles(files, current.id);
      haptic.success();
      void qc.invalidateQueries({ queryKey: keys.vault(active) });
      void qc.invalidateQueries({ queryKey: keys.vaults() });
      const skipped = r.skipped?.length ?? 0;
      notify("Import finished", `${r.created} new, ${r.updated} updated.${skipped ? ` ${skipped} skipped.` : ""}`);
    } catch (e) {
      notify("Couldn’t import", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <SettingsPage>
      <Button label="New vault" variant="primary" onPress={() => router.push("/settings/vault-name")} />

      <Section title={`Your vaults · ${list.length}`} footer="Each vault has its own notes, folders, history and MCP tokens.">
        {list.map((x, i) => {
          const on = x.id === current?.id;
          const only = list.length === 1;
          return (
            <View key={x.id} style={[styles.row, i < list.length - 1 && { borderBottomColor: colors.rule, borderBottomWidth: StyleSheet.hairlineWidth }]}>
              <Pressable
                onPress={() => switchTo(x)}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${x.name}, ${notesLabel(x.notes)}${x.isDefault ? ", default" : ""}`}
                accessibilityHint={on ? undefined : "Switch to this vault"}
                style={({ pressed }) => [styles.main, pressed && { backgroundColor: colors.active }]}
              >
                <View style={styles.text}>
                  <Text variant="bodyMedium" numberOfLines={1}>
                    {x.name}
                  </Text>
                  <Text variant="meta" tone="fog" style={styles.tabular}>
                    {notesLabel(x.notes)}
                    {x.isDefault ? " · default" : ""}
                  </Text>
                </View>
                {on ? <Icon icon={Check} tone="accentInk" /> : null}
              </Pressable>
              <MenuView
                title={x.name}
                themeVariant={scheme}
                actions={[
                  ...(on ? [] : [{ id: "switch", title: "Switch to this vault" }]),
                  { id: "rename", title: "Rename", image: Platform.select({ ios: "pencil", default: undefined }) },
                  {
                    id: "delete",
                    title: only ? "Delete (your only vault)" : "Delete",
                    attributes: { destructive: true, disabled: only },
                    image: Platform.select({ ios: "trash", default: undefined }),
                  },
                ]}
                onPressAction={({ nativeEvent }) => onAction(x, nativeEvent.event)}
              >
                <Pressable accessibilityRole="button" accessibilityLabel={`Actions for ${x.name}`} hitSlop={6} style={styles.more}>
                  <Icon icon={Ellipsis} tone="slate" />
                </Pressable>
              </MenuView>
            </View>
          );
        })}
      </Section>

      <Section
        title={`Current vault · ${current?.name ?? ""}`}
        footer="Export is a .zip of plain .md files that opens in Obsidian. Import takes an Obsidian vault as a .zip, or .md and .canvas files; you confirm before anything is replaced."
      >
        <SettingsRow label={busy === "export" ? "Exporting…" : "Export as .zip"} onPress={busy ? undefined : () => void exportVault()} />
        <SettingsRow label={busy === "import" ? "Importing…" : "Import notes"} onPress={busy ? undefined : () => void importNotes()} last />
      </Section>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  main: { flex: 1, flexDirection: "row", alignItems: "center", gap: space[3], minHeight: touch.row, paddingLeft: space[4], paddingVertical: space[2] },
  text: { flex: 1, gap: 2 },
  more: { width: touch.min, height: touch.min, alignItems: "center", justifyContent: "center", marginRight: space[1] },
  tabular: { fontVariant: ["tabular-nums"] },
});
