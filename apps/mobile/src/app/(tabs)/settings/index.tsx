import Constants from "expo-constants";
import { router } from "expo-router";
import { ScrollView, StyleSheet } from "react-native";
import { useAuth } from "@/auth/auth";
import { Section, SettingsRow } from "@/components/settings-row";
import { useVaults } from "@/data/hooks";
import { useActiveVault } from "@/data/vault-store";
import { confirm } from "@/lib/confirm";
import { space } from "@/theme/tokens";
import { useTheme, type ThemeChoice } from "@/theme/theme";

const THEMES: { id: ThemeChoice; label: string }[] = [
  { id: "system", label: "Match system" },
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
];

export default function SettingsScreen() {
  const { colors, choice, setChoice } = useTheme();
  const { user, serverUrl, signOut } = useAuth();
  const vaults = useVaults();
  const active = useActiveVault();
  const vault = vaults.data?.find((v) => (active ? v.id === active : v.isDefault));

  return (
    <ScrollView
      style={{ backgroundColor: colors.frame }}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Section title="Account">
        <SettingsRow label="Name" value={user?.name} />
        <SettingsRow label="Email" value={user?.email} last />
      </Section>

      <Section title="Vault">
        <SettingsRow label="Current vault" value={vault?.name ?? "…"} onPress={() => router.push("/vaults")} last />
      </Section>

      <Section title="Appearance">
        {THEMES.map((t, i) => (
          <SettingsRow
            key={t.id}
            label={t.label}
            role="radio"
            checked={choice === t.id}
            onPress={() => setChoice(t.id)}
            last={i === THEMES.length - 1}
          />
        ))}
      </Section>

      <Section title="Server" footer="Notes are stored on this server. Point the app at your own Nexus to self-host.">
        <SettingsRow label="Address" value={serverUrl.replace(/^https:\/\//, "")} onPress={() => router.push("/server")} last />
      </Section>

      <Section title="About">
        <SettingsRow label="Version" value={Constants.expoConfig?.version ?? "dev"} last={!__DEV__} />
        {__DEV__ ? <SettingsRow label="Core self-check" onPress={() => router.push("/dev-checks")} last /> : null}
      </Section>

      <Section title="Session">
        <SettingsRow
          label="Sign out"
          danger
          last
          onPress={async () => {
            if (await confirm({ title: "Sign out?", body: "Notes stay on the server. You can sign in again any time.", confirm: "Sign out", danger: true }))
              await signOut();
          }}
        />
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({ content: { padding: space[4], gap: space[6], paddingBottom: space[12] } });
