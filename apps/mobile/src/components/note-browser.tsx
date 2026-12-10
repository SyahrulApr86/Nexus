import { MenuView } from "@react-native-menu/menu";
import { emptyCanvas, serializeCanvas } from "@nexus/core/canvas"; // visual track
import { FlashList } from "@shopify/flash-list";
import { router, Stack } from "expo-router";
import { Command, FilePlus, FolderOpen, MessageCircle, Plus, Waypoints } from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import { Platform, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useTree, useTreeActions } from "@/data/hooks";
import { confirm, notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { baseName, folderEntries, type FolderEntry } from "@/lib/tree";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { BookmarksSection } from "./bookmarks-section";
import { EntryRow, type EntryAction } from "./entry-row";
import { IconButton } from "./icon-button"; // visual track
import { Icon } from "./icon";
import { EmptyState, ErrorState, LoadingState } from "./states";
import { Text } from "./text";
import { SyncBanner } from "./sync-banner";
import { VaultButton } from "./vault-button";

const keyOf = (e: FolderEntry) => (e.kind === "folder" ? `d:${e.path}` : `n:${e.note.id}`);
const typeOf = (e: FolderEntry) => e.kind;

/** One folder of the vault ("" is the root): subfolders, then notes. */
export function NoteBrowser({ folder }: { folder: string }) {
  const { colors, scheme } = useTheme();
  const tree = useTree();
  const actions = useTreeActions();
  const [refreshing, setRefreshing] = useState(false);

  const entries = useMemo(() => (tree.data ? folderEntries(tree.data, folder) : []), [tree.data, folder]);
  const title = folder ? baseName(folder) : "Notes";

  const onAction = useCallback(
    async (entry: FolderEntry, action: EntryAction) => {
      if (action === "open") {
        if (entry.kind === "folder") router.push({ pathname: "/notes/folder", params: { path: entry.path } });
        else router.push({ pathname: "/note/[id]", params: { id: entry.note.id } });
        return;
      }
      if (action === "rename") {
        router.push(
          entry.kind === "folder"
            ? { pathname: "/name", params: { mode: "rename-folder", path: entry.path } }
            : { pathname: "/name", params: { mode: "rename-note", id: entry.note.id, path: entry.note.path } },
        );
        return;
      }
      if (action === "move") {
        router.push(
          entry.kind === "folder"
            ? { pathname: "/move", params: { kind: "folder", path: entry.path } }
            : { pathname: "/move", params: { kind: "note", id: entry.note.id, path: entry.note.path } },
        );
        return;
      }
      // delete
      haptic.warning();
      if (entry.kind === "folder") {
        const n = entry.noteCount;
        const ok = await confirm({
          title: `Delete folder “${entry.name}”?`,
          body: n ? `${n} ${n === 1 ? "note" : "notes"} inside it will be deleted too.` : "The folder is empty.",
          confirm: "Delete folder",
          danger: true,
        });
        if (ok) actions.rmdir.mutate(entry.path, { onError: (e) => notify("Couldn’t delete the folder", e.message) });
      } else {
        const ok = await confirm({ title: `Delete “${entry.note.name}”?`, confirm: "Delete note", danger: true });
        if (ok) actions.remove.mutate(entry.note.id, { onError: (e) => notify("Couldn’t delete the note", e.message) });
      }
    },
    [actions.remove, actions.rmdir],
  );

  const refresh = async () => {
    setRefreshing(true);
    await tree.refetch();
    setRefreshing(false);
  };

  const newMenu = (
    <MenuView
      title="New"
      themeVariant={scheme}
      actions={[
        { id: "note", title: "New note", image: Platform.select({ ios: "square.and.pencil", default: undefined }) },
        { id: "template", title: "New from template", image: Platform.select({ ios: "doc.on.doc", default: undefined }) },
        { id: "folder", title: "New folder", image: Platform.select({ ios: "folder.badge.plus", default: undefined }) },
        // visual track: an empty canvas, named by the server ("Untitled.canvas", "Untitled 1.canvas"…), as on the web
        { id: "canvas", title: "New canvas", image: Platform.select({ ios: "rectangle.3.group", default: undefined }) },
      ]}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "canvas")
          return actions.create.mutate(
            { path: folder ? `${folder}/Untitled.canvas` : "Untitled.canvas", content: serializeCanvas(emptyCanvas()) },
            {
              onSuccess: (c) => {
                haptic.success();
                router.push({ pathname: "/canvas/[id]", params: { id: c.id } });
              },
              onError: (e) => notify("Couldn’t create the canvas", e.message),
            },
          );
        if (nativeEvent.event === "template") return router.push({ pathname: "/templates", params: { mode: "new", folder } });
        router.push({ pathname: "/name", params: { mode: nativeEvent.event === "folder" ? "new-folder" : "new-note", folder } });
      }}
    >
      <Pressable accessibilityRole="button" accessibilityLabel="New note or folder" hitSlop={8} style={styles.headerButton}>
        <Icon icon={Plus} size={22} tone="accentInk" />
      </Pressable>
    </MenuView>
  );

  const header = (
    <Stack.Screen
      options={{
        title,
        headerRight: () => (
          <View style={styles.headerActions}>
            <Pressable
              onPress={() => router.push("/switcher")}
              accessibilityRole="button"
              accessibilityLabel="Jump to a note"
              accessibilityHint="Recent notes, any note by name, and commands"
              hitSlop={8}
              style={styles.headerButton}
            >
              <Icon icon={Command} size={21} tone="accentInk" />
            </Pressable>
            {/* visual track: the assistant and the vault's graph */}
            <IconButton label="Assistant" icon={MessageCircle} tone="accentInk" onPress={() => router.push("/assistant")} />
            <IconButton label="Graph" icon={Waypoints} tone="accentInk" onPress={() => router.push("/graph")} />
            {newMenu}
          </View>
        ),
        headerLeft: folder ? undefined : () => <VaultButton />,
      }}
    />
  );

  if (tree.isPending) return (<>{header}<LoadingState label="Loading notes" /></>);
  if (tree.isError) return (<>{header}<SyncBanner /><ErrorState message={tree.error.message} onRetry={() => void tree.refetch()} /></>);

  return (
    <View style={[styles.root, { backgroundColor: colors.frame }]}>
      {header}
      <SyncBanner />
      <FlashList
        data={entries}
        keyExtractor={keyOf}
        getItemType={typeOf}
        renderItem={({ item }) => <EntryRow entry={item} onAction={onAction} />}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.slate} colors={[colors.accent]} progressBackgroundColor={colors.raised} />}
        ListHeaderComponent={
          <>
            {folder ? null : <BookmarksSection />}
            {entries.length ? (
              <View style={[styles.caption, { borderBottomColor: colors.hairline }]}>
                <Text variant="meta" tone="fog" style={styles.tabular}>
                  {summary(entries)}
                </Text>
              </View>
            ) : null}
          </>
        }
        ListEmptyComponent={
          <EmptyState
            icon={folder ? FolderOpen : FilePlus}
            title={folder ? "This folder is empty" : "No notes yet"}
            body={folder ? "Notes you create here will show up in this list." : "Write your first note. It is saved to your vault as you type."}
            action={{ label: "New note", onPress: () => router.push({ pathname: "/name", params: { mode: "new-note", folder } }) }}
          />
        }
      />
    </View>
  );
}

function summary(entries: FolderEntry[]) {
  const notes = entries.filter((e) => e.kind === "note").length;
  const folders = entries.length - notes;
  const parts = [`${notes} ${notes === 1 ? "note" : "notes"}`];
  if (folders) parts.push(`${folders} ${folders === 1 ? "folder" : "folders"}`);
  return parts.join(" · ");
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerButton: { minWidth: touch.min, minHeight: touch.min, alignItems: "center", justifyContent: "center" },
  headerActions: { flexDirection: "row", alignItems: "center" },
  caption: { paddingHorizontal: space[4], paddingVertical: space[2], borderBottomWidth: StyleSheet.hairlineWidth },
  tabular: { fontVariant: ["tabular-nums"] },
});
