import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { ChevronDown, ChevronRight } from "lucide-react-native";
import { useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { linksApi, type Mention } from "@/api/links";
import { Icon } from "@/components/icon";
import { ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useNote } from "@/data/hooks";
import { keys } from "@/data/keys";
import { useData } from "@/data/provider";
import { notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

type Row =
  | { kind: "label"; key: string; title: string; count?: number; toggle?: boolean }
  | { kind: "note"; key: string; id: string; name: string; context: string | null }
  | { kind: "mention"; key: string; mention: Mention }
  | { kind: "note-text"; key: string; text: string };

/**
 * The web backlinks panel: notes linking here (with the line that holds the link), then unlinked
 * mentions, notes that name this one without linking it, each with a Link button that turns the
 * mention into a [[link]] on the server. Unlinked mentions are fetched when that section is opened.
 */
export default function BacklinksSheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api, vault } = useData();
  const qc = useQueryClient();
  const note = useNote(id);
  const l = useMemo(() => linksApi(api), [api]);
  const [unlinkedOpen, setUnlinkedOpen] = useState(false);
  const [linking, setLinking] = useState<string | null>(null);
  const mentions = useQuery({
    queryKey: [...keys.vault(vault), "mentions", id],
    queryFn: () => l.mentions(id),
    enabled: unlinkedOpen && !!id,
    staleTime: 0,
  });

  const rows = useMemo<Row[]>(() => {
    if (!note.data) return [];
    const n = note.data;
    const out: Row[] = [{ kind: "label", key: "l:linked", title: "Linked mentions", count: n.backlinks.length }];
    if (!n.backlinks.length) out.push({ kind: "note-text", key: "t:linked", text: `No notes link here yet. Type [[${n.name}]] in another note.` });
    for (const b of n.backlinks) out.push({ kind: "note", key: `b:${b.id}`, id: b.id, name: b.name, context: b.context });
    out.push({ kind: "label", key: "l:unlinked", title: "Unlinked mentions", count: unlinkedOpen ? mentions.data?.length : undefined, toggle: true });
    if (unlinkedOpen) {
      if (mentions.isPending) out.push({ kind: "note-text", key: "t:loading", text: "Looking for mentions…" });
      else if (mentions.isError) out.push({ kind: "note-text", key: "t:error", text: `Couldn’t look for mentions. ${mentions.error.message}` });
      else if (!mentions.data.length) out.push({ kind: "note-text", key: "t:none", text: `No other note mentions “${n.name}” without linking it.` });
      else for (const m of mentions.data) out.push({ kind: "mention", key: `m:${m.id}`, mention: m });
    }
    return out;
  }, [note.data, unlinkedOpen, mentions.isPending, mentions.isError, mentions.error, mentions.data]);

  if (note.isPending) return <LoadingState />;
  if (note.isError) return <ErrorState message={note.error.message} onRetry={() => void note.refetch()} />;

  const open = (noteId: string) => {
    router.back();
    router.push({ pathname: "/note/[id]", params: { id: noteId } });
  };
  const link = async (m: Mention) => {
    setLinking(m.id);
    try {
      await l.linkMention(id, m.id);
      haptic.success();
      // The mention is a link now: this note's backlinks and the other note's text both changed.
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.note(vault, id) }),
        qc.invalidateQueries({ queryKey: keys.note(vault, m.id) }),
        mentions.refetch(),
      ]);
    } catch (e) {
      notify("Couldn’t link that mention", e instanceof Error ? e.message : undefined);
    } finally {
      setLinking(null);
    }
  };

  return (
    <FlatList
      data={rows}
      keyExtractor={(r) => r.key}
      renderItem={({ item }) => {
        if (item.kind === "label")
          return item.toggle ? (
            <SectionToggle title={item.title} count={item.count} open={unlinkedOpen} onPress={() => setUnlinkedOpen((o) => !o)} />
          ) : (
            <SectionLabel title={item.title} count={item.count} />
          );
        if (item.kind === "note-text")
          return (
            <Text tone="fog" style={styles.empty}>
              {item.text}
            </Text>
          );
        if (item.kind === "note") return <LinkRow name={item.name} context={item.context} onPress={() => open(item.id)} />;
        return <MentionRow mention={item.mention} busy={linking === item.mention.id} onOpen={() => open(item.mention.id)} onLink={() => void link(item.mention)} />;
      }}
    />
  );
}

function SectionLabel({ title, count }: { title: string; count?: number }) {
  return (
    <View style={styles.label} accessibilityRole="header">
      <Text variant="label" tone="slate">
        {title}
      </Text>
      {count !== undefined ? (
        <Text variant="meta" tone="fog" style={styles.tabular}>
          {count}
        </Text>
      ) : null}
    </View>
  );
}

function SectionToggle({ title, count, open, onPress }: { title: string; count?: number; open: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={title}
      style={({ pressed }) => [styles.label, styles.toggle, { borderTopColor: colors.hairline, backgroundColor: pressed ? colors.active : "transparent" }]}
    >
      <Icon icon={open ? ChevronDown : ChevronRight} size={16} tone="slate" />
      <Text variant="label" tone="slate">
        {title}
      </Text>
      {count !== undefined ? (
        <Text variant="meta" tone="fog" style={styles.tabular}>
          {count}
        </Text>
      ) : null}
    </Pressable>
  );
}

function LinkRow({ name, context, onPress }: { name: string; context: string | null; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}${context ? `: ${context}` : ""}`}
      style={({ pressed }) => [styles.row, { borderBottomColor: colors.rule, backgroundColor: pressed ? colors.active : "transparent" }]}
    >
      <Text variant="bodyMedium" numberOfLines={1}>
        {name}
      </Text>
      {context ? (
        <Text tone="slate" numberOfLines={2} style={styles.context}>
          {context}
        </Text>
      ) : null}
    </Pressable>
  );
}

function MentionRow({ mention, busy, onOpen, onLink }: { mention: Mention; busy: boolean; onOpen: () => void; onLink: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.mention, { borderBottomColor: colors.rule }]}>
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`${mention.name}: ${mention.context}`}
        style={({ pressed }) => [styles.mentionText, { backgroundColor: pressed ? colors.active : "transparent" }]}
      >
        <Text variant="bodyMedium" numberOfLines={1}>
          {mention.name}
        </Text>
        <Text tone="slate" numberOfLines={2} style={styles.context}>
          {mention.context}
        </Text>
      </Pressable>
      <Pressable
        onPress={onLink}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={`Link mention in ${mention.name}`}
        accessibilityState={{ disabled: busy, busy }}
        style={({ pressed }) => [styles.linkButton, { borderColor: colors.controlEdge, backgroundColor: pressed ? colors.hover : "transparent", opacity: busy ? 0.55 : 1 }]}
      >
        <Text variant="label" tone="accentInk">
          {busy ? "Linking…" : "Link"}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: space[4], paddingTop: space[4], paddingBottom: space[2] },
  toggle: { minHeight: touch.min, paddingTop: space[3], marginTop: space[2], borderTopWidth: StyleSheet.hairlineWidth },
  empty: { paddingHorizontal: space[4], paddingVertical: space[2], fontSize: 14, lineHeight: 20 },
  row: { paddingHorizontal: space[4], paddingVertical: space[3], gap: space[1], minHeight: touch.row, borderBottomWidth: StyleSheet.hairlineWidth },
  mention: { flexDirection: "row", alignItems: "center", gap: space[2], paddingRight: space[4], borderBottomWidth: StyleSheet.hairlineWidth },
  mentionText: { flex: 1, paddingLeft: space[4], paddingVertical: space[3], gap: space[1], minHeight: touch.row },
  linkButton: { minHeight: touch.min - 4, minWidth: 64, paddingHorizontal: space[3], borderWidth: 1, borderRadius: radius.control, alignItems: "center", justifyContent: "center" },
  context: { fontSize: 14, lineHeight: 20 },
  tabular: { fontVariant: ["tabular-nums"] },
});
