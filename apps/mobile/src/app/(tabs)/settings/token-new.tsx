import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { settingsApi, TOKEN_EXPIRY, type CreatedToken, type TokenScope } from "@/api/settings";
import { useAuth } from "@/auth/auth";
import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Section, SettingsRow } from "@/components/settings-row";
import { RadioRows, SettingsPage } from "@/components/settings-controls";
import { Text } from "@/components/text";
import { useVaults } from "@/data/hooks";
import { useData } from "@/data/provider";
import { useActiveVault } from "@/data/vault-store";
import { haptic } from "@/lib/haptics";
import { fonts, radius, space } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

const SCOPES: { id: TokenScope; label: string; hint: string }[] = [
  { id: "read", label: "Read only", hint: "Search and read" },
  { id: "write", label: "Read and write", hint: "Never delete" },
];

/**
 * Create an MCP token. The token is shown once, here, with Copy: the server keeps only its hash.
 * It lives in this screen's state and is gone when the screen closes.
 */
export default function NewTokenScreen() {
  const { colors } = useTheme();
  const { api } = useData();
  const { serverUrl } = useAuth();
  const qc = useQueryClient();
  const vaults = useVaults();
  const active = useActiveVault();
  const [name, setName] = useState("");
  const [scope, setScope] = useState<TokenScope>("read");
  const [vaultId, setVaultId] = useState<string | null>(null);
  const [expiry, setExpiry] = useState<number | null>(90);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const chosen = vaultId ?? vaults.data?.find((v) => (active ? v.id === active : v.isDefault))?.id ?? null;
  const endpoint = `${serverUrl}/api/mcp`;

  const create = useMutation({
    mutationFn: () => settingsApi(api).createToken({ name: name.trim(), scope, vaultId: chosen!, expiresInDays: expiry }),
    onSuccess: (t) => {
      haptic.success();
      setCreated(t);
      void qc.invalidateQueries({ queryKey: ["tokens"] });
    },
    onError: (e) => setError(e.message),
  });

  const copy = async (what: string, text: string) => {
    await Clipboard.setStringAsync(text);
    haptic.tap();
    setCopied(what);
  };

  if (created)
    return (
      <SettingsPage>
        <Text variant="heading" accessibilityRole="header">
          Copy your token now
        </Text>
        <Text tone="slate">It is shown only once. If you lose it, revoke it and create another.</Text>
        <View style={[styles.secret, { borderColor: colors.controlEdge, backgroundColor: colors.sheet }]}>
          <Text selectable style={styles.code} accessibilityLabel="Token">
            {created.token}
          </Text>
        </View>
        <Button label={copied === "token" ? "Copied" : "Copy token"} variant="primary" onPress={() => void copy("token", created.token)} />
        <Section title="MCP endpoint" footer="Point your client at this URL and send the token as a Bearer token.">
          <SettingsRow label="URL" value={endpoint.replace(/^https?:\/\//, "")} onPress={() => void copy("url", endpoint)} last />
        </Section>
        {copied ? (
          <Text variant="meta" tone="slate" accessibilityLiveRegion="polite">
            {copied === "token" ? "Token copied." : "URL copied."}
          </Text>
        ) : null}
        <Button label="Done" onPress={() => router.back()} />
      </SettingsPage>
    );

  return (
    <SettingsPage keyboard>
      <Field
        label="Name"
        value={name}
        onChangeText={(v) => {
          setName(v);
          setError(null);
        }}
        placeholder="e.g. Claude on my laptop"
        maxLength={80}
        autoFocus
        error={error}
      />
      <Section title="Access">
        <RadioRows options={SCOPES} value={scope} onChange={setScope} />
      </Section>
      <Section title="Vault" footer="A token works in this one vault only.">
        {(vaults.data ?? []).map((v, i, all) => (
          <SettingsRow key={v.id} label={v.name} role="radio" checked={chosen === v.id} onPress={() => setVaultId(v.id)} last={i === all.length - 1} />
        ))}
      </Section>
      <Section title="Expires">
        {TOKEN_EXPIRY.map((x, i) => (
          <SettingsRow key={x.label} label={x.label} role="radio" checked={expiry === x.days} onPress={() => setExpiry(x.days)} last={i === TOKEN_EXPIRY.length - 1} />
        ))}
      </Section>
      <Button
        label="Create token"
        variant="primary"
        busy={create.isPending}
        disabled={!chosen}
        onPress={() => (name.trim() ? create.mutate() : setError("Give the token a name"))}
      />
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  secret: { borderWidth: 1, borderRadius: radius.panel, padding: space[4] },
  code: { fontFamily: fonts.code, fontSize: 14, lineHeight: 20 },
});
