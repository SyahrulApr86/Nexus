import { FlashList } from "@shopify/flash-list";
import { useQuery } from "@tanstack/react-query";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { FileText, Hash } from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import { tagsApi } from "@/api/tags";
import { Icon } from "@/components/icon";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { keys } from "@/data/keys";
import { useData } from "@/data/provider";
import { parentOf } from "@/lib/tree";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/** Notes carrying a tag, nested tags included. */
export default function TagNotesScreen() {
  const { colors } = useTheme();
  const { tag = "" } = useLocalSearchParams<{ tag: string }>();
  const { api, vault } = useData();
  const notes = useQuery({ queryKey: [...keys.vault(vault), "tag", tag.toLowerCase()], queryFn: () => tagsApi(api).notes(tag), enabled: !!tag });
  const header = <Stack.Screen options={{ title: `#${tag}` }} />;

  if (notes.isPending) return (<>{header}<LoadingState label="Loading notes" /></>);
  if (notes.isError) return (<>{header}<ErrorState message={notes.error.message} onRetry={() => void notes.refetch()} /></>);

  return (
    <View style={[styles.root, { backgroundColor: colors.frame }]}>
      {header}
      <FlashList
        data={notes.data}
        keyExtractor={(n) => n.id}
        contentInsetAdjustmentBehavior="automatic"
        ListHeaderComponent={
          notes.data.length ? (
            <Text variant="meta" tone="fog" style={[styles.caption, styles.tabular]}>
              {notes.data.length} {notes.data.length === 1 ? "note" : "notes"}
            </Text>
          ) : null
        }
        renderItem={({ item }) => {
          const folder = parentOf(item.path);
          return (
            <Pressable
              onPress={() => router.push({ pathname: "/note/[id]", params: { id: item.id } })}
              accessibilityRole="button"
              accessibilityLabel={folder ? `${item.name}, in ${folder}` : item.name}
              style={({ pressed }) => [styles.row, { borderBottomColor: colors.rule }, pressed && { backgroundColor: colors.active }]}
            >
              <Icon icon={FileText} size={18} tone="fog" />
              <View style={styles.text}>
                <Text variant="bodyMedium" numberOfLines={1}>
                  {item.name}
                </Text>
                {folder ? (
                  <Text variant="meta" tone="fog" numberOfLines={1}>
                    {folder}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          );
        }}
        ListEmptyComponent={<EmptyState icon={Hash} title="No notes with this tag" body="The tag may have been removed from its notes." />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  caption: { paddingHorizontal: space[4], paddingVertical: space[2] },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], minHeight: touch.row, paddingHorizontal: space[4], borderBottomWidth: StyleSheet.hairlineWidth },
  text: { flex: 1, paddingVertical: space[2] },
  tabular: { fontVariant: ["tabular-nums"] },
});
