import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, Share, StyleSheet, View } from "react-native";
import { ApiError } from "@/api/client";
import { sharesApi, type ShareLink } from "@/api/shares";
import { Button } from "@/components/button";
import { ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { keys } from "@/data/keys";
import { useData } from "@/data/provider";
import { confirm } from "@/lib/confirm";
import { fullDate } from "@/lib/dates";
import { haptic } from "@/lib/haptics";
import { radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/** The web share dialog's expiry choices. */
const EXPIRY = [
  { label: "Never", days: null },
  { label: "1 day", days: 1 },
  { label: "7 days", days: 7 },
  { label: "30 days", days: 30 },
] as const;

const errorText = (e: unknown) =>
  e instanceof ApiError ? (e.status >= 500 ? "Nexus couldn’t finish that. Try again in a moment." : e.message) : "That didn’t work. Try again.";

/**
 * Public read-only links to a note: create one (with an expiry), hand it to the OS share sheet or
 * copy it, and revoke links. The URL exists only in the create answer (the server keeps a hash),
 * so it is offered right away and then only shown until the sheet closes.
 */
export default function ShareSheet() {
  const { id, name = "" } = useLocalSearchParams<{ id: string; name?: string }>();
  const { api, vault } = useData();
  const { colors } = useTheme();
  const qc = useQueryClient();
  const s = useMemo(() => sharesApi(api), [api]);
  const key = keys.shares(vault, id);
  const links = useQuery({ queryKey: key, queryFn: () => s.list(id), staleTime: 0 });
  const [days, setDays] = useState<number | null>(null);
  const [created, setCreated] = useState<(ShareLink & { url: string }) | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => s.create(id, days),
    onSuccess: async (link) => {
      haptic.success();
      setCreated(link);
      qc.setQueryData<ShareLink[]>(key, (l = []) => [{ id: link.id, noteId: link.noteId, createdAt: link.createdAt, expiresAt: link.expiresAt }, ...l]);
      setStatus("Link created. Share or copy it now: it is shown only once.");
      await shareUrl(link.url);
    },
    onError: (e) => setStatus(errorText(e)),
  });
  const revoke = useMutation({
    mutationFn: (linkId: string) => s.revoke(linkId),
    onSuccess: (_d, linkId) => {
      haptic.success();
      qc.setQueryData<ShareLink[]>(key, (l = []) => l.filter((x) => x.id !== linkId));
      if (created?.id === linkId) setCreated(null);
      setStatus("Link revoked. It no longer opens the note.");
    },
    onError: (e) => setStatus(errorText(e)),
  });

  const shareUrl = async (url: string) => {
    try {
      await Share.share({ url, message: url, title: name ? `“${name}” on Nexus` : "A note on Nexus" });
    } catch {
      // Dismissed or unavailable: the link stays on screen with its Copy button.
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text tone="slate">Anyone with the link can read this note, without signing in. Notes it links to stay private.</Text>

      <View style={styles.group}>
        <Text variant="label" tone="slate" nativeID="expiry-label">
          Link expires
        </Text>
        <View style={[styles.segments, { borderColor: colors.controlEdge }]} accessibilityRole="radiogroup" accessibilityLabelledBy="expiry-label">
          {EXPIRY.map((x, i) => {
            const on = days === x.days;
            return (
              <Pressable
                key={x.label}
                onPress={() => setDays(x.days)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                accessibilityLabel={x.days ? `In ${x.label}` : "Never"}
                style={[styles.segment, i > 0 && { borderLeftColor: colors.controlEdge, borderLeftWidth: StyleSheet.hairlineWidth }, on && { backgroundColor: colors.accentWash }]}
              >
                <Text variant="label" tone={on ? "accentInk" : "text"}>
                  {x.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Button label={create.isPending ? "Creating link…" : "Create link"} variant="primary" busy={create.isPending} onPress={() => create.mutate()} />
      </View>

      {created ? (
        <View style={[styles.created, { backgroundColor: colors.sheet, borderColor: colors.mist }]}>
          <Text variant="code" selectable numberOfLines={3} style={styles.url}>
            {created.url}
          </Text>
          <View style={styles.row}>
            <View style={styles.flex}>
              <Button label="Share…" onPress={() => void shareUrl(created.url)} />
            </View>
            <View style={styles.flex}>
              <Button
                label="Copy"
                variant="text"
                onPress={async () => {
                  await Clipboard.setStringAsync(created.url);
                  haptic.tap();
                  setStatus("Link copied.");
                }}
              />
            </View>
          </View>
        </View>
      ) : null}

      {status ? (
        <Text variant="meta" tone="slate" accessibilityLiveRegion="polite">
          {status}
        </Text>
      ) : null}

      <View style={styles.group}>
        <Text variant="label" tone="slate">
          Active links
        </Text>
        {links.isPending ? (
          <LoadingState label="Loading links" />
        ) : links.isError ? (
          <ErrorState message={links.error.message} onRetry={() => void links.refetch()} />
        ) : links.data.length === 0 ? (
          <Text tone="fog">No active links. This note is private.</Text>
        ) : (
          links.data.map((l) => (
            <View key={l.id} style={[styles.link, { borderBottomColor: colors.rule }]}>
              <View style={styles.flex}>
                <Text style={styles.tabular}>
                  Created {fullDate(l.createdAt)}
                  {l.id === created?.id ? <Text tone="slate"> · new</Text> : null}
                </Text>
                <Text variant="meta" tone="fog" style={styles.tabular}>
                  {l.expiresAt ? `Expires ${fullDate(l.expiresAt)}` : "Never expires"}
                </Text>
              </View>
              <Button
                label={revoke.isPending && revoke.variables === l.id ? "Revoking…" : "Revoke"}
                variant="danger"
                disabled={revoke.isPending}
                onPress={async () => {
                  haptic.warning();
                  if (await confirm({ title: "Revoke this link?", body: "Anyone who has it can no longer open the note.", confirm: "Revoke link", danger: true }))
                    revoke.mutate(l.id);
                }}
              />
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space[5], gap: space[5] },
  group: { gap: space[3] },
  segments: { flexDirection: "row", borderWidth: 1, borderRadius: radius.control, overflow: "hidden" },
  segment: { flex: 1, minHeight: touch.min, alignItems: "center", justifyContent: "center", paddingHorizontal: space[1] },
  created: { padding: space[4], gap: space[3], borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth },
  url: { fontSize: 13, lineHeight: 19 },
  row: { flexDirection: "row", gap: space[2] },
  flex: { flex: 1 },
  link: { flexDirection: "row", alignItems: "center", gap: space[3], paddingVertical: space[3], borderBottomWidth: StyleSheet.hairlineWidth },
  tabular: { fontVariant: ["tabular-nums"] },
});
