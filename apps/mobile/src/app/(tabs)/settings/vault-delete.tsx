import { useMutation, useQueryClient } from "@tanstack/react-query";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { vaultsApi } from "@/api/vaults";
import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { SettingsPage } from "@/components/settings-controls";
import { ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useVaults } from "@/data/hooks";
import { keys } from "@/data/keys";
import { useData } from "@/data/provider";
import { useActiveVault, vaultStore } from "@/data/vault-store";
import { haptic } from "@/lib/haptics";

const notesLabel = (n: number) => `${n} ${n === 1 ? "note" : "notes"}`;

/** Delete a vault: type its name to confirm, the web's confirmation, word for word. */
export default function DeleteVaultScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useData();
  const qc = useQueryClient();
  const vaults = useVaults();
  const active = useActiveVault();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);

  const vault = vaults.data?.find((v) => v.id === id);
  const isCurrent = !!vault && (active ? vault.id === active : vault.isDefault);
  const fallback = vaults.data?.find((v) => v.id !== id && v.isDefault) ?? vaults.data?.find((v) => v.id !== id);

  const remove = useMutation({
    mutationFn: () => vaultsApi(api).remove(id, typed),
    onSuccess: () => {
      haptic.success();
      // The open vault is gone: switch to the fallback before anything reads it again.
      if (isCurrent) vaultStore.set(fallback && !fallback.isDefault ? fallback.id : null);
      qc.removeQueries({ queryKey: keys.vault(id) });
      void qc.invalidateQueries({ queryKey: keys.vaults() });
      router.back();
    },
    onError: (e) => setError(e.message),
  });

  if (vaults.isPending) return <LoadingState label="Loading vault" />;
  if (!vault) return <ErrorState message="This vault is gone." />;

  const submit = () => {
    if (typed !== vault.name) {
      haptic.warning();
      return setError(typed.trim() ? "That doesn’t match the vault’s name. Type it exactly, including capitals." : "Type the vault’s name to confirm.");
    }
    remove.mutate();
  };

  return (
    <SettingsPage keyboard>
      <Stack.Screen options={{ title: `Delete “${vault.name}”?` }} />
      <Text tone="slate">
        This permanently deletes the vault and everything in it: {notesLabel(vault.notes)}, their folders, version history, bookmarks and
        public links. This can’t be undone.{isCurrent && fallback ? ` You’ll be taken to “${fallback.name}”.` : ""}
      </Text>
      <Field
        label={`Type ${vault.name} to confirm`}
        value={typed}
        onChangeText={(v) => {
          setTyped(v);
          setError(null);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={submit}
        error={error}
      />
      <Button label={remove.isPending ? "Deleting…" : "Delete vault"} variant="danger" onPress={submit} busy={remove.isPending} />
    </SettingsPage>
  );
}
