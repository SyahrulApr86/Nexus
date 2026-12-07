import { useLocalSearchParams } from "expo-router";
import { ListX } from "lucide-react-native";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useNote } from "@/data/hooks";
import { propertyRows } from "@/lib/properties";
import { radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/** The note's frontmatter as a ruled spec table (DESIGN.md, Properties). Edit them in the note text for now. */
export default function PropertiesSheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const note = useNote(id);
  if (note.isPending) return <LoadingState />;
  if (note.isError) return <ErrorState message={note.error.message} onRetry={() => void note.refetch()} />;
  const rows = propertyRows(note.data.frontmatter);
  if (!rows.length)
    return <EmptyState icon={ListX} title="No properties" body="Add YAML frontmatter at the top of the note (between --- lines) to give it properties." />;

  return (
    <ScrollView contentContainerStyle={styles.content}>
      {rows.map((r) => (
        <View key={r.key} style={[styles.row, { borderBottomColor: colors.rule }]} accessible accessibilityLabel={`${r.key}: ${r.values.join(", ") || "empty"}`}>
          <Text variant="label" tone="slate" style={styles.key} numberOfLines={2}>
            {r.key}
          </Text>
          <View style={styles.values}>
            {r.values.length === 0 ? (
              <Text tone="fog">Empty</Text>
            ) : r.kind === "tags" ? (
              <View style={styles.chips}>
                {r.values.map((t) => (
                  <View key={t} style={[styles.chip, { backgroundColor: colors.markWash }]}>
                    <Text variant="label" tone="markInk">
                      #{t.replace(/^#/, "")}
                    </Text>
                  </View>
                ))}
              </View>
            ) : r.kind === "url" ? (
              <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(r.values[0])} hitSlop={8}>
                <Text tone="accentInk" numberOfLines={2}>
                  {r.values[0]}
                </Text>
              </Pressable>
            ) : (
              <Text>{r.values.join(", ")}</Text>
            )}
          </View>
        </View>
      ))}
      <Text variant="meta" tone="fog" style={styles.foot}>
        To change a property, edit the frontmatter at the top of the note.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingVertical: space[2] },
  row: { flexDirection: "row", gap: space[3], paddingHorizontal: space[4], paddingVertical: space[3], minHeight: touch.row, borderBottomWidth: StyleSheet.hairlineWidth },
  key: { width: "34%", paddingTop: 1 },
  values: { flex: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space[2] },
  chip: { borderRadius: radius.tag, paddingHorizontal: space[2], paddingVertical: 2 },
  foot: { padding: space[4] },
});
