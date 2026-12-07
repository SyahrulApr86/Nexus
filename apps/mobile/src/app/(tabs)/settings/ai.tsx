import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { AI_PRESETS, isCommandCode, sameOrigin, settingsApi, type AiModel, type AiProvider, type AiSettingsInput } from "@/api/settings";
import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Section, SettingsRow } from "@/components/settings-row";
import { RadioRows, SettingsPage, SwitchRow } from "@/components/settings-controls";
import { ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useData } from "@/data/provider";
import { confirm, notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { radius, space } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

const FORMATS: { id: AiProvider; label: string }[] = [
  { id: "anthropic", label: "Anthropic-compatible" },
  { id: "openai", label: "OpenAI-compatible" },
];

const nf = new Intl.NumberFormat("en");
type Draft = Omit<AiSettingsInput, "apiKey"> & { apiKey: string };
const DEFAULT: Draft = { provider: "anthropic", baseUrl: AI_PRESETS[0].baseUrl, model: "", apiKey: "", zdr: false, dailyRequests: 200, dailyTokens: 2_000_000 };

/**
 * The assistant's settings, bring your own key (the web's Settings → AI). The key is typed here and
 * sent once to the server, which stores it encrypted; the phone never keeps it, and the server only
 * ever answers with its last four characters.
 */
export default function AiSettingsScreen() {
  const { colors } = useTheme();
  const { api } = useData();
  const qc = useQueryClient();
  const s = settingsApi(api);
  const query = useQuery({ queryKey: ["ai-settings"], queryFn: s.ai });
  const saved = query.data?.settings ?? null;
  const [draft, setDraft] = useState<Draft>(DEFAULT);
  const [models, setModels] = useState<AiModel[]>([]);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!saved) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the form starts from what the server has
    setDraft((d) => ({ ...d, ...saved, apiKey: "" }));
  }, [saved]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setStatus(null);
  };
  const keyKept = !!saved?.hasKey && sameOrigin(saved.baseUrl, draft.baseUrl);
  const presetId = AI_PRESETS.find((p) => p.provider === draft.provider && p.baseUrl === draft.baseUrl)?.id ?? "";

  const test = useMutation({
    mutationFn: () => s.models({ provider: draft.provider, baseUrl: draft.baseUrl, apiKey: draft.apiKey || undefined, zdr: draft.zdr }),
    onSuccess: (r) => {
      setModels(r.models);
      setStatus(r.models.length ? `Connected. ${r.models.length} models available.` : "Connected. The provider listed no models.");
      haptic.success();
    },
    onError: (e) => setStatus(e.message),
  });

  const save = useMutation({
    mutationFn: () => {
      const { apiKey, ...rest } = draft;
      return s.saveAi({ ...rest, model: rest.model.trim(), ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) });
    },
    onSuccess: (r) => {
      haptic.success();
      setDraft((d) => ({ ...d, apiKey: "", baseUrl: r.settings.baseUrl }));
      setStatus("Saved.");
      void qc.invalidateQueries({ queryKey: ["ai-settings"] });
    },
    onError: (e) => setStatus(e.message),
  });

  const removeKey = async () => {
    if (!(await confirm({ title: "Remove the API key?", body: "The assistant stops working until you add a key again.", confirm: "Remove key", danger: true })))
      return;
    try {
      await s.removeAiKey();
      void qc.invalidateQueries({ queryKey: ["ai-settings"] });
      setStatus("Key removed.");
    } catch (e) {
      notify("Couldn’t remove the key", (e as Error).message);
    }
  };

  if (query.isPending) return <LoadingState label="Loading assistant settings" />;
  if (query.isError) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;

  const keyHint = saved?.keyUnreadable
    ? "Your saved key can’t be read any more (the server’s secret changed). Paste it again."
    : saved?.hasKey && !keyKept
      ? "The base URL points at another host, so the saved key won’t be used there. Paste a key for it."
      : "Sent only to the base URL above, from your Nexus server.";

  return (
    <SettingsPage keyboard>
      <Text tone="slate" style={styles.intro}>
        The assistant uses your own API key, billed to your provider account. Nexus has no key of its own. Your key is stored encrypted on
        your server and is never shown again after you save it.
      </Text>

      <Section title="Provider">
        {AI_PRESETS.map((p, i) => (
          <SettingsRow
            key={p.id}
            label={p.label}
            role="radio"
            checked={presetId === p.id}
            onPress={() => {
              setDraft((d) => ({ ...d, provider: p.provider, baseUrl: p.baseUrl, zdr: isCommandCode(p.baseUrl) }));
              setModels([]);
              setStatus(null);
            }}
            last={i === AI_PRESETS.length - 1}
          />
        ))}
      </Section>

      <Section title="API format">
        <RadioRows options={FORMATS} value={draft.provider} onChange={(v) => set("provider", v)} />
      </Section>

      <View style={styles.fields}>
        <Field
          label="Base URL"
          value={draft.baseUrl}
          onChangeText={(v) => {
            set("baseUrl", v);
            setModels([]);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <Field
          label="API key"
          value={draft.apiKey}
          onChangeText={(v) => set("apiKey", v)}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="password"
          autoComplete="off"
          importantForAutofill="no"
          placeholder={keyKept ? `Saved key ••••${saved?.keyLast4 ?? ""} (leave empty to keep it)` : "Paste your key"}
        />
        <Text variant="meta" tone="fog">
          {keyHint}
        </Text>
        {saved?.hasKey ? <Button label="Remove key" variant="danger" onPress={() => void removeKey()} /> : null}

        <Field
          label="Model"
          value={draft.model}
          onChangeText={(v) => set("model", v)}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="e.g. claude-opus-5-5"
        />
        {models.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} accessibilityLabel="Available models">
            {models.map((m) => {
              const on = draft.model === m.id;
              return (
                <Pressable
                  key={m.id}
                  onPress={() => set("model", m.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={m.name || m.id}
                  style={[styles.chip, { borderColor: on ? colors.accentLine : colors.controlEdge, backgroundColor: on ? colors.accentWash : "transparent" }]}
                >
                  <Text variant="label" tone={on ? "accentInk" : "text"}>
                    {m.name || m.id}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
        <Button
          label={test.isPending ? "Testing…" : "Test connection"}
          onPress={() => test.mutate()}
          busy={test.isPending}
          disabled={!draft.apiKey && !keyKept}
          accessibilityHint="Checks the key and loads the models you can pick from"
        />
      </View>

      <Section title="Privacy">
        <SwitchRow
          label="Zero data retention"
          hint="Sends x-cmd-zdr: 1. Command Code then routes only to providers that keep nothing, or refuses. Others ignore it."
          value={draft.zdr}
          onChange={(v) => set("zdr", v)}
          last
        />
      </Section>

      <View style={styles.fields}>
        <Field
          label="Requests per day"
          value={String(draft.dailyRequests)}
          onChangeText={(v) => set("dailyRequests", Math.max(1, Math.min(10_000, Number(v.replace(/\D/g, "")) || 1)))}
          keyboardType="number-pad"
        />
        <Field
          label="Tokens per day"
          value={String(draft.dailyTokens)}
          onChangeText={(v) => set("dailyTokens", Math.min(100_000_000, Number(v.replace(/\D/g, "")) || 0))}
          onEndEditing={() => set("dailyTokens", Math.max(1_000, draft.dailyTokens))}
          keyboardType="number-pad"
        />
        {query.data?.usage ? (
          <Text variant="meta" tone="fog" style={styles.tabular}>
            Used today: {nf.format(query.data.usage.requests)} requests, {nf.format(query.data.usage.tokens)} tokens.
          </Text>
        ) : null}
        <Button label={save.isPending ? "Saving…" : "Save"} variant="primary" onPress={() => save.mutate()} busy={save.isPending} />
        {status ? (
          <Text variant="meta" tone={save.isError || test.isError ? "negative" : "slate"} accessibilityLiveRegion="polite" accessibilityRole="alert">
            {status}
          </Text>
        ) : null}
      </View>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  intro: { paddingHorizontal: space[1] },
  fields: { gap: space[3] },
  chips: { gap: space[2], paddingVertical: space[1] },
  chip: { borderWidth: 1, borderRadius: radius.panel, paddingHorizontal: space[3], paddingVertical: space[2] },
  tabular: { fontVariant: ["tabular-nums"] },
});
