import { rowsOf, stats } from "@nexus/core/diff";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { ChevronLeft, History } from "lucide-react-native";
import { useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError } from "@/api/client";
import { historyApi, type RevisionReason, type RevisionSummary } from "@/api/history";
import { useNoteCache } from "@/data/hooks";
import { keys } from "@/data/keys";
import { openNotes } from "@/data/open-notes";
import { useData } from "@/data/provider";
import { notify } from "@/lib/confirm";
import { fullDate, relativeDate } from "@/lib/dates";
import { haptic } from "@/lib/haptics";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Button } from "./button";
import { DiffLine } from "./diff-line";
import { Icon } from "./icon";
import { EmptyState, ErrorState, LoadingState } from "./states";
import { Text } from "./text";

/** The web history dialog's words for why a version was kept. */
const REASON: Record<RevisionReason, string> = {
  autosave: "Edited",
  rename: "Before rename",
  restore: "Before restore",
  import: "Before import",
};

const lines = (n: number) => `${n} ${n === 1 ? "line" : "lines"}`;

const errorText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "That didn’t work. Try again.");

/**
 * Version history of one note: the kept versions, newest first; pick one to see how it differs
 * from the note now and put it back whole or one change at a time. The text a restore replaces is
 * kept as a version too (server side), so nothing here loses writing.
 */
export function HistorySheet({ noteId, noteName }: { noteId: string; noteName: string }) {
  const { api, vault } = useData();
  const h = useMemo(() => historyApi(api), [api]);
  const list = useQuery({ queryKey: keys.history(vault, noteId), queryFn: () => h.list(noteId), staleTime: 0 });
  const [selected, setSelected] = useState<RevisionSummary | null>(null);

  if (selected) return <RevisionDiff noteId={noteId} noteName={noteName} revision={selected} onBack={() => setSelected(null)} />;
  if (list.isPending) return <LoadingState label="Loading versions" />;
  if (list.isError) return <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />;
  return (
    <FlatList
      data={list.data}
      keyExtractor={(r) => r.id}
      contentContainerStyle={list.data.length ? undefined : styles.fill}
      ListEmptyComponent={
        <EmptyState
          icon={History}
          title="No earlier versions yet"
          body="Nexus keeps a version when you come back to edit a note after five minutes, and before every import or restore. Versions are kept for 30 days."
        />
      }
      renderItem={({ item }) => <VersionRow revision={item} onPress={() => setSelected(item)} />}
    />
  );
}

function VersionRow({ revision: r, onPress }: { revision: RevisionSummary; onPress: () => void }) {
  const { colors } = useTheme();
  const when = fullDate(r.createdAt);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${REASON[r.reason] ?? "Version"}, ${when}`}
      accessibilityHint="Shows how this version differs from the note now"
      style={({ pressed }) => [styles.row, { borderBottomColor: colors.rule, backgroundColor: pressed ? colors.active : "transparent" }]}
    >
      <View style={styles.rowHead}>
        <Text variant="bodyMedium">{relativeDate(r.createdAt)}</Text>
        <Text variant="meta" tone="fog" style={styles.tabular}>
          {REASON[r.reason] ?? r.reason} · {when}
        </Text>
      </View>
      {r.preview ? (
        <Text tone="slate" numberOfLines={2} style={styles.preview}>
          {r.preview}
        </Text>
      ) : null}
    </Pressable>
  );
}

function RevisionDiff({ noteId, noteName, revision, onBack }: { noteId: string; noteName: string; revision: RevisionSummary; onBack: () => void }) {
  const { api, vault } = useData();
  const { colors } = useTheme();
  const qc = useQueryClient();
  const cache = useNoteCache();
  const h = useMemo(() => historyApi(api), [api]);
  const [busy, setBusy] = useState<number | "all" | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const full = useQuery({ queryKey: keys.revision(vault, noteId, revision.id), queryFn: () => h.get(noteId, revision.id), staleTime: Infinity });
  // The note as the server has it now is the right-hand side (history lives on the server; the
  // device copy may hold queued edits). Pending typing is saved first so the diff and the
  // restore's base version are the server's latest.
  const current = useQuery({
    queryKey: [...keys.history(vault, noteId), "current"],
    queryFn: async () => {
      await openNotes.get(noteId)?.saveNow();
      return api.get(noteId);
    },
    staleTime: 0,
  });

  const rows = useMemo(() => (full.data && current.data ? rowsOf(full.data.content, current.data.content) : null), [full.data, current.data]);
  const totals = useMemo(() => (rows ? stats(rows) : null), [rows]);
  const hunkStarts = useMemo(() => {
    const s = new Set<number>();
    const seen = new Set<number>();
    rows?.forEach((r, i) => {
      if ((r.kind === "del" || r.kind === "add") && !seen.has(r.hunk)) {
        seen.add(r.hunk);
        s.add(i);
      }
    });
    return s;
  }, [rows]);

  const restore = async (hunk: number | null) => {
    if (!current.data || busy !== null) return;
    setBusy(hunk ?? "all");
    setStatus(null);
    try {
      const session = openNotes.get(noteId);
      await session?.saveNow();
      // Edits waiting in the offline outbox would be overwritten by the server's restore.
      if (session?.state === "queued") throw new Error("This note has edits waiting to sync. Restore once they have been sent.");
      await h.restore(noteId, revision.id, { baseUpdatedAt: current.data.updatedAt, ...(hunk === null ? {} : { hunks: [hunk] }) });
      haptic.success();
      // The open editor takes the restored text through its session at once (as a live event
      // would); the device copy and the cache follow from the server's note.
      const fresh = await api.get(noteId);
      openNotes.get(noteId)?.remote(fresh);
      void cache.invalidate(noteId);
      void qc.invalidateQueries({ queryKey: keys.history(vault, noteId) });
      if (hunk === null) {
        notify("Version restored", `“${noteName}” is back to the version from ${fullDate(revision.createdAt)}. The text it replaced is kept as a version.`);
        router.back();
        return;
      }
      await current.refetch();
      setStatus(`Change ${hunk + 1} restored. The text it replaced is kept as a version.`);
    } catch (e) {
      haptic.warning();
      setStatus(errorText(e));
      if (e instanceof ApiError && e.status === 409) void current.refetch();
    } finally {
      setBusy(null);
    }
  };

  const header = (
    <View style={[styles.diffHead, { borderBottomColor: colors.hairline }]}>
      <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="All versions" hitSlop={8} style={styles.back}>
        <Icon icon={ChevronLeft} size={20} tone="accentInk" />
        <Text variant="label" tone="accentInk">
          All versions
        </Text>
      </Pressable>
      <Text variant="bodyMedium">
        {REASON[revision.reason] ?? "Version"} · {fullDate(revision.createdAt)}
      </Text>
      {totals ? (
        <Text variant="meta" tone="fog" style={styles.tabular}>
          {totals.changes === 0 ? "Same as the note now" : `${totals.changes} ${totals.changes === 1 ? "change" : "changes"}: ${lines(totals.removed)} only in this version, ${lines(totals.added)} only in the note now`}
        </Text>
      ) : null}
      <View style={styles.keys}>
        <Key color={colors.highlight} label="This version" />
        <Key color={colors.accentWash} label="The note now" />
      </View>
      {status ? (
        <Text variant="meta" tone="slate" accessibilityLiveRegion="polite">
          {status}
        </Text>
      ) : null}
    </View>
  );

  if (full.isError || current.isError)
    return (
      <View style={styles.flex}>
        {header}
        <ErrorState
          message={(full.error ?? current.error)?.message ?? "Couldn’t load this version."}
          onRetry={() => {
            void full.refetch();
            void current.refetch();
          }}
        />
      </View>
    );
  if (!rows) return (<View style={styles.flex}>{header}<LoadingState label="Loading this version" /></View>);

  return (
    <SafeAreaView edges={["bottom"]} style={styles.flex}>
      <FlatList
        data={rows}
        ListHeaderComponent={header}
        keyExtractor={(_, i) => String(i)}
        ListEmptyComponent={<Text tone="slate" style={styles.same}>This version matches the note as it is now.</Text>}
        renderItem={({ item, index }) => (
          <View>
            {hunkStarts.has(index) && "hunk" in item ? (
              <Pressable
                onPress={() => void restore(item.hunk)}
                disabled={busy !== null}
                accessibilityRole="button"
                accessibilityLabel={`Restore change ${item.hunk + 1}`}
                accessibilityHint="Puts this part back the way it was in this version"
                style={[styles.hunkBar, { borderTopColor: colors.hairline }]}
              >
                <Text variant="label" tone="accentInk">
                  {busy === item.hunk ? "Restoring…" : "Restore this change"}
                </Text>
              </Pressable>
            ) : null}
            <DiffLine row={item} oldLabel="This version" newLabel="The note now" />
          </View>
        )}
        contentContainerStyle={styles.list}
      />
      {totals && totals.changes > 0 ? (
        <View style={[styles.actions, { borderTopColor: colors.hairline, backgroundColor: colors.raised }]}>
          <Button label={busy === "all" ? "Restoring…" : "Restore this version"} variant="primary" busy={busy === "all"} disabled={busy !== null} onPress={() => void restore(null)} />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function Key({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.key}>
      <View style={[styles.swatch, { backgroundColor: color }]} />
      <Text variant="meta" tone="slate">
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  fill: { flexGrow: 1 },
  row: { paddingHorizontal: space[4], paddingVertical: space[3], gap: space[1], minHeight: touch.row, borderBottomWidth: StyleSheet.hairlineWidth },
  rowHead: { gap: 2 },
  preview: { fontSize: 14, lineHeight: 20 },
  tabular: { fontVariant: ["tabular-nums"] },
  diffHead: { padding: space[4], gap: space[2], borderBottomWidth: StyleSheet.hairlineWidth },
  back: { flexDirection: "row", alignItems: "center", gap: space[1], minHeight: touch.min, alignSelf: "flex-start", marginLeft: -space[1] },
  keys: { flexDirection: "row", gap: space[4] },
  key: { flexDirection: "row", alignItems: "center", gap: space[2] },
  swatch: { width: 12, height: 12, borderRadius: 2 },
  list: { paddingBottom: space[4] },
  same: { padding: space[4] },
  hunkBar: { minHeight: touch.min, justifyContent: "center", paddingHorizontal: space[4], borderTopWidth: StyleSheet.hairlineWidth, marginTop: space[2] },
  actions: { padding: space[4], borderTopWidth: StyleSheet.hairlineWidth },
});
