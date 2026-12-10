import { MenuView, type MenuAction, type MenuComponentRef } from "@react-native-menu/menu";
import { formatSize } from "@nexus/core/attachments";
import { ChevronRight, File, FileAudio, FileImage, FileText, FileVideo, Folder } from "lucide-react-native";
import { memo, useRef } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import ReanimatedSwipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import type { FolderEntry } from "@/lib/tree";
import { relativeDate } from "@/lib/dates";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Icon } from "./icon";
import { Text } from "./text";

export type EntryAction = "open" | "rename" | "move" | "delete" | "copy-path" | "copy-embed" | "new-note" | "new-folder" | "search";

type Props = {
  entry: FolderEntry;
  /** One stable handler for every row (list-performance-callbacks): the row passes itself back. */
  onAction: (entry: FolderEntry, action: EntryAction) => void;
  /** The note open beside the list (tablet split view). */
  selected?: boolean;
};

const fileIcon = (mime: string) =>
  mime.startsWith("image/") ? FileImage : mime.startsWith("audio/") ? FileAudio : mime.startsWith("video/") ? FileVideo : mime === "application/pdf" ? FileText : File;

const ios = (name: string) => Platform.select({ ios: name, default: undefined });

/** The web file explorer's context menus, per kind. */
const NOTE_MENU: MenuAction[] = [
  { id: "open", title: "Open", image: ios("arrow.up.forward.square") },
  { id: "rename", title: "Rename", image: ios("pencil") },
  { id: "move", title: "Move to…", image: ios("folder") },
  { id: "copy-path", title: "Copy path", image: ios("doc.on.clipboard") },
  { id: "delete", title: "Delete", attributes: { destructive: true }, image: ios("trash") },
];
const ATTACHMENT_MENU: MenuAction[] = [
  { id: "open", title: "Open", image: ios("arrow.up.forward.square") },
  { id: "rename", title: "Rename", image: ios("pencil") },
  { id: "move", title: "Move to…", image: ios("folder") },
  { id: "copy-embed", title: "Copy embed link", image: ios("doc.on.clipboard") },
  { id: "delete", title: "Delete", attributes: { destructive: true }, image: ios("trash") },
];
const FOLDER_MENU: MenuAction[] = [
  { id: "open", title: "Open", image: ios("arrow.up.forward.square") },
  { id: "new-note", title: "New note here", image: ios("square.and.pencil") },
  { id: "new-folder", title: "New folder here", image: ios("folder.badge.plus") },
  { id: "search", title: "Search in folder", image: ios("magnifyingglass") },
  { id: "rename", title: "Rename", image: ios("pencil") },
  { id: "move", title: "Move to…", image: ios("folder") },
  { id: "delete", title: "Delete", attributes: { destructive: true }, image: ios("trash") },
];

/**
 * A folder or note in the file list. Tap opens; long press opens the native context menu;
 * swiping left reveals Rename, Move and Delete. Every action is also reachable from the screen
 * reader's actions rotor (accessibilityActions), since swipes and long presses are not.
 */
export const EntryRow = memo(function EntryRow({ entry, onAction, selected }: Props) {
  const { colors, scheme } = useTheme();
  const swipe = useRef<SwipeableMethods>(null);
  // Android: the Pressable takes the touch, so the menu's own long press never fired and a long
  // press opened the entry instead. The row opens the menu itself (iOS keeps the native gesture).
  const menuRef = useRef<MenuComponentRef>(null);
  const isFolder = entry.kind === "folder";
  const name = entry.kind === "note" ? entry.note.name : entry.name;
  const meta =
    entry.kind === "folder"
      ? `${entry.noteCount} ${entry.noteCount === 1 ? "note" : "notes"}`
      : entry.kind === "attachment"
        ? formatSize(entry.size)
        : relativeDate(entry.note.updatedAt);
  const menu = isFolder ? FOLDER_MENU : entry.kind === "attachment" ? ATTACHMENT_MENU : NOTE_MENU;
  const icon = isFolder ? Folder : entry.kind === "attachment" ? fileIcon(entry.mime) : FileText;

  const act = (a: EntryAction) => {
    swipe.current?.close();
    onAction(entry, a);
  };

  const renderRight = () => (
    <View style={styles.actions}>
      <SwipeAction label="Rename" color={colors.active} textTone="text" onPress={() => act("rename")} />
      <SwipeAction label="Move" color={colors.accentWash} textTone="accentInk" onPress={() => act("move")} />
      <SwipeAction label="Delete" color={colors.negative} textTone="onAccent" onPress={() => act("delete")} />
    </View>
  );

  return (
    <ReanimatedSwipeable ref={swipe} renderRightActions={renderRight} overshootRight={false} friction={1.6} rightThreshold={48}>
      <MenuView
        ref={menuRef}
        actions={menu}
        shouldOpenOnLongPress
        title={name}
        themeVariant={scheme}
        onPressAction={({ nativeEvent }) => act(nativeEvent.event as EntryAction)}
      >
        <Pressable
          onPress={() => onAction(entry, "open")}
          onLongPress={Platform.OS === "android" ? () => menuRef.current?.show() : undefined}
          accessibilityRole="button"
          accessibilityLabel={isFolder ? `Folder ${name}, ${meta}` : entry.kind === "attachment" ? `${name}, ${meta}` : `${name}, edited ${meta}`}
          accessibilityHint={isFolder ? "Opens the folder" : entry.kind === "attachment" ? "Opens the file" : "Opens the note"}
          accessibilityActions={menu.filter((m) => m.id !== "open").map((m) => ({ name: m.id!, label: m.title }))}
          accessibilityState={selected ? { selected: true } : undefined}
          onAccessibilityAction={(e) => act(e.nativeEvent.actionName as EntryAction)}
          style={({ pressed }) => [styles.row, { backgroundColor: pressed || selected ? colors.active : colors.frame }]}
        >
          <Icon icon={icon} tone={isFolder ? "slate" : "fog"} />
          <View style={[styles.body, { borderBottomColor: colors.rule }]}>
            <View style={styles.text}>
              <Text variant="bodyMedium" numberOfLines={1}>
                {name}
              </Text>
              <Text variant="meta" tone="fog" numberOfLines={1} style={styles.meta}>
                {meta}
              </Text>
            </View>
            {isFolder ? <Icon icon={ChevronRight} size={18} tone="fog" /> : null}
          </View>
        </Pressable>
      </MenuView>
    </ReanimatedSwipeable>
  );
});

function SwipeAction({
  label,
  color,
  textTone,
  onPress,
}: {
  label: string;
  color: string;
  textTone: "text" | "accentInk" | "onAccent";
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={[styles.swipe, { backgroundColor: color }]}>
      <Text variant="label" tone={textTone}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", paddingLeft: space[4], gap: space[3], minHeight: touch.row },
  body: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "stretch",
    paddingRight: space[4],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  text: { flex: 1, paddingVertical: space[2] },
  meta: { marginTop: 2, fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row" },
  swipe: { width: 76, alignItems: "center", justifyContent: "center" },
});
