import { outgoingTargets } from "@nexus/core/links";
import { useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useNote, useTree } from "@/data/hooks";
import { openNotes } from "@/data/open-notes";
import { linkExists, useOpenLink } from "@/lib/open-link";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

type Row = { kind: "label"; key: string; title: string; count: number } | { kind: "text"; key: string; text: string } | { kind: "link"; key: string; target: string; exists: boolean };

/**
 * The web outgoing links panel: the notes this note links to, then the link targets no note has
 * yet ("Not created yet"); tapping one of those asks, then creates it.
 */
export default function OutgoingSheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const note = useNote(id);
  const tree = useTree();
  const openLink = useOpenLink();
  const names = useMemo(() => {
    const s = new Set<string>();
    for (const n of tree.data?.notes ?? []) {
      s.add(n.name.toLowerCase());
      s.add(n.path.toLowerCase());
    }
    return s;
  }, [tree.data]);
  const rows = useMemo<Row[]>(() => {
    if (!note.data) return [];
    const targets = outgoingTargets(openNotes.text(id) ?? note.data.content);
    const resolved = targets.filter((t) => linkExists(names, t));
    const missing = targets.filter((t) => !linkExists(names, t));
    const out: Row[] = [{ kind: "label", key: "l:links", title: "Links", count: resolved.length }];
    if (!resolved.length) out.push({ kind: "text", key: "t:none", text: "This note doesn’t link to other notes yet." });
    for (const t of resolved) out.push({ kind: "link", key: `r:${t}`, target: t, exists: true });
    if (missing.length) {
      out.push({ kind: "label", key: "l:missing", title: "Not created yet", count: missing.length });
      for (const t of missing) out.push({ kind: "link", key: `m:${t}`, target: t, exists: false });
    }
    return out;
  }, [note.data, id, names]);

  if (note.isPending) return <LoadingState />;
  if (note.isError) return <ErrorState message={note.error.message} onRetry={() => void note.refetch()} />;
  return <FlatList data={rows} keyExtractor={(r) => r.key} renderItem={({ item }) => <OutgoingRow row={item} onOpen={(t) => void openLink(t, { replace: true })} />} />;
}

function OutgoingRow({ row, onOpen }: { row: Row; onOpen: (target: string) => void }) {
  const { colors } = useTheme();
  if (row.kind === "label")
    return (
      <View style={styles.label} accessibilityRole="header">
        <Text variant="label" tone="slate">
          {row.title}
        </Text>
        <Text variant="meta" tone="fog" style={styles.tabular}>
          {row.count}
        </Text>
      </View>
    );
  if (row.kind === "text")
    return (
      <Text tone="fog" style={styles.empty}>
        {row.text}
      </Text>
    );
  return (
    <Pressable
      onPress={() => onOpen(row.target)}
      accessibilityRole="button"
      accessibilityLabel={row.exists ? row.target : `Create ${row.target}`}
      style={({ pressed }) => [styles.row, { borderBottomColor: colors.rule, backgroundColor: pressed ? colors.active : "transparent" }]}
    >
      <Text variant="bodyMedium" tone={row.exists ? "accentInk" : "fog"} numberOfLines={1}>
        {row.target}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  label: { flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: space[4], paddingTop: space[4], paddingBottom: space[2] },
  empty: { paddingHorizontal: space[4], paddingVertical: space[2], fontSize: 14, lineHeight: 20 },
  row: { paddingHorizontal: space[4], justifyContent: "center", minHeight: touch.row, borderBottomWidth: StyleSheet.hairlineWidth },
  tabular: { fontVariant: ["tabular-nums"] },
});
