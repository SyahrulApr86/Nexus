import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { KeyRound } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { settingsApi, type ApiToken } from "@/api/settings";
import { Button } from "@/components/button";
import { Section } from "@/components/settings-row";
import { SettingsPage } from "@/components/settings-controls";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useData } from "@/data/provider";
import { confirm, notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

const when = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" });
const date = (iso: string | null) => (iso ? when.format(new Date(iso)) : null);

/** Personal tokens for the MCP endpoint (the web's Settings → Integrations): list and revoke. */
export default function TokensScreen() {
  const { colors } = useTheme();
  const { api } = useData();
  const qc = useQueryClient();
  const s = settingsApi(api);
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: s.tokens });
  const revoke = useMutation({
    mutationFn: (t: ApiToken) => s.revokeToken(t.id),
    onSuccess: () => {
      haptic.success();
      void qc.invalidateQueries({ queryKey: ["tokens"] });
    },
    onError: (e) => notify("Couldn’t revoke the token", e.message),
  });

  const ask = async (t: ApiToken) => {
    haptic.warning();
    if (await confirm({ title: `Revoke “${t.name}”?`, body: "Clients using it can no longer connect. This can’t be undone.", confirm: "Revoke", danger: true }))
      revoke.mutate(t);
  };

  if (tokens.isPending) return <LoadingState label="Loading tokens" />;
  if (tokens.isError) return <ErrorState message={tokens.error.message} onRetry={() => void tokens.refetch()} />;

  return (
    <SettingsPage>
      <Text tone="slate" style={styles.intro}>
        A token lets an AI client (Claude, Cursor, …) read and, if allowed, write notes in one vault through MCP. Notes can never be deleted
        through MCP. Keep tokens private and revoke the ones you stop using.
      </Text>
      <Button label="New token" variant="primary" onPress={() => router.push("/settings/token-new")} />

      {tokens.data.length ? (
        <Section title={`Active tokens · ${tokens.data.length}`}>
          {tokens.data.map((t, i) => (
            <View
              key={t.id}
              style={[styles.row, i < tokens.data.length - 1 && { borderBottomColor: colors.rule, borderBottomWidth: StyleSheet.hairlineWidth }]}
            >
              <View style={styles.text} accessible accessibilityLabel={describe(t)}>
                <Text variant="bodyMedium" numberOfLines={1}>
                  {t.name}
                </Text>
                <Text variant="meta" tone="fog">
                  {t.vaultName} · {t.scope === "write" ? "Read and write" : "Read only"}
                </Text>
                <Text variant="meta" tone="fog" style={styles.mono}>
                  {t.prefix}… · {t.lastUsedAt ? `used ${date(t.lastUsedAt)}` : "never used"} · {t.expiresAt ? `expires ${date(t.expiresAt)}` : "no expiry"}
                </Text>
              </View>
              <Button label="Revoke" variant="danger" onPress={() => void ask(t)} busy={revoke.isPending && revoke.variables?.id === t.id} />
            </View>
          ))}
        </Section>
      ) : (
        <EmptyState icon={KeyRound} title="No tokens yet" body="Create one to connect an AI client to your notes." />
      )}
    </SettingsPage>
  );
}

function describe(t: ApiToken) {
  return `${t.name}. ${t.vaultName}, ${t.scope === "write" ? "read and write" : "read only"}. ${
    t.lastUsedAt ? `Last used ${date(t.lastUsedAt)}` : "Never used"
  }. ${t.expiresAt ? `Expires ${date(t.expiresAt)}` : "No expiry"}.`;
}

const styles = StyleSheet.create({
  intro: { paddingHorizontal: space[1] },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], minHeight: touch.row, padding: space[4] },
  text: { flex: 1, gap: 2 },
  mono: { fontVariant: ["tabular-nums"] },
});
