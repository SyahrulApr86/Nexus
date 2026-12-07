import { applyTemplate, renderTemplate, templatesIn } from "@nexus/core/templates";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { FileText, LayoutTemplate } from "lucide-react-native";
import { useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, TextInput, View } from "react-native";
import type { NoteListItem } from "@/api/types";
import { Icon } from "@/components/icon";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useTree } from "@/data/hooks";
import { useNoteEdit } from "@/data/note-edit";
import { usePreferences } from "@/data/preferences";
import { useData } from "@/data/provider";
import { notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { fonts, radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

type Params = { mode: "insert" | "new"; id?: string; name?: string; folder?: string };

/** Subsequence fuzzy match, as the web template picker ranks: lower is better, null is no match. */
function fuzzy(query: string, text: string): number | null {
  const q = query.toLowerCase().trim();
  const t = text.toLowerCase();
  if (!q) return 0;
  const direct = t.indexOf(q);
  if (direct !== -1) return direct;
  let ti = 0;
  let gaps = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found === -1) return null;
    gaps += found - ti;
    ti = found + 1;
  }
  return 100 + gaps;
}

/**
 * The notes in the template folder. "insert": the chosen template goes into the open note (at
 * the end, as the web reading view does; an empty note becomes the template; frontmatter merges).
 * "new": it becomes a new note, named next.
 */
export default function TemplatePicker() {
  const { mode, id, name = "", folder = "" } = useLocalSearchParams<Params>();
  const { colors } = useTheme();
  const { repo } = useData();
  const tree = useTree();
  const edit = useNoteEdit();
  // Template folder and date/time formats follow the user across devices (synced preferences).
  const prefs = usePreferences().templates;
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const list = useMemo(() => {
    const all = templatesIn(tree.data?.notes ?? [], prefs.folder);
    return all
      .map((n) => ({ n, score: fuzzy(q, n.path.slice(prefs.folder.length + 1)) }))
      .filter((x): x is { n: NoteListItem; score: number } => x.score !== null)
      .sort((a, b) => a.score - b.score)
      .map((x) => x.n);
  }, [tree.data, prefs.folder, q]);

  const choose = async (t: NoteListItem) => {
    if (busy) return;
    if (mode === "new") {
      router.replace({ pathname: "/name", params: { mode: "new-note", folder, template: t.id } });
      return;
    }
    if (!id) return;
    setBusy(t.id);
    try {
      const tpl = await repo.note(t.id);
      const rendered = renderTemplate(tpl.content, { title: name, now: new Date(), dateFormat: prefs.dateFormat, timeFormat: prefs.timeFormat });
      await edit(id, (text) => applyTemplate(text, rendered, text.length).text);
      haptic.success();
      router.back();
    } catch (e) {
      notify("Couldn’t insert the template", e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(null);
    }
  };

  const title = mode === "new" ? "New from template" : "Insert template";
  if (tree.isPending) return (<><Stack.Screen options={{ title }} /><LoadingState label="Loading templates" /></>);
  if (tree.isError) return (<><Stack.Screen options={{ title }} /><ErrorState message={tree.error.message} onRetry={() => void tree.refetch()} /></>);

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ title }} />
      <View style={styles.searchWrap}>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Find a template"
          placeholderTextColor={colors.fog}
          selectionColor={colors.accent}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          accessibilityLabel="Find a template"
          maxFontSizeMultiplier={2}
          style={[styles.search, { color: colors.text, backgroundColor: colors.sheet, borderColor: colors.controlEdge }]}
        />
      </View>
      <FlatList
        data={list}
        keyExtractor={(n) => n.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={list.length ? undefined : styles.fill}
        ListEmptyComponent={
          q ? (
            <EmptyState icon={FileText} title="No matching templates" />
          ) : (
            <EmptyState
              icon={LayoutTemplate}
              title="No templates yet"
              body={`Notes in the “${prefs.folder}” folder are templates. Use {{title}}, {{date}} and {{time}} in them to fill in the note's name and the current date.`}
            />
          )
        }
        renderItem={({ item }) => {
          const label = item.path.slice(prefs.folder.length + 1);
          return (
            <Pressable
              onPress={() => void choose(item)}
              disabled={!!busy}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ busy: busy === item.id }}
              style={({ pressed }) => [styles.row, { borderBottomColor: colors.rule, backgroundColor: pressed ? colors.active : "transparent", opacity: busy && busy !== item.id ? 0.55 : 1 }]}
            >
              <Icon icon={FileText} size={18} tone="slate" />
              <Text variant="bodyMedium" numberOfLines={1} style={styles.flex}>
                {label}
              </Text>
              {busy === item.id ? (
                <Text variant="meta" tone="fog">
                  Inserting…
                </Text>
              ) : null}
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  fill: { flexGrow: 1 },
  flex: { flex: 1 },
  searchWrap: { padding: space[4], paddingBottom: space[2] },
  search: { minHeight: touch.min, borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space[3], fontFamily: fonts.ui, fontSize: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], paddingHorizontal: space[4], minHeight: touch.row, borderBottomWidth: StyleSheet.hairlineWidth },
});
