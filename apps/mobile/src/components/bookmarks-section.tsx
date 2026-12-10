import { MenuView, type MenuComponentRef } from "@react-native-menu/menu";
import { router } from "expo-router";
import { Bookmark as BookmarkIcon } from "lucide-react-native";
import { useRef } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useBookmarks, useMoveBookmark, useToggleBookmark } from "@/data/bookmarks";
import { notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { moveItem } from "@/lib/order";
import { parentOf } from "@/lib/tree";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Icon } from "./icon";
import { Text } from "./text";

/**
 * Bookmarked notes, in the order set on any device, above the vault root's folders (the web
 * app's Bookmarks panel). Hidden while there are none. Long press: open, move up or down (the
 * web panel's drag order, kept on every device), remove; screen readers get the same as actions.
 */
export function BookmarksSection() {
  const { colors, scheme } = useTheme();
  const bookmarks = useBookmarks();
  const toggle = useToggleBookmark();
  const reorder = useMoveBookmark();
  const items = bookmarks.data ?? [];
  // Android: the row's Pressable takes the touch, so the menu's own long press never fired and a
  // long press just opened the note. The row opens the menu itself (iOS keeps the native gesture).
  const menus = useRef(new Map<string, MenuComponentRef>());
  const move = (from: number, to: number) => {
    const next = moveItem(items, from, to);
    if (next === items) return;
    haptic.tap();
    reorder.mutate(
      next.map((x) => x.noteId),
      { onError: (e) => notify("Couldn’t reorder the bookmarks", e.message) },
    );
  };
  const remove = (noteId: string) =>
    toggle.mutate({ noteId, on: false }, { onError: (e) => notify("Couldn’t remove the bookmark", e.message) });
  if (!items.length) return null;
  return (
    <View style={[styles.wrap, { borderBottomColor: colors.hairline }]} accessibilityRole="list" accessibilityLabel="Bookmarks">
      <Text variant="meta" tone="fog" style={styles.title}>
        Bookmarks
      </Text>
      {items.map((b, i) => {
        const folder = parentOf(b.path);
        const moves = [
          ...(i > 0 ? [{ id: "top", title: "Move to top" }, { id: "up", title: "Move up" }] : []),
          ...(i < items.length - 1 ? [{ id: "down", title: "Move down" }, { id: "bottom", title: "Move to bottom" }] : []),
        ];
        const act = (id: string) => {
          if (id === "open") router.push({ pathname: "/note/[id]", params: { id: b.noteId } });
          else if (id === "remove") remove(b.noteId);
          else if (id === "top") move(i, 0);
          else if (id === "up") move(i, i - 1);
          else if (id === "down") move(i, i + 1);
          else if (id === "bottom") move(i, items.length - 1);
        };
        return (
          <MenuView
            key={b.noteId}
            ref={(m) => {
              if (m) menus.current.set(b.noteId, m);
              else menus.current.delete(b.noteId);
            }}
            title={b.name}
            themeVariant={scheme}
            shouldOpenOnLongPress
            actions={[
              { id: "open", title: "Open", image: Platform.select({ ios: "arrow.up.forward.square", default: undefined }) },
              ...moves.map((m) => ({
                ...m,
                image: Platform.select({ ios: m.id === "top" ? "arrow.up.to.line" : m.id === "up" ? "arrow.up" : m.id === "down" ? "arrow.down" : "arrow.down.to.line", default: undefined }),
              })),
              { id: "remove", title: "Remove bookmark", attributes: { destructive: true }, image: Platform.select({ ios: "bookmark.slash", default: undefined }) },
            ]}
            onPressAction={({ nativeEvent }) => act(nativeEvent.event)}
          >
            <Pressable
              onPress={() => router.push({ pathname: "/note/[id]", params: { id: b.noteId } })}
              onLongPress={Platform.OS === "android" ? () => menus.current.get(b.noteId)?.show() : undefined}
              accessibilityRole="button"
              accessibilityLabel={folder ? `${b.name}, in ${folder}` : b.name}
              accessibilityActions={[...moves.map((m) => ({ name: m.id, label: m.title })), { name: "remove", label: "Remove bookmark" }]}
              onAccessibilityAction={(e) => act(e.nativeEvent.actionName)}
              style={({ pressed }) => [styles.row, { backgroundColor: pressed ? colors.active : "transparent" }]}
            >
              <Icon icon={BookmarkIcon} size={18} tone="accentInk" />
              <View style={styles.text}>
                <Text variant="bodyMedium" numberOfLines={1}>
                  {b.name}
                </Text>
                {folder ? (
                  <Text variant="meta" tone="fog" numberOfLines={1}>
                    {folder}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          </MenuView>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: space[2] },
  title: { paddingHorizontal: space[4], paddingTop: space[3], paddingBottom: space[1] },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], paddingHorizontal: space[4], minHeight: touch.row },
  text: { flex: 1, gap: 1 },
});
