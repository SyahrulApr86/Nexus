import { useMutation, useQueryClient } from "@tanstack/react-query";
import { VAULT_LIMITS } from "@nexus/core/api-types";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { vaultsApi } from "@/api/vaults";
import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { SettingsPage } from "@/components/settings-controls";
import { keys } from "@/data/keys";
import { useData } from "@/data/provider";
import { vaultStore } from "@/data/vault-store";
import { haptic } from "@/lib/haptics";

/** Name a new vault, or rename one. A new vault opens right away, as on the web. */
export default function VaultNameScreen() {
  const { id, name: current = "" } = useLocalSearchParams<{ id?: string; name?: string }>();
  const { api } = useData();
  const qc = useQueryClient();
  const [name, setName] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const renaming = !!id;

  const save = useMutation({
    mutationFn: () => (renaming ? vaultsApi(api).rename(id!, name.trim()) : vaultsApi(api).create(name.trim())),
    onSuccess: (v) => {
      haptic.success();
      void qc.invalidateQueries({ queryKey: keys.vaults() });
      if (!renaming) vaultStore.set(v.id);
      router.back();
    },
    onError: (e) => setError(e.message),
  });

  const submit = () => {
    const n = name.trim();
    if (!n) return setError("Give the vault a name.");
    if (n.length > VAULT_LIMITS.name) return setError(`A vault name has at most ${VAULT_LIMITS.name} characters.`);
    if (renaming && n === current) return router.back();
    save.mutate();
  };

  return (
    <SettingsPage keyboard>
      <Stack.Screen options={{ title: renaming ? `Rename “${current}”` : "New vault" }} />
      <Field
        label="Vault name"
        value={name}
        onChangeText={(v) => {
          setName(v);
          setError(null);
        }}
        autoFocus
        selectTextOnFocus={renaming}
        returnKeyType="done"
        onSubmitEditing={submit}
        error={error}
      />
      <Button label={renaming ? "Rename" : "Create vault"} variant="primary" onPress={submit} busy={save.isPending} />
    </SettingsPage>
  );
}
