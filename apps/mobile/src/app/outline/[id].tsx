import { extractHeadings } from "@nexus/core/markdown";
import { router, useLocalSearchParams } from "expo-router";
import { ListTree } from "lucide-react-native";
import { useMemo } from "react";
import { FlatList, Pressable, StyleSheet } from "react-native";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useNote } from "@/data/hooks";
import { openNotes } from "@/data/open-notes";
import { haptic } from "@/lib/haptics";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/** The web outline panel: the note's headings, indented by level; tapping one scrolls the editor to it. */
export default function OutlineSheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const note = useNote(id);
  const headings = useMemo(() => (note.data ? extractHeadings(openNotes.text(id) ?? note.data.content) : []), [note.data, id]);
  if (note.isPending) return <LoadingState />;
  if (note.isError) return <ErrorState message={note.error.message} onRetry={() => void note.refetch()} />;
  if (!headings.length) return <EmptyState icon={ListTree} title="No headings" body="Start a line with # to add one." />;
  const min = Math.min(...headings.map((h) => h.level));
  return (
    <FlatList
      data={headings}
      keyExtractor={(h, i) => `${h.line}-${i}`}
      accessibilityLabel="Outline"
      renderItem={({ item }) => (
        <Pressable
          onPress={() => {
            haptic.tap();
            router.back();
            // After the sheet has closed, so the editor is on screen when it scrolls.
            setTimeout(() => openNotes.jump(id, item.line), 250);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Heading level ${item.level}: ${item.text}`}
          style={({ pressed }) => [styles.row, { paddingLeft: space[4] + (item.level - min) * 16, backgroundColor: pressed ? colors.active : "transparent" }]}
        >
          <Text variant={item.level === min ? "bodyMedium" : "body"} numberOfLines={2}>
            {item.text}
          </Text>
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  row: { paddingRight: space[4], justifyContent: "center", minHeight: touch.row, paddingVertical: space[2] },
});
