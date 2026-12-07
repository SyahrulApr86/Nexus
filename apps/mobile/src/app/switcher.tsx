import { FlashList } from "@shopify/flash-list";
import { router, type Href } from "expo-router";
import {
  CalendarDays,
  Clock,
  CornerDownLeft,
  FilePlus,
  FileText,
  FolderPlus,
  Hash,
  KeyRound,
  Library,
  Search,
  Settings,
  Sparkles,
  Sun,
  type LucideIcon,
} from "lucide-react-native";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import type { NoteListItem } from "@/api/types";
import { Icon } from "@/components/icon";
import { Text } from "@/components/text";
import { useTree, useTreeActions } from "@/data/hooks";
import { notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { nameProblem } from "@/lib/names";
import { recents, useRecents } from "@/lib/recents";
import { matchScore, rankNotes } from "@/lib/switcher";
import { parentOf } from "@/lib/tree";
import { fonts, radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

type Command = { id: string; title: string; icon: LucideIcon; href: Href; keywords?: string };

/** The web palette's commands that make sense on a phone. */
const COMMANDS: Command[] = [
  { id: "new-note", title: "New note", icon: FilePlus, href: { pathname: "/name", params: { mode: "new-note" } }, keywords: "create add" },
  { id: "new-folder", title: "New folder", icon: FolderPlus, href: { pathname: "/name", params: { mode: "new-folder" } }, keywords: "create add" },
  { id: "today", title: "Open today’s daily note", icon: Sun, href: "/today", keywords: "daily journal" },
  { id: "calendar", title: "Open calendar", icon: CalendarDays, href: "/calendar", keywords: "daily date" },
  { id: "search", title: "Search notes", icon: Search, href: "/search", keywords: "find" },
  { id: "tags", title: "Browse tags", icon: Hash, href: "/search/tags", keywords: "tag" },
  { id: "vault", title: "Switch vault", icon: Library, href: "/vaults", keywords: "vaults" },
  { id: "vaults", title: "Manage vaults", icon: Library, href: "/settings/vaults", keywords: "create export import delete rename" },
  { id: "ai", title: "AI assistant settings", icon: Sparkles, href: "/settings/ai", keywords: "key model claude openai" },
  { id: "tokens", title: "MCP tokens", icon: KeyRound, href: "/settings/tokens", keywords: "integrations api" },
  { id: "settings", title: "Settings", icon: Settings, href: "/settings", keywords: "preferences" },
];

type Row =
  | { kind: "label"; id: string; title: string }
  | { kind: "note"; id: string; note: NoteListItem; recent?: boolean }
  | { kind: "command"; id: string; command: Command }
  | { kind: "create"; id: string; name: string };

/**
 * Quick switcher: type to jump to a note, or run a command. With nothing typed it lists recent
 * notes (the phone's tab groups) and the commands. A name that matches no note can be created.
 */
export default function SwitcherSheet() {
  const { colors } = useTheme();
  const tree = useTree();
  const actions = useTreeActions();
  const recentIds = useRecents();
  const [q, setQ] = useState("");

  const rows = useMemo<Row[]>(() => {
    const notes = tree.data?.notes ?? [];
    const byId = new Map(notes.map((n) => [n.id, n]));
    const query = q.trim();
    if (!query) {
      const recent = recentIds.map((id) => byId.get(id)).filter((n): n is NoteListItem => !!n).slice(0, 12);
      return [
        ...(recent.length ? [{ kind: "label" as const, id: "l:recent", title: "Recent" }] : []),
        ...recent.map((note) => ({ kind: "note" as const, id: `n:${note.id}`, note, recent: true })),
        { kind: "label", id: "l:commands", title: "Commands" },
        ...COMMANDS.map((command) => ({ kind: "command" as const, id: `c:${command.id}`, command })),
      ];
    }
    const found = rankNotes(notes, query, 40);
    const lower = query.toLowerCase();
    const commands = COMMANDS.filter(
      (c) => `${c.title} ${c.keywords ?? ""}`.toLowerCase().includes(lower) || (matchScore(c.title, query) ?? 0) >= 400,
    );
    const exact = notes.some((n) => n.name.toLowerCase() === query.toLowerCase());
    return [
      ...(found.length ? [{ kind: "label" as const, id: "l:notes", title: "Notes" }] : []),
      ...found.map((note) => ({ kind: "note" as const, id: `n:${note.id}`, note })),
      ...(!exact && !nameProblem(query) ? [{ kind: "create" as const, id: "create", name: query }] : []),
      ...(commands.length ? [{ kind: "label" as const, id: "l:commands", title: "Commands" }] : []),
      ...commands.map((command) => ({ kind: "command" as const, id: `c:${command.id}`, command })),
    ];
  }, [tree.data, recentIds, q]);

  const go = (href: Href) => {
    haptic.tap();
    router.dismiss();
    router.push(href);
  };

  const run = (r: Row) => {
    if (r.kind === "note") return go({ pathname: "/note/[id]", params: { id: r.note.id } });
    if (r.kind === "command") return go(r.command.href);
    if (r.kind === "create")
      actions.create.mutate(
        { path: r.name },
        {
          onSuccess: (n) => go({ pathname: "/note/[id]", params: { id: n.id } }),
          onError: (e) => notify("Couldn’t create the note", e.message),
        },
      );
  };

  const first = rows.find((r) => r.kind !== "label");

  return (
    <View style={[styles.root, { backgroundColor: colors.raised }]}>
      <View style={[styles.inputWrap, { borderColor: colors.controlEdge, backgroundColor: colors.sheet }]}>
        <Icon icon={Search} size={18} tone="fog" />
        <TextInput
          value={q}
          onChangeText={setQ}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="Jump to a note or run a command"
          placeholderTextColor={colors.fog}
          selectionColor={colors.accent}
          returnKeyType="go"
          onSubmitEditing={() => first && run(first)}
          accessibilityLabel="Jump to a note or run a command"
          maxFontSizeMultiplier={2}
          style={[styles.input, { color: colors.text }]}
        />
      </View>
      <FlashList
        data={rows}
        keyExtractor={(r) => r.id}
        getItemType={(r) => r.kind}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        renderItem={({ item: r }) => {
          if (r.kind === "label")
            return (
              <Text variant="label" tone="slate" accessibilityRole="header" style={styles.label}>
                {r.title}
              </Text>
            );
          const isFirst = q.trim() && r === first;
          const folder = r.kind === "note" ? parentOf(r.note.path) : "";
          const title = r.kind === "note" ? r.note.name : r.kind === "command" ? r.command.title : `Create “${r.name}”`;
          const icon = r.kind === "note" ? (r.recent ? Clock : FileText) : r.kind === "command" ? r.command.icon : FilePlus;
          return (
            <Pressable
              onPress={() => run(r)}
              onLongPress={r.kind === "note" && r.recent ? () => (haptic.tap(), recents.forget(r.note.id)) : undefined}
              accessibilityRole="button"
              accessibilityLabel={folder ? `${title}, in ${folder}` : title}
              accessibilityHint={r.kind === "note" && r.recent ? "Long press to remove from recent notes" : undefined}
              style={({ pressed }) => [styles.row, (pressed || isFirst) && { backgroundColor: colors.active }]}
            >
              <Icon icon={icon} size={18} tone={r.kind === "create" ? "accentInk" : "fog"} />
              <View style={styles.text}>
                <Text variant="bodyMedium" tone={r.kind === "create" ? "accentInk" : "text"} numberOfLines={1}>
                  {title}
                </Text>
                {folder ? (
                  <Text variant="meta" tone="fog" numberOfLines={1}>
                    {folder}
                  </Text>
                ) : null}
              </View>
              {isFirst ? <Icon icon={CornerDownLeft} size={16} tone="fog" /> : null}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <Text tone="slate" style={styles.empty}>
            Nothing matches.
          </Text>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  inputWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[2],
    margin: space[4],
    marginBottom: space[2],
    paddingHorizontal: space[3],
    borderWidth: 1,
    borderRadius: radius.control,
  },
  input: { flex: 1, minHeight: touch.min + 4, fontFamily: fonts.ui, fontSize: 16 },
  label: { paddingHorizontal: space[4], paddingTop: space[4], paddingBottom: space[1] },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], minHeight: touch.row, paddingHorizontal: space[4] },
  text: { flex: 1, paddingVertical: space[2] },
  empty: { padding: space[4], textAlign: "center" },
});
