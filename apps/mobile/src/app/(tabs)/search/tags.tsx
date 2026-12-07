import { FlashList } from "@shopify/flash-list";
import { useQuery } from "@tanstack/react-query";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { ChevronRight, Hash, Tags } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "@/components/icon";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useData } from "@/data/provider";
import { keys } from "@/data/keys";
import { filterTags, tagLevel, type TagNode } from "@/lib/tag-tree";
import { space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

type Row = { kind: "all"; tag: string } | { kind: "node"; node: TagNode } | { kind: "match"; tag: string; count: number };

/** Every tag in the vault with its note count; nested tags open as their own level. */
export default function TagsScreen() {
  const { colors } = useTheme();
  const { parent = "" } = useLocalSearchParams<{ parent?: string }>();
  const { api, vault } = useData();
  const [filter, setFilter] = useState("");
  const tags = useQuery({ queryKey: [...keys.vault(vault), "tags"], queryFn: () => api.tags() });

  const rows = useMemo<Row[]>(() => {
    const all = tags.data ?? [];
    if (filter.trim()) return filterTags(all, filter).map((t) => ({ kind: "match", tag: t.tag, count: t.count }));
    const level = tagLevel(all, parent).map((node): Row => ({ kind: "node", node }));
    return parent ? [{ kind: "all", tag: parent }, ...level] : level;
  }, [tags.data, parent, filter]);

  const header = (
    <Stack.Screen
      options={{
        title: parent ? `#${parent.slice(parent.lastIndexOf("/") + 1)}` : "Tags",
        headerSearchBarOptions: {
          placeholder: "Filter tags",
          autoCapitalize: "none",
          onChangeText: (e) => setFilter(e.nativeEvent.text),
          hideWhenScrolling: false,
          textColor: colors.text,
          hintTextColor: colors.fog,
          headerIconColor: colors.slate,
          tintColor: colors.accent,
        },
      }}
    />
  );

  if (tags.isPending) return (<>{header}<LoadingState label="Loading tags" /></>);
  if (tags.isError) return (<>{header}<ErrorState message={tags.error.message} onRetry={() => void tags.refetch()} /></>);

  const openTag = (tag: string) => router.push({ pathname: "/search/tag", params: { tag } });
  const press = (r: Row) => {
    if (r.kind === "node" && r.node.nested) router.push({ pathname: "/search/tags", params: { parent: r.node.tag } });
    else openTag(r.kind === "node" ? r.node.tag : r.tag);
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.frame }]}>
      {header}
      <FlashList
        data={rows}
        keyExtractor={(r) => `${r.kind}:${r.kind === "node" ? r.node.tag : r.tag}`}
        getItemType={(r) => r.kind}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        renderItem={({ item: r }) => {
          const label = r.kind === "all" ? `All notes tagged #${r.tag}` : `#${r.kind === "node" ? r.node.name : r.tag}`;
          const count = r.kind === "node" ? r.node.count : r.kind === "match" ? r.count : null;
          const nested = r.kind === "node" ? r.node.nested : 0;
          const meta = [count ? `${count} ${count === 1 ? "note" : "notes"}` : null, nested ? `${nested} nested` : null].filter(Boolean).join(" · ");
          return (
            <Pressable
              onPress={() => press(r)}
              accessibilityRole="button"
              accessibilityLabel={meta ? `${label}, ${meta}` : label}
              style={({ pressed }) => [styles.row, { borderBottomColor: colors.rule }, pressed && { backgroundColor: colors.active }]}
            >
              <Icon icon={r.kind === "all" ? Tags : Hash} size={18} tone={r.kind === "all" ? "accentInk" : "fog"} />
              <View style={styles.text}>
                <Text variant="bodyMedium" tone={r.kind === "all" ? "accentInk" : "text"} numberOfLines={1}>
                  {label}
                </Text>
                {meta ? (
                  <Text variant="meta" tone="fog" style={styles.tabular}>
                    {meta}
                  </Text>
                ) : null}
              </View>
              {nested ? <Icon icon={ChevronRight} size={18} tone="fog" /> : null}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <EmptyState
            icon={Hash}
            title={filter ? "No tags match" : "No tags yet"}
            body={filter ? "Try another part of the tag’s name." : "Write #tag in a note, or add tags in its properties, and they show up here."}
          />
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], minHeight: touch.row, paddingHorizontal: space[4], borderBottomWidth: StyleSheet.hairlineWidth },
  text: { flex: 1, paddingVertical: space[2] },
  tabular: { fontVariant: ["tabular-nums"] },
});
