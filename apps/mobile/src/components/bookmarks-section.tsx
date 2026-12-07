import { MenuView } from "@react-native-menu/menu";
import { router } from "expo-router";
import { Bookmark as BookmarkIcon } from "lucide-react-native";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useBookmarks, useToggleBookmark } from "@/data/bookmarks";
import { notify } from "@/lib/confirm";
import { parentOf } from "@/lib/tree";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { Icon } from "./icon";
import { Text } from "./text";

/**
 * Bookmarked notes, in the order set on any device, above the vault root's folders (the web
 * app's Bookmarks panel). Hidden while there are none; long press removes one.
 */
export function BookmarksSection() {
  const { colors, scheme } = useTheme();
  const bookmarks = useBookmarks();
  const toggle = useToggleBookmark();
  const items = bookmarks.data ?? [];
  if (!items.length) return null;
  return (
    <View style={[styles.wrap, { borderBottomColor: colors.hairline }]} accessibilityRole="list" accessibilityLabel="Bookmarks">
      <Text variant="meta" tone="fog" style={styles.title}>
        Bookmarks
      </Text>
      {items.map((b) => {
        const folder = parentOf(b.path);
        return (
          <MenuView
            key={b.noteId}
            title={b.name}
            themeVariant={scheme}
            shouldOpenOnLongPress
            actions={[
              { id: "open", title: "Open", image: Platform.select({ ios: "arrow.up.forward.square", default: undefined }) },
              { id: "remove", title: "Remove bookmark", attributes: { destructive: true }, image: Platform.select({ ios: "bookmark.slash", default: undefined }) },
            ]}
            onPressAction={({ nativeEvent }) => {
              if (nativeEvent.event === "open") router.push({ pathname: "/note/[id]", params: { id: b.noteId } });
              else toggle.mutate({ noteId: b.noteId, on: false }, { onError: (e) => notify("Couldn’t remove the bookmark", e.message) });
            }}
          >
            <Pressable
              onPress={() => router.push({ pathname: "/note/[id]", params: { id: b.noteId } })}
              accessibilityRole="button"
              accessibilityLabel={folder ? `${b.name}, in ${folder}` : b.name}
              accessibilityActions={[{ name: "remove", label: "Remove bookmark" }]}
              onAccessibilityAction={(e) => {
                if (e.nativeEvent.actionName === "remove") toggle.mutate({ noteId: b.noteId, on: false });
              }}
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
