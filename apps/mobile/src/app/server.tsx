import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useAuth } from "@/auth/auth";
import { DEFAULT_SERVER, normalizeServerUrl } from "@/auth/server-url";
import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Text } from "@/components/text";
import { useData } from "@/data/provider";
import { confirmSignOut } from "@/data/sign-out";
import { space } from "@/theme/tokens";

/** Point the app at a self-hosted Nexus server. Signed in, switching signs out of the current one first. */
export default function ServerSheet() {
  const { serverUrl, setServerUrl, user, signOut } = useAuth();
  const { offline } = useData();
  const [value, setValue] = useState(serverUrl);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const r = normalizeServerUrl(value);
    if (!r.ok) return setError(r.error);
    if (r.url === serverUrl) return router.back();
    const apply = async () => {
      setBusy(true);
      try {
        // Probe first so a typo does not strand the user on a dead server.
        const res = await fetch(`${r.url}/api/auth/ok`).catch(() => null);
        if (!res || !res.ok) {
          setError("No Nexus server answered at that address.");
          return;
        }
        if (user) await signOut();
        setServerUrl(r.url);
        router.back();
      } finally {
        setBusy(false);
      }
    };
    if (!user) return apply();
    const plain = { title: "Switch server?", body: "You will be signed out of this server. Your notes stay on it.", confirm: "Switch" };
    if (await confirmSignOut(offline?.session ?? null, plain)) await apply();
  };

  return (
    <KeyboardAwareScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text tone="slate">Use your own Nexus server instead of the default one. Use https:// unless the server is on your own network.</Text>
      <Field
        label="Server address"
        value={value}
        onChangeText={(t) => {
          setValue(t);
          setError(null);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        textContentType="URL"
        returnKeyType="done"
        onSubmitEditing={save}
        error={error}
      />
      <View style={styles.actions}>
        <Button label="Use this server" variant="primary" onPress={save} busy={busy} />
        {value !== DEFAULT_SERVER ? <Button label="Reset to default" variant="text" onPress={() => setValue(DEFAULT_SERVER)} /> : null}
      </View>
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space[5], gap: space[4] },
  actions: { gap: space[2] },
});
