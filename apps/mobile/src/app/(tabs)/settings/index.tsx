import Constants from "expo-constants";
import { router } from "expo-router";
import { ScrollView, StyleSheet, View } from "react-native";
import { useAuth } from "@/auth/auth";
import { Section, SettingsRow } from "@/components/settings-row";
import { useVaults } from "@/data/hooks";
import { usePreferences } from "@/data/preferences";
import { useData } from "@/data/provider";
import { confirmSignOut } from "@/data/sign-out";
import { useActiveVault } from "@/data/vault-store";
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
  const { offline } = useData();
  const vaults = useVaults();
  const prefs = usePreferences();
  const active = useActiveVault();
  const vault = vaults.data?.find((v) => (active ? v.id === active : v.isDefault));

  // The scroll view sits inside a plain view: as the screen's own root on iOS 26 it is laid out
  // under the navigation bar and hides the large title (the label is there, but not drawn).
  return (
    <View style={[styles.root, { backgroundColor: colors.frame }]}>
      <ScrollView contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic">
        <Section title="Account">
          <SettingsRow label="Name" value={user?.name} />
          <SettingsRow label="Email" value={user?.email} last />
        </Section>

        <Section title="Vault">
          <SettingsRow label="Current vault" value={vault?.name ?? "…"} onPress={() => router.push("/vaults")} />
          <SettingsRow label="Manage vaults" value="Create, export, import" onPress={() => router.push("/settings/vaults")} last />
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

        <Section title="Writing" footer="These follow your account, so the web app and your other devices use them too.">
          <SettingsRow label="Editor and properties" onPress={() => router.push("/settings/editor")} />
          <SettingsRow label="Daily notes" value={prefs.daily.folder || "Vault root"} onPress={() => router.push("/settings/daily")} />
          <SettingsRow
            label="Files and links"
            value={prefs.attachments.linkFormat === "wiki" ? "Wikilinks" : "Markdown"}
            onPress={() => router.push("/settings/files")}
          />
          <SettingsRow label="Keyboard shortcuts" value="Hardware keyboard" onPress={() => router.push("/settings/hotkeys")} last />
        </Section>

        <Section title="Assistant and integrations">
          <SettingsRow label="AI assistant" value="Your own key" onPress={() => router.push("/settings/ai")} />
          <SettingsRow label="MCP tokens" onPress={() => router.push("/settings/tokens")} last />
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
              const plain = { title: "Sign out?", body: "Notes stay on the server. You can sign in again any time.", confirm: "Sign out" };
              if (await confirmSignOut(offline?.session ?? null, plain)) await signOut();
            }}
          />
        </Section>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 }, content: { padding: space[4], gap: space[6], paddingBottom: space[12] } });
