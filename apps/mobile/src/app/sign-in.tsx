import { router } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "@/auth/auth";
import { Button } from "@/components/button";
import { Field, type FieldRef } from "@/components/field";
import { Text } from "@/components/text";
import { haptic } from "@/lib/haptics";
import { space } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/**
 * Sign in only: accounts are created on the web while sign-up is open on the server
 * (NEXUS_ALLOW_SIGNUP), the same as the web app.
 */
export default function SignIn() {
  const { colors } = useTheme();
  const { signIn, serverUrl } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<FieldRef>(null);

  const submit = async () => {
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setBusy(true);
    setError(null);
    const r = await signIn(email.trim(), password);
    setBusy(false);
    if (r.error) {
      haptic.warning();
      setError(r.error);
    }
  };

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.frame }]}>
      <KeyboardAwareScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        bottomOffset={space[6]}
      >
        <View style={styles.mark} accessible accessibilityRole="header" accessibilityLabel="Nexus">
          <Text variant="code" tone="accentInk" style={styles.brackets}>
            [[ ]]
          </Text>
          <Text variant="display">Nexus</Text>
        </View>
        <Text tone="slate" style={styles.lede}>
          Sign in to open your vault.
        </Text>

        <View style={styles.form}>
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="username"
            returnKeyType="next"
            onSubmitEditing={() => passwordRef.current?.focus()}
          />
          <Field
            ref={passwordRef}
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={submit}
            error={error}
          />
          <Button label="Sign in" variant="primary" onPress={submit} busy={busy} />
        </View>

        <View style={[styles.server, { borderTopColor: colors.hairline }]}>
          <Text variant="meta" tone="fog">
            Server
          </Text>
          <View style={styles.serverRow}>
            <Text tone="slate" numberOfLines={1} style={styles.serverUrl}>
              {serverUrl.replace(/^https:\/\//, "")}
            </Text>
            <Button label="Change" variant="text" onPress={() => router.push("/server")} accessibilityHint="Use a self-hosted Nexus server" />
          </View>
        </View>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { flexGrow: 1, justifyContent: "center", padding: space[6], gap: space[3], maxWidth: 480, width: "100%", alignSelf: "center" },
  mark: { gap: space[1] },
  brackets: { fontSize: 16, letterSpacing: 2 },
  lede: { marginBottom: space[4] },
  form: { gap: space[4] },
  server: { marginTop: space[8], paddingTop: space[4], borderTopWidth: StyleSheet.hairlineWidth, gap: space[1] },
  serverRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space[3] },
  serverUrl: { flex: 1 },
});
