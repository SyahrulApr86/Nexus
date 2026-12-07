import { MenuView } from "@react-native-menu/menu";
import { FlashList } from "@shopify/flash-list";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { ArrowDownUp, Hash, SearchX, TextSearch } from "lucide-react-native";
import { memo, useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import type { SearchBarCommands } from "react-native-screens";
import { Pressable, StyleSheet, View } from "react-native";
import type { SearchHit, SearchSort } from "@/api/types";
import { Icon } from "@/components/icon";
import { SnippetText } from "@/components/snippet-text";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useSearch } from "@/data/hooks";
import { parentOf } from "@/lib/tree";
import { space, touch } from "@/theme/tokens";
import type { LocalSearchResult } from "@/data/local/repository";
import { useTheme } from "@/theme/theme";

const SORTS: { id: SearchSort; title: string }[] = [
  { id: "relevance", title: "Best match" },
  { id: "modified", title: "Recently edited" },
  { id: "created", title: "Recently created" },
  { id: "name", title: "Name" },
];

/** Full-text search through the server's engine (operators, typo fallback, snippets), like the web search pane. */
export default function SearchScreen() {
  const { colors, scheme } = useTheme();
  // A tapped #tag in a note opens search with `tag:name` (editor/use-editor-host.ts).
  const { q } = useLocalSearchParams<{ q?: string }>();
  const [input, setInput] = useState(() => q ?? "");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SearchSort>("relevance");
  const deferredSort = useDeferredValue(sort);
  const bar = useRef<SearchBarCommands>(null);
  const [seenQ, setSeenQ] = useState(q);
  if (q !== seenQ) {
    setSeenQ(q);
    if (q) setInput(q);
  }
  useEffect(() => {
    if (q) bar.current?.setText(q);
  }, [q]);

  useEffect(() => {
    const t = setTimeout(() => setQuery(input), 250);
    return () => clearTimeout(t);
  }, [input]);

  const search = useSearch(query, deferredSort);
  const open = useCallback((hit: SearchHit) => router.push({ pathname: "/note/[id]", params: { id: hit.id } }), []);

  const header = (
    <Stack.Screen
      options={{
        headerSearchBarOptions: {
          ref: bar,
          placeholder: "Search notes",
          autoCapitalize: "none",
          onChangeText: (e) => setInput(e.nativeEvent.text),
          hideWhenScrolling: false,
          textColor: colors.text,
          hintTextColor: colors.fog,
          headerIconColor: colors.slate,
          tintColor: colors.accent,
        },
        headerLeft: () => (
          <Pressable onPress={() => router.push("/search/tags")} accessibilityRole="button" accessibilityLabel="Tags" hitSlop={8} style={styles.headerButton}>
            <Icon icon={Hash} size={22} tone="accentInk" />
          </Pressable>
        ),
        headerRight: () => (
          <MenuView
            title="Sort by"
            themeVariant={scheme}
            actions={SORTS.map((s) => ({ id: s.id, title: s.title, state: s.id === sort ? "on" : "off" }))}
            onPressAction={({ nativeEvent }) => setSort(nativeEvent.event as SearchSort)}
          >
            <Pressable accessibilityRole="button" accessibilityLabel={`Sort: ${SORTS.find((s) => s.id === sort)?.title}`} style={styles.headerButton}>
              <Icon icon={ArrowDownUp} size={20} tone="accentInk" />
            </Pressable>
          </MenuView>
        ),
      }}
    />
  );

  let body: React.ReactNode;
  if (!query.trim()) {
    body = (
      <EmptyState
        icon={TextSearch}
        title="Search your vault"
        body={'Words match anywhere in a note. Try "exact phrase", tag:#idea, path:Projects or /regex/.'}
      />
    );
  } else if (search.isPending) body = <LoadingState label="Searching" />;
  else if (search.isError) body = <ErrorState message={search.error.message} onRetry={() => void search.refetch()} />;
  else {
    const r = search.data;
    body = (
      <FlashList
        data={r.hits}
        keyExtractor={(h) => h.id}
        renderItem={({ item }) => <HitRow hit={item} onOpen={open} />}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={[styles.caption, { borderBottomColor: colors.hairline }]}>
            <Text variant="meta" tone="fog" style={styles.tabular} accessibilityLiveRegion="polite">
              {r.hits.length}
              {r.hasMore ? "+" : ""} {r.hits.length === 1 ? "match" : "matches"}
              {r.fuzzy ? " · close spellings" : ""}
              {(r as LocalSearchResult).local ? " · searched on this device (offline)" : ""}
            </Text>
            {r.suggestion ? (
              <Pressable accessibilityRole="button" onPress={() => setInput(r.suggestion!)} hitSlop={8}>
                <Text variant="meta" tone="accentInk">
                  Did you mean {r.suggestion}?
                </Text>
              </Pressable>
            ) : null}
          </View>
        }
        ListEmptyComponent={<EmptyState icon={SearchX} title="No notes match" body="Check the spelling or use fewer words." />}
      />
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: colors.frame }]}>
      {header}
      {body}
    </View>
  );
}

const HitRow = memo(function HitRow({ hit, onOpen }: { hit: SearchHit; onOpen: (h: SearchHit) => void }) {
  const { colors } = useTheme();
  const folder = parentOf(hit.path);
  return (
    <Pressable
      onPress={() => onOpen(hit)}
      accessibilityRole="button"
      accessibilityLabel={`${hit.name}${folder ? `, in ${folder}` : ""}`}
      style={({ pressed }) => [styles.hit, { borderBottomColor: colors.rule, backgroundColor: pressed ? colors.active : "transparent" }]}
    >
      <View style={styles.hitHead}>
        <Text variant="bodyMedium" numberOfLines={1} style={styles.flex}>
          {hit.name}
        </Text>
        {folder ? (
          <Text variant="meta" tone="fog" numberOfLines={1} style={styles.folder}>
            {folder}
          </Text>
        ) : null}
      </View>
      <SnippetText snippet={hit.snippet} />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  headerButton: { minWidth: touch.min, minHeight: touch.min, alignItems: "center", justifyContent: "center" },
  caption: { paddingHorizontal: space[4], paddingVertical: space[2], gap: space[1], borderBottomWidth: StyleSheet.hairlineWidth },
  tabular: { fontVariant: ["tabular-nums"] },
  hit: { paddingHorizontal: space[4], paddingVertical: space[3], gap: space[1], borderBottomWidth: StyleSheet.hairlineWidth, minHeight: touch.row },
  hitHead: { flexDirection: "row", alignItems: "baseline", gap: space[3] },
  folder: { maxWidth: "40%" },
});

