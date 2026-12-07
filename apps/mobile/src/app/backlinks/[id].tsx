import { router, useLocalSearchParams } from "expo-router";
import { Link2Off } from "lucide-react-native";
import { FlatList, Pressable, StyleSheet } from "react-native";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useNote } from "@/data/hooks";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/** Notes linking here, with the line that holds the link (the right sidebar's backlinks on desktop). */
export default function BacklinksSheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const note = useNote(id);
  if (note.isPending) return <LoadingState />;
  if (note.isError) return <ErrorState message={note.error.message} onRetry={() => void note.refetch()} />;
  const links = note.data.backlinks;
  return (
    <FlatList
      data={links}
      keyExtractor={(b) => b.id}
      ListHeaderComponent={
        links.length ? (
          <Text variant="meta" tone="fog" style={styles.caption}>
            {links.length} {links.length === 1 ? "note links" : "notes link"} to {note.data.name}
          </Text>
        ) : undefined
      }
      ListEmptyComponent={<EmptyState icon={Link2Off} title="No linked mentions" body={`Notes that link to [[${note.data.name}]] show up here.`} />}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => {
            router.back();
            router.push({ pathname: "/note/[id]", params: { id: item.id } });
          }}
          accessibilityRole="button"
          accessibilityLabel={`${item.name}${item.context ? `: ${item.context}` : ""}`}
          style={({ pressed }) => [styles.row, { borderBottomColor: colors.rule, backgroundColor: pressed ? colors.active : "transparent" }]}
        >
          <Text variant="bodyMedium" numberOfLines={1}>
            {item.name}
          </Text>
          {item.context ? (
            <Text tone="slate" numberOfLines={2} style={styles.context}>
              {item.context}
            </Text>
          ) : null}
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  caption: { paddingHorizontal: space[4], paddingVertical: space[3] },
  row: { paddingHorizontal: space[4], paddingVertical: space[3], gap: space[1], minHeight: touch.row, borderBottomWidth: StyleSheet.hairlineWidth },
  context: { fontSize: 14, lineHeight: 20 },
});
