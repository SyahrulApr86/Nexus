import { MenuView } from "@react-native-menu/menu";
import { emptyCanvas, serializeCanvas } from "@nexus/core/canvas"; // visual track
import { FlashList } from "@shopify/flash-list";
import { router, Stack } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { ArrowUpDown, ChevronLeft, Command, FilePlus, FolderOpen, MessageCircle, Plus, Waypoints } from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import { AccessibilityInfo, Platform, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useTree, useTreeActions } from "@/data/hooks";
import { embedLink } from "@nexus/core/attachments";
import { useAttachmentActions, useAttachmentList } from "@/data/attachments";
import { usePreferences } from "@/data/preferences";
import { confirm, notify } from "@/lib/confirm";
import { SORT_ORDERS, setSortOrder, useSortOrder } from "@/lib/explorer-sort";
import { haptic } from "@/lib/haptics";
import { baseName, folderEntries, parentOf, type FolderEntry } from "@/lib/tree";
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

const keyOf = (e: FolderEntry) => (e.kind === "folder" ? `d:${e.path}` : e.kind === "attachment" ? `a:${e.path}` : `n:${e.note.id}`);
const typeOf = (e: FolderEntry) => e.kind;

/**
 * The list beside the open note on a wide screen (tablet split view): folders open in place and
 * notes replace the one on the right, instead of pushing screens.
 */
export type BrowserPane = { selectedId?: string; onOpenNote: (id: string) => void; onOpenFolder: (path: string) => void };

/** The search that finds notes in one folder (the web's "Search in folder"). */
export function folderQuery(folder: string): string {
  if (!folder.includes('"')) return `path:"${folder}/" `;
  const coarse = folder.split('"').reduce((a, b) => (b.length > a.length ? b : a), "");
  return `path:"${coarse}" `;
}

/** One folder of the vault ("" is the root): subfolders, then notes. */
export function NoteBrowser({ folder, pane }: { folder: string; pane?: BrowserPane }) {
  const { colors, scheme } = useTheme();
  const tree = useTree();
  const actions = useTreeActions();
  const [refreshing, setRefreshing] = useState(false);

  const sort = useSortOrder();
  const attSettings = usePreferences().attachments;
  const showAttachments = attSettings.show;
  const attachmentList = useAttachmentList(showAttachments);
  const attachmentActions = useAttachmentActions();
  const listed = showAttachments ? attachmentList.data : undefined;
  const entries = useMemo(() => (tree.data ? folderEntries(tree.data, folder, sort, listed) : []), [tree.data, folder, sort, listed]);
  const title = folder ? baseName(folder) : "Notes";

  const onAction = useCallback(
    async (entry: FolderEntry, action: EntryAction) => {
      if (entry.kind === "attachment") {
        if (action === "open") router.push({ pathname: "/attachment", params: { path: entry.path, mime: entry.mime, size: String(entry.size) } });
        else if (action === "rename") router.push({ pathname: "/name", params: { mode: "rename-attachment", path: entry.path } });
        else if (action === "move") router.push({ pathname: "/move", params: { kind: "attachment", path: entry.path } });
        else if (action === "copy-embed") {
          await Clipboard.setStringAsync(embedLink(entry.path, attSettings.linkFormat));
          haptic.tap();
          AccessibilityInfo.announceForAccessibility("Embed link copied");
        } else if (action === "delete") {
          haptic.warning();
          const ok = await confirm({ title: `Delete ${entry.name}?`, body: "Notes that embed it will show it as missing. This can’t be undone.", confirm: "Delete", danger: true });
          if (ok) attachmentActions.remove.mutate(entry.path, { onError: (e) => notify("Couldn’t delete the file", e.message) });
        }
        return;
      }
      if (action === "open") {
        if (entry.kind === "folder") {
          if (pane) pane.onOpenFolder(entry.path);
          else router.push({ pathname: "/notes/folder", params: { path: entry.path } });
        } else if (pane) pane.onOpenNote(entry.note.id);
        else router.push({ pathname: "/note/[id]", params: { id: entry.note.id } });
        return;
      }
      if (action === "copy-path" && entry.kind === "note") {
        const p = entry.note.path;
        await Clipboard.setStringAsync(p.endsWith(".canvas") ? p : `${p}.md`);
        haptic.tap();
        AccessibilityInfo.announceForAccessibility("Path copied");
        return;
      }
      if (entry.kind === "folder" && (action === "new-note" || action === "new-folder")) {
        router.push({ pathname: "/name", params: { mode: action, folder: entry.path } });
        return;
      }
      if (entry.kind === "folder" && action === "search") {
        router.navigate({ pathname: "/(tabs)/search", params: { q: folderQuery(entry.path) } });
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
    [actions.remove, actions.rmdir, pane, attSettings.linkFormat, attachmentActions.remove],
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

  const header = pane ? (
    <View style={[styles.paneHeader, { borderBottomColor: colors.hairline }]}>
      {folder ? (
        <IconButton label="Up one folder" icon={ChevronLeft} tone="accentInk" onPress={() => pane.onOpenFolder(parentOf(folder))} />
      ) : (
        <VaultButton />
      )}
      <Text variant="heading" numberOfLines={1} style={styles.paneTitle} accessibilityRole="header">
        {title}
      </Text>
      {newMenu}
    </View>
  ) : (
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

  // While loading, the list stays mounted (empty, with the loading state inside): on iOS the large
  // title attaches to the first scroll view it finds, and a list that mounts later starts scrolled
  // under the title.
  if (tree.isError) return (<>{header}<SyncBanner /><ErrorState message={tree.error.message} onRetry={() => void tree.refetch()} /></>);

  return (
    <View style={[styles.root, { backgroundColor: colors.frame }]}>
      {header}
      <SyncBanner />
      <FlashList
        data={entries}
        keyExtractor={keyOf}
        getItemType={typeOf}
        renderItem={({ item }) => <EntryRow entry={item} onAction={onAction} selected={item.kind === "note" && item.note.id === pane?.selectedId} />}
        extraData={pane?.selectedId}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.slate} colors={[colors.accent]} progressBackgroundColor={colors.raised} />}
        ListHeaderComponent={
          <>
            {folder ? null : <BookmarksSection />}
            {entries.length ? (
              <View style={[styles.caption, { borderBottomColor: colors.hairline }]}>
                <Text variant="meta" tone="fog" style={[styles.tabular, styles.flex]}>
                  {summary(entries)}
                </Text>
                <MenuView
                  title="Sort by"
                  themeVariant={scheme}
                  actions={SORT_ORDERS.map((o) => ({ id: o.id, title: o.title, state: o.id === sort ? "on" : "off" }))}
                  onPressAction={({ nativeEvent }) => {
                    const next = SORT_ORDERS.find((o) => o.id === nativeEvent.event);
                    if (next) setSortOrder(next.id);
                  }}
                >
                  <Pressable accessibilityRole="button" accessibilityLabel={`Sort order: ${SORT_ORDERS.find((o) => o.id === sort)?.title}`} hitSlop={10} style={styles.sortButton}>
                    <Icon icon={ArrowUpDown} size={16} tone="slate" />
                  </Pressable>
                </MenuView>
              </View>
            ) : null}
          </>
        }
        ListEmptyComponent={
          tree.isPending ? (
            <LoadingState label="Loading notes" />
          ) : (
            <EmptyState
              icon={folder ? FolderOpen : FilePlus}
              title={folder ? "This folder is empty" : "No notes yet"}
              body={folder ? "Notes you create here will show up in this list." : "Write your first note. It is saved to your vault as you type."}
              action={{ label: "New note", onPress: () => router.push({ pathname: "/name", params: { mode: "new-note", folder } }) }}
            />
          )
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
  flex: { flex: 1 },
  sortButton: { minWidth: touch.min, minHeight: 28, alignItems: "flex-end", justifyContent: "center" },
  paneHeader: { flexDirection: "row", alignItems: "center", gap: space[1], paddingHorizontal: space[2], minHeight: touch.min + 8, borderBottomWidth: StyleSheet.hairlineWidth },
  paneTitle: { flex: 1, paddingHorizontal: space[2] },
  caption: { flexDirection: "row", alignItems: "center", paddingHorizontal: space[4], paddingVertical: space[1], borderBottomWidth: StyleSheet.hairlineWidth },
  tabular: { fontVariant: ["tabular-nums"] },
});
