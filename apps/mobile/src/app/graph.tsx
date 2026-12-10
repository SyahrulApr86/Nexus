import { FlashList } from "@shopify/flash-list";
import { activeFilterCount, buildView, nodeKind, type GraphViewModel } from "@nexus/core/graph";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { List, Maximize, Minus, Plus, Share2, SlidersHorizontal, Waypoints } from "lucide-react-native";
import { useCallback, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { GraphCanvas, type GraphCanvasHandle } from "@/components/graph/graph-canvas";
import { IconButton } from "@/components/icon-button";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useData } from "@/data/provider";
import type { GraphColors } from "@/graph/draw";
import { useGraphSettings } from "@/graph/settings";
import { useGraphData } from "@/graph/use-graph";
import { confirm, notify } from "@/lib/confirm";
import { haptic } from "@/lib/haptics";
import { canvasPresets } from "@/theme/canvas-colors";
import { radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/**
 * Graph view: the whole vault (global) or the notes around one note (local), at parity with the
 * web graph tab. Filters, groups, display and forces live in the settings sheet and are kept per
 * vault on this phone. The drawing is decorative to screen readers; "List" shows the same graph as
 * an accessible list of notes and their links.
 *
 * Params: `note` (the note it was opened from; makes Local available and is the local centre),
 * `scope` ("local" opens the local graph).
 */
export default function GraphScreen() {
  const params = useLocalSearchParams<{ note?: string; scope?: string }>();
  const centre = params.note || null;
  const { vault } = useData();
  const { colors, scheme } = useTheme();
  const reduceMotion = useReducedMotion();
  const graph = useGraphData();
  const [settings, patch] = useGraphSettings(vault);
  const [scopeOverride, setScopeOverride] = useState<"local" | "global" | null>(params.scope === "local" && centre ? "local" : null);
  const scope = centre ? (scopeOverride ?? settings.scope) : "global";
  const [asList, setAsList] = useState(false);
  const [focus, setFocus] = useState<{ id: string; name: string; links: number } | null>(null);
  const canvas = useRef<GraphCanvasHandle>(null);

  const effective = useMemo(() => ({ ...settings, scope }), [settings, scope]);
  const view = useMemo<GraphViewModel | null>(() => (graph.data ? buildView(graph.data, effective, centre) : null), [graph.data, effective, centre]);
  const display = useMemo(
    () => ({ sizeByLinks: settings.sizeByLinks, linkWidth: settings.linkWidth, labels: settings.labels }),
    [settings.sizeByLinks, settings.linkWidth, settings.labels],
  );
  const forces = useMemo(
    () => ({ centre: settings.centre, repel: settings.repel, linkDistance: settings.linkDistance }),
    [settings.centre, settings.repel, settings.linkDistance],
  );
  const graphColors = useMemo<GraphColors>(() => {
    const p = canvasPresets(scheme);
    return {
      fg: colors.text,
      node: colors.slate,
      label: colors.slate,
      accent: colors.accent,
      mark: colors.markInk,
      edge: colors.mist,
      ghost: colors.controlEdge,
      sheet: colors.sheet,
      group: { 1: p["1"].edge, 3: p["3"].edge, 4: p["4"].edge, 5: p["5"].edge, 6: p["6"].edge },
    };
  }, [colors, scheme]);

  const { repo } = useData();
  const open = useCallback(
    async (id: string, ghost: boolean) => {
      if (!ghost) return router.push({ pathname: "/note/[id]", params: { id } });
      const target = id.replace(/^ghost:/, "");
      if (nodeKind({ ghost, path: target }) === "attachment") return notify("Not in this vault yet", `Nothing named “${target}” has been uploaded.`);
      const ok = await confirm({ title: `Create “${target}”?`, body: "No note has this name yet.", confirm: "Create note" });
      if (!ok) return;
      try {
        const created = await repo.resolve(target, true);
        if (created?.id) {
          haptic.success();
          router.push({ pathname: "/note/[id]", params: { id: created.id } });
        }
      } catch (e) {
        notify("Couldn’t create the note", e instanceof Error ? e.message : undefined);
      }
    },
    [repo],
  );

  const filters = activeFilterCount(settings) + (settings.search.trim() ? 1 : 0);
  const title = scope === "local" ? "Local graph" : "Graph";
  const header = (
    <Stack.Screen
      options={{
        title,
        headerRight: () => (
          <View style={styles.headerActions}>
            <IconButton
              label={asList ? "Show as graph" : "Show as list"}
              icon={asList ? Share2 : List}
              selected={asList}
              onPress={() => setAsList((v) => !v)}
            />
            <IconButton
              label={filters ? `Graph settings, ${filters} filters on` : "Graph settings"}
              icon={SlidersHorizontal}
              badge={filters}
              onPress={() => router.push({ pathname: "/graph-settings", params: centre ? { note: centre } : {} })}
            />
          </View>
        ),
      }}
    />
  );

  if (graph.isPending) return (<>{header}<LoadingState label="Drawing the graph" /></>);
  if (graph.isError || !view)
    return (
      <>
        {header}
        <ErrorState message={graph.error?.message ?? "Couldn’t load the graph."} onRetry={() => void graph.refetch()} />
      </>
    );

  const notesInVault = graph.data.nodes.filter((n) => !n.ghost).length;
  const noCentre = scope === "local" && !view.root;
  const empty = view.nodes.length === 0 || noCentre;

  return (
    <View style={[styles.root, { backgroundColor: colors.sheet }]}>
      {header}
      {empty ? (
        <EmptyState
          icon={Waypoints}
          title={notesInVault === 0 ? "No notes yet" : noCentre ? "This note is filtered out" : "Nothing matches"}
          body={
            notesInVault === 0
              ? "Notes appear here as dots, and [[links]] between them as lines."
              : "The filters in graph settings hide every note. Clear them to see the graph again."
          }
          action={notesInVault === 0 ? undefined : { label: "Graph settings", onPress: () => router.push("/graph-settings") }}
        />
      ) : asList ? (
        <GraphList view={view} names={graph.data.nodes} onOpen={open} />
      ) : (
        <View
          style={styles.root}
          accessible
          accessibilityRole="image"
          accessibilityLabel={`${title}: ${view.nodes.length} notes and ${view.edges.length} links. Use Show as list to browse them.`}
        >
          <GraphCanvas
            ref={canvas}
            view={view}
            display={display}
            forces={forces}
            colors={graphColors}
            active={centre}
            reduceMotion={reduceMotion}
            onOpen={open}
            onFocus={setFocus}
          />
        </View>
      )}
      <SafeAreaView edges={["bottom"]} style={styles.dock} pointerEvents="box-none">
        {focus && !asList ? (
          <Pressable
            onPress={() => void open(focus.id, focus.id.startsWith("ghost:"))}
            accessibilityRole="button"
            accessibilityLabel={`Open ${focus.name}, ${focus.links} ${focus.links === 1 ? "link" : "links"}`}
            style={[styles.focus, { backgroundColor: colors.raised, borderColor: colors.mist }]}
          >
            <View style={[styles.dot, { backgroundColor: colors.accent }]} />
            <Text variant="bodyMedium" numberOfLines={1} style={styles.flexShrink}>
              {focus.name}
            </Text>
            <Text variant="meta" tone="fog">
              {focus.links} {focus.links === 1 ? "link" : "links"} · Open
            </Text>
          </Pressable>
        ) : null}
        <View style={[styles.bar, { backgroundColor: colors.raised, borderColor: colors.hairline }]}>
          {centre ? (
            <View style={[styles.segment, { borderColor: colors.controlEdge }]} accessibilityRole="radiogroup">
              {(["global", "local"] as const).map((s) => (
                <Pressable
                  key={s}
                  onPress={() => {
                    haptic.tap();
                    setScopeOverride(s);
                    patch({ scope: s });
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: scope === s }}
                  style={[styles.segmentItem, scope === s && { backgroundColor: colors.accentWash }]}
                >
                  <Text variant="label" tone={scope === s ? "accentInk" : "slate"}>
                    {s === "global" ? "Vault" : "This note"}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : (
            <Text variant="label" tone="slate" style={styles.count}>
              {view.nodes.length} notes · {view.edges.length} links
            </Text>
          )}
          {scope === "local" ? (
            <View style={styles.depth} accessibilityRole="adjustable" accessibilityLabel={`Depth, ${settings.depth} ${settings.depth === 1 ? "link" : "links"} away`}
              accessibilityValue={{ min: 1, max: 3, now: settings.depth }}
              accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
              onAccessibilityAction={(e) => {
                const d = e.nativeEvent.actionName === "increment" ? Math.min(3, settings.depth + 1) : Math.max(1, settings.depth - 1);
                patch({ depth: d as 1 | 2 | 3 });
              }}
            >
              {([1, 2, 3] as const).map((d) => (
                <Pressable
                  key={d}
                  onPress={() => patch({ depth: d })}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  style={[styles.depthItem, settings.depth === d && { backgroundColor: colors.accentWash }]}
                >
                  <Text variant="label" tone={settings.depth === d ? "accentInk" : "fog"}>
                    {d}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <View style={styles.spacer} />
          {!asList ? (
            <>
              <IconButton label="Zoom out" icon={Minus} onPress={() => canvas.current?.zoomBy(1 / 1.5)} />
              <IconButton label="Zoom in" icon={Plus} onPress={() => canvas.current?.zoomBy(1.5)} />
              <IconButton label="Fit the graph on screen" icon={Maximize} onPress={() => canvas.current?.fit()} />
            </>
          ) : null}
        </View>
        {graph.data.truncated ? (
          <Text variant="meta" tone="fog" style={styles.truncated}>
            This vault has more links than the graph can draw; some are left out.
          </Text>
        ) : null}
      </SafeAreaView>
    </View>
  );
}

type Row = { id: string; name: string; out: string[]; group?: string };

/** The same graph as a list: every note shown, the notes it links to under it. */
function GraphList({ view, names, onOpen }: { view: GraphViewModel; names: { id: string; name: string }[]; onOpen: (id: string, ghost: boolean) => void }) {
  const { colors } = useTheme();
  const rows = useMemo<Row[]>(() => {
    const nameOf = new Map(names.map((n) => [n.id, n.name]));
    const outBy = new Map<string, string[]>();
    for (const e of view.edges) {
      const t = nameOf.get(e.target) ?? e.target;
      const a = outBy.get(e.source);
      if (a) a.push(t);
      else outBy.set(e.source, [t]);
    }
    return view.nodes
      .filter((n) => !n.ghost)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((n) => ({ id: n.id, name: n.name, out: outBy.get(n.id) ?? [] }));
  }, [view, names]);
  return (
    <FlashList
      data={rows}
      keyExtractor={(r) => r.id}
      contentContainerStyle={styles.list}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => onOpen(item.id, false)}
          accessibilityRole="button"
          accessibilityLabel={item.out.length ? `${item.name}, links to ${item.out.join(", ")}` : `${item.name}, no links`}
          style={({ pressed }) => [styles.row, { borderBottomColor: colors.rule }, pressed && { backgroundColor: colors.active }]}
        >
          <View style={[styles.dot, { backgroundColor: item.id === view.root ? colors.accent : colors.slate }]} />
          <View style={styles.flexShrink}>
            <Text variant="bodyMedium" numberOfLines={1}>
              {item.name}
            </Text>
            <Text variant="meta" tone="fog" numberOfLines={2}>
              {item.out.length ? `→ ${item.out.join(", ")}` : "No links"}
            </Text>
          </View>
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: Platform.OS === "ios" ? 0 : space[1] },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: space[3], gap: space[2] },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[2],
    minHeight: touch.min + space[2],
    paddingHorizontal: space[2],
    marginBottom: space[2],
    borderRadius: radius.panel,
    borderWidth: StyleSheet.hairlineWidth,
  },
  segment: { flexDirection: "row", borderWidth: 1, borderRadius: radius.control, overflow: "hidden" },
  segmentItem: { minHeight: 36, paddingHorizontal: space[3], justifyContent: "center" },
  depth: { flexDirection: "row", gap: 2 },
  depthItem: { width: 36, height: 36, borderRadius: radius.control, alignItems: "center", justifyContent: "center" },
  count: { paddingHorizontal: space[2] },
  spacer: { flex: 1 },
  focus: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[2],
    minHeight: touch.min,
    paddingHorizontal: space[3],
    borderRadius: radius.panel,
    borderWidth: StyleSheet.hairlineWidth,
    alignSelf: "center",
    maxWidth: "100%",
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  flexShrink: { flexShrink: 1, flex: 1 },
  truncated: { textAlign: "center", marginBottom: space[2] },
  list: { paddingBottom: 120 },
  row: { flexDirection: "row", alignItems: "center", gap: space[3], minHeight: touch.row, paddingHorizontal: space[4], paddingVertical: space[2], borderBottomWidth: StyleSheet.hairlineWidth },
});
