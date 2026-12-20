import { MenuView, type MenuAction } from "@react-native-menu/menu";
import {
  BACKGROUND_STYLES,
  bestSides,
  CANVAS_COLORS,
  canvasTitle,
  groupBackground,
  isNoteFile,
  newCanvasId,
  normalizeWebUrl,
  parseCanvas,
  type CanvasEdge,
  type CanvasNode,
  type Rect,
} from "@nexus/core/canvas";
import { withGroupContents } from "@nexus/core/canvas-reducer";
import { router, Stack, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { FileWarning, LayoutDashboard, ListTree, Maximize, Minus, Plus, Redo2, Undo2, X } from "lucide-react-native";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { NoteDetail } from "@/api/types";
import { Button } from "@/components/button";
import { CanvasBoard, type BoardHandle } from "@/components/canvas/canvas-board";
import type { CardHandlers } from "@/components/canvas/canvas-card";
import { EditSheet, ImagePickerSheet, NotePickerSheet, OutlineSheet, summary, useCookie } from "@/components/canvas/canvas-sheets";
import { Icon } from "@/components/icon";
import { IconButton } from "@/components/icon-button";
import { SaveStatus } from "@/components/save-status";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Text } from "@/components/text";
import { useCanvas } from "@/canvas/use-canvas";
import { fileFor, freeSpot, noteIdsByFile } from "@/canvas/place";
import { useNote, useTree } from "@/data/hooks";
import { haptic } from "@/lib/haptics";
import { parentOf } from "@/lib/tree";
import { radius, space, touch } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";

/**
 * A .canvas note (JSON Canvas, as Obsidian writes it), viewed and edited at parity with the web
 * canvas: text, note, image, web page and group cards; connections with labels, colours and
 * arrows; group backgrounds; undo and redo; an outline; zoom to fit. Saves through the same
 * session as text notes (autosave, offline, live merge, compare sheet).
 */
export default function CanvasScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const note = useNote(id);
  if (note.isPending) return (<><Stack.Screen options={{ title: "" }} /><LoadingState label="Opening canvas" /></>);
  if (note.isError || !note.data)
    return (
      <>
        <Stack.Screen options={{ title: "" }} />
        <ErrorState message={note.error?.message ?? "This canvas is gone."} onRetry={() => void note.refetch()} />
      </>
    );
  const parsed = parseCanvas(note.data.content);
  if (!parsed.ok) return <BrokenCanvas note={note.data} error={parsed.error} />;
  return <Board key={note.data.id} note={note.data} />;
}

function BrokenCanvas({ note, error }: { note: NoteDetail; error: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.root, styles.brokenWrap, { backgroundColor: colors.sheet }]}>
      <Stack.Screen options={{ title: canvasTitle(note.name) }} />
      <View style={[styles.broken, { borderColor: colors.hairline }]} accessibilityRole="alert">
        <Icon icon={FileWarning} tone="negative" />
        <View style={styles.flex}>
          <Text variant="bodyMedium">This canvas can’t be shown</Text>
          <Text variant="meta" tone="slate">
            {error} Nothing was changed. Open it as text to fix it, or restore an earlier version from its history.
          </Text>
        </View>
      </View>
      <Button label="Open as text" variant="primary" onPress={() => router.replace({ pathname: "/note/[id]", params: { id: note.id, text: "1" } })} />
    </View>
  );
}

type Editing =
  | { kind: "text"; id: string }
  | { kind: "label"; id: string }
  | { kind: "url"; id: string | null }
  | { kind: "edgeLabel"; id: string }
  | null;

function Board({ note }: { note: NoteDetail }) {
  const { colors, scheme } = useTheme();
  const { state, dispatch, saveState, remoteBroken } = useCanvas(note);
  const tree = useTree();
  const { serverUrl, cookie } = useCookie();
  const board = useRef<BoardHandle>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [picker, setPicker] = useState<"note" | "image" | { background: string } | null>(null);
  const [outline, setOutline] = useState(false);
  const stateRef = useRef(state);
  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);

  const doc = state.doc;
  const noteIds = useMemo(() => noteIdsByFile(tree.data?.notes ?? []), [tree.data]);
  const names = useMemo(() => new Map(doc.nodes.map((n) => [n.id, summary(n).slice(0, 40)])), [doc.nodes]);
  const sel = state.selection;
  const selectedNode = sel.length === 1 ? doc.nodes.find((n) => n.id === sel[0]) : undefined;
  const selectedEdge = sel.length === 1 ? doc.edges.find((e) => e.id === sel[0]) : undefined;

  const select = useCallback((ids: string[]) => dispatch({ type: "select", ids }), [dispatch]);

  const connect = useCallback(
    (from: string, to: string) => {
      const d = stateRef.current.doc;
      const a = d.nodes.find((n) => n.id === from);
      const b = d.nodes.find((n) => n.id === to);
      if (!a || !b || a.id === b.id) return;
      const [sa, sb] = bestSides(a, b);
      const edge: CanvasEdge = { id: newCanvasId(), fromNode: from, fromSide: sa, toNode: to, toSide: sb };
      dispatch({ type: "addEdge", edge, select: false });
      haptic.success();
    },
    [dispatch],
  );

  const resizing = useRef(false);
  const handlers = useMemo<CardHandlers & { onTapEdge: (id: string) => void; onTapEmpty: () => void }>(
    () => ({
      onTap: (nid) => {
        if (connectFromRef.current) {
          const from = connectFromRef.current;
          setConnectFrom(null);
          connectFromRef.current = null;
          if (from !== nid) connect(from, nid);
          return;
        }
        haptic.tap();
        select([nid]);
      },
      onEdit: (nid) => {
        const n = stateRef.current.doc.nodes.find((x) => x.id === nid);
        if (!n) return;
        select([nid]);
        if (n.type === "text") setEditing({ kind: "text", id: nid });
        else if (n.type === "group") setEditing({ kind: "label", id: nid });
        else if (n.type === "link") setEditing({ kind: "url", id: nid });
        else if (n.type === "file") openFile(n.file);
      },
      onDragStart: (nid) => {
        const s = stateRef.current;
        if (!s.selection.includes(nid)) {
          haptic.heavy();
          dispatch({ type: "select", ids: [nid] });
        }
        dispatch({ type: "begin" });
      },
      onDrag: (nid, dx, dy) => {
        const s = stateRef.current;
        const ids = s.selection.includes(nid) ? s.selection : [nid];
        dispatch({ type: "move", ids: withGroupContents(s.doc, ids), dx, dy, transient: true });
      },
      onDragEnd: () => dispatch({ type: "end" }),
      onResize: (nid, rect) => {
        if (!resizing.current) {
          resizing.current = true;
          dispatch({ type: "begin" });
        }
        dispatch({ type: "resize", id: nid, rect, transient: true });
      },
      onResizeEnd: () => {
        resizing.current = false;
        dispatch({ type: "end" });
      },
      onTapEdge: (eid) => {
        haptic.tap();
        select([eid]);
      },
      onTapEmpty: () => {
        if (connectFromRef.current) {
          setConnectFrom(null);
          connectFromRef.current = null;
        } else if (stateRef.current.selection.length) select([]);
      },
    }),
    [connect, dispatch, select],
  );
  const connectFromRef = useRef<string | null>(null);

  const noteIdsRef = useRef(noteIds);
  useLayoutEffect(() => {
    noteIdsRef.current = noteIds;
  }, [noteIds]);
  function openFile(file: string) {
    const nid = noteIdsRef.current.get(file.toLowerCase());
    if (nid && isNoteFile(file)) router.push({ pathname: "/note/[id]", params: { id: nid } });
  }

  const add = (node: CanvasNode, edit?: Editing) => {
    dispatch({ type: "addNode", node });
    haptic.success();
    setTimeout(() => board.current?.reveal(node), 0);
    if (edit) setEditing(edit);
  };
  const place = (size: { width: number; height: number }): Rect => freeSpot(stateRef.current.doc.nodes, board.current?.centre() ?? { x: 0, y: 0 }, size);
  const addText = () => {
    const nid = newCanvasId();
    add({ id: nid, type: "text", text: "", ...place({ width: 260, height: 140 }) }, { kind: "text", id: nid });
  };
  const addShape = (shape: "rectangle" | "ellipse" | "diamond") => {
    add({ id: newCanvasId(), type: "text", text: "", nexusShape: shape, ...place({ width: 220, height: 140 }) });
  };
  const addGroup = () => {
    const nodes = doc.nodes.filter((n) => sel.includes(n.id));
    let rect: Rect;
    if (nodes.length) {
      const x0 = Math.min(...nodes.map((n) => n.x));
      const y0 = Math.min(...nodes.map((n) => n.y));
      const x1 = Math.max(...nodes.map((n) => n.x + n.width));
      const y1 = Math.max(...nodes.map((n) => n.y + n.height));
      rect = { x: x0 - 40, y: y0 - 40, width: x1 - x0 + 80, height: y1 - y0 + 80 };
    } else rect = place({ width: 480, height: 320 });
    const nid = newCanvasId();
    add({ id: nid, type: "group", label: "", ...rect }, { kind: "label", id: nid });
  };

  const removeSelection = async () => {
    if (!sel.length) return;
    haptic.warning();
    dispatch({ type: "remove", ids: sel });
  };

  const colorActions = (current: string | undefined): MenuAction[] => [
    { id: "color:", title: "No color", state: !current ? "on" : "off" },
    ...CANVAS_COLORS.map((c) => ({ id: `color:${c.id}`, title: c.name, state: current === c.id ? ("on" as const) : ("off" as const) })),
  ];

  const editingNode = editing && editing.kind !== "url" && editing.kind !== "edgeLabel" ? doc.nodes.find((n) => n.id === editing.id) : undefined;
  const editingEdge = editing?.kind === "edgeLabel" ? doc.edges.find((e) => e.id === editing.id) : undefined;
  const editingLink = editing?.kind === "url" && editing.id ? doc.nodes.find((n) => n.id === editing.id) : undefined;

  const header = (
    <Stack.Screen
      options={{
        title: canvasTitle(note.name),
        headerRight: () => (
          <View style={styles.headerActions}>
            <IconButton label="Undo" icon={Undo2} disabled={!state.past.length} onPress={() => dispatch({ type: "undo" })} />
            <IconButton label="Redo" icon={Redo2} disabled={!state.future.length} onPress={() => dispatch({ type: "redo" })} />
            <MenuView
              title="Add to canvas"
              themeVariant={scheme}
              actions={[
                { id: "text", title: "Text card", image: Platform.select({ ios: "text.alignleft" }) },
                { id: "note", title: "Note card…", image: Platform.select({ ios: "doc.text" }) },
                { id: "image", title: "Image…", image: Platform.select({ ios: "photo" }) },
                { id: "link", title: "Web link card…", image: Platform.select({ ios: "globe" }) },
                { id: "group", title: sel.length ? "Group the selection" : "Group", image: Platform.select({ ios: "rectangle.dashed" }) },
                { id: "rectangle", title: "Rectangle", image: Platform.select({ ios: "rectangle" }) },
                { id: "ellipse", title: "Ellipse", image: Platform.select({ ios: "circle" }) },
                { id: "diamond", title: "Diamond", image: Platform.select({ ios: "diamond" }) },
              ]}
              onPressAction={({ nativeEvent }) => {
                const e = nativeEvent.event;
                if (e === "text") addText();
                else if (e === "note") setPicker("note");
                else if (e === "image") setPicker("image");
                else if (e === "link") setEditing({ kind: "url", id: null });
                else if (e === "group") addGroup();
                else if (e === "rectangle" || e === "ellipse" || e === "diamond") addShape(e);
              }}
            >
              <View style={styles.menuButton} accessible accessibilityRole="button" accessibilityLabel="Add to canvas">
                <Icon icon={Plus} size={22} tone="accentInk" />
              </View>
            </MenuView>
          </View>
        ),
      }}
    />
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.sheet }]}>
      {header}
      <SaveStatus state={saveState} folder={parentOf(note.path)} noteId={note.id} />
      {doc.rest?.nexusDrawing ? (
        <View style={[styles.banner, { backgroundColor: colors.raised, borderColor: colors.hairline }]}>
          <Text variant="label" tone="slate">This canvas also contains a drawing. Open it on the web to view or edit the drawing.</Text>
        </View>
      ) : null}
      {remoteBroken ? (
        <View style={[styles.banner, { backgroundColor: colors.raised, borderColor: colors.negative }]} accessibilityRole="alert">
          <Text variant="label" tone="negative">
            A newer version of this canvas is not valid JSON Canvas, so this one is kept. Open it as text on the web to fix it.
          </Text>
        </View>
      ) : null}
      <View style={styles.flex}>
        {doc.nodes.length ? (
          <CanvasBoard ref={board} doc={doc} selection={sel} noteIds={noteIds} names={names} serverUrl={serverUrl} cookie={cookie} handlers={handlers} />
        ) : (
          <EmptyState icon={LayoutDashboard} title="An empty canvas" body="Add text, notes, images and web pages, then connect them." action={{ label: "Add a text card", onPress: addText }} />
        )}
        {doc.nodes.length ? (
          <View style={[styles.zoom, { backgroundColor: colors.raised, borderColor: colors.hairline }]}>
            <IconButton label="Outline" icon={ListTree} onPress={() => setOutline(true)} />
            <IconButton label="Zoom out" icon={Minus} onPress={() => board.current?.zoomBy(1 / 1.4)} />
            <IconButton label="Zoom in" icon={Plus} onPress={() => board.current?.zoomBy(1.4)} />
            <IconButton label="Zoom to fit" icon={Maximize} onPress={() => board.current?.fit()} />
          </View>
        ) : null}
      </View>

      <SafeAreaView edges={["bottom"]} style={{ backgroundColor: colors.raised }}>
        {connectFrom ? (
          <View style={[styles.actions, { borderTopColor: colors.hairline }]} accessibilityLiveRegion="polite">
            <Text variant="label" style={styles.flex}>
              Tap the card to connect “{names.get(connectFrom)}” to
            </Text>
            <IconButton label="Cancel connecting" icon={X} onPress={() => setConnectFrom(null)} />
          </View>
        ) : selectedNode ? (
          <ScrollView horizontal contentContainerStyle={styles.actions} style={[styles.actionsWrap, { borderTopColor: colors.hairline }]} keyboardShouldPersistTaps="handled">
            {selectedNode.type === "text" ? <Action label="Edit text" onPress={() => setEditing({ kind: "text", id: selectedNode.id })} /> : null}
            {selectedNode.type === "group" ? <Action label="Rename" onPress={() => setEditing({ kind: "label", id: selectedNode.id })} /> : null}
            {selectedNode.type === "file" && isNoteFile(selectedNode.file) ? <Action label="Open note" onPress={() => openFile(selectedNode.file)} /> : null}
            {selectedNode.type === "link" ? (
              <>
                <Action label="Open link" onPress={() => void WebBrowser.openBrowserAsync(selectedNode.url)} />
                <Action label="Edit link" onPress={() => setEditing({ kind: "url", id: selectedNode.id })} />
              </>
            ) : null}
            <ColorMenu
              actions={colorActions(selectedNode.color)}
              onPick={(c) => dispatch({ type: "updateNode", id: selectedNode.id, patch: { color: c } })}
            />
            <Action label="Connect to…" onPress={() => {
              connectFromRef.current = selectedNode.id;
              setConnectFrom(selectedNode.id);
            }} />
            {selectedNode.type === "group" ? (
              <MenuView
                title="Background"
                themeVariant={scheme}
                actions={[
                  { id: "pick", title: selectedNode.background ? "Change image…" : "Background image…" },
                  ...(selectedNode.background
                    ? [
                        ...BACKGROUND_STYLES.map((b) => ({ id: `style:${b.id}`, title: b.name, state: (groupBackground(selectedNode)?.style ?? "cover") === b.id ? ("on" as const) : ("off" as const) })),
                        { id: "remove", title: "Remove background image", attributes: { destructive: true } },
                      ]
                    : []),
                ]}
                onPressAction={({ nativeEvent }) => {
                  const e = nativeEvent.event;
                  if (e === "pick") setPicker({ background: selectedNode.id });
                  else if (e === "remove") dispatch({ type: "updateNode", id: selectedNode.id, patch: { background: undefined, backgroundStyle: undefined } });
                  else if (e.startsWith("style:")) {
                    const st = e.slice(6);
                    dispatch({ type: "updateNode", id: selectedNode.id, patch: { backgroundStyle: st === "cover" ? undefined : st } });
                  }
                }}
              >
                <ActionLook label="Background" />
              </MenuView>
            ) : null}
            <Action label="Duplicate" onPress={() => dispatch({ type: "duplicate", ids: sel })} />
            <Action label="Delete" danger onPress={() => void removeSelection()} />
          </ScrollView>
        ) : selectedEdge ? (
          <ScrollView horizontal contentContainerStyle={styles.actions} style={[styles.actionsWrap, { borderTopColor: colors.hairline }]}>
            <Action label={selectedEdge.label ? "Edit label" : "Add label"} onPress={() => setEditing({ kind: "edgeLabel", id: selectedEdge.id })} />
            <ColorMenu actions={colorActions(selectedEdge.color)} onPick={(c) => dispatch({ type: "updateEdge", id: selectedEdge.id, patch: { color: c } })} />
            <Action
              label={(selectedEdge.toEnd ?? "arrow") === "arrow" ? "Arrow at end ✓" : "Arrow at end"}
              onPress={() => dispatch({ type: "updateEdge", id: selectedEdge.id, patch: { toEnd: (selectedEdge.toEnd ?? "arrow") === "arrow" ? "none" : "arrow" } })}
            />
            <Action
              label={selectedEdge.fromEnd === "arrow" ? "Arrow at start ✓" : "Arrow at start"}
              onPress={() => dispatch({ type: "updateEdge", id: selectedEdge.id, patch: { fromEnd: selectedEdge.fromEnd === "arrow" ? "none" : "arrow" } })}
            />
            <Action label="Delete connection" danger onPress={() => void removeSelection()} />
          </ScrollView>
        ) : sel.length > 1 ? (
          <ScrollView horizontal contentContainerStyle={styles.actions} style={[styles.actionsWrap, { borderTopColor: colors.hairline }]}>
            <Text variant="label" tone="slate" style={styles.count}>
              {sel.length} selected
            </Text>
            <Action label="Group" onPress={addGroup} />
            <Action label="Duplicate" onPress={() => dispatch({ type: "duplicate", ids: sel })} />
            <Action label="Delete" danger onPress={() => void removeSelection()} />
          </ScrollView>
        ) : doc.nodes.length ? (
          <View style={[styles.actions, { borderTopColor: colors.hairline }]}>
            <Text variant="meta" tone="fog" style={styles.flex}>
              Tap a card to select it. Hold to drag. Pinch to zoom.
            </Text>
            <Action label="Select all" onPress={() => select(doc.nodes.map((n) => n.id))} />
          </View>
        ) : null}
      </SafeAreaView>

      <EditSheet
        visible={editing?.kind === "text"}
        title="Edit text"
        label="Card text"
        multiline
        placeholder="Write in markdown"
        initial={editingNode?.type === "text" ? editingNode.text : ""}
        onClose={() => setEditing(null)}
        onSave={(v) => {
          if (editing?.kind === "text") dispatch({ type: "updateNode", id: editing.id, patch: { text: v }, coalesce: "text" });
          setEditing(null);
        }}
      />
      <EditSheet
        visible={editing?.kind === "label"}
        title="Group name"
        label="Group name"
        placeholder="Untitled group"
        initial={editingNode?.type === "group" ? (editingNode.label ?? "") : ""}
        onClose={() => setEditing(null)}
        onSave={(v) => {
          if (editing?.kind === "label") dispatch({ type: "updateNode", id: editing.id, patch: { label: v.trim() || undefined } });
          setEditing(null);
        }}
      />
      <EditSheet
        visible={editing?.kind === "edgeLabel"}
        title="Connection label"
        label="Connection label"
        placeholder="No label"
        initial={editingEdge?.label ?? ""}
        onClose={() => setEditing(null)}
        onSave={(v) => {
          if (editing?.kind === "edgeLabel") dispatch({ type: "updateEdge", id: editing.id, patch: { label: v.trim() || undefined } });
          setEditing(null);
        }}
      />
      <EditSheet
        visible={editing?.kind === "url"}
        title={editing?.kind === "url" && editing.id ? "Edit link" : "Add web link"}
        label="Web address"
        keyboard="url"
        placeholder="https://example.org"
        initial={editingLink?.type === "link" ? editingLink.url : ""}
        validate={(v) => (normalizeWebUrl(v) ? null : "Enter a web address that starts with https:// or http://")}
        onClose={() => setEditing(null)}
        onSave={(v) => {
          const url = normalizeWebUrl(v)!;
          if (editing?.kind === "url" && editing.id) dispatch({ type: "updateNode", id: editing.id, patch: { url } });
          else add({ id: newCanvasId(), type: "link", url, ...place({ width: 400, height: 120 }) });
          setEditing(null);
        }}
      />
      <NotePickerSheet
        visible={picker === "note"}
        onClose={() => setPicker(null)}
        onPick={(path) => {
          setPicker(null);
          add({ id: newCanvasId(), type: "file", file: fileFor(path), ...place({ width: 400, height: 400 }) });
        }}
      />
      <ImagePickerSheet
        visible={picker === "image" || (typeof picker === "object" && picker !== null)}
        title={typeof picker === "object" && picker ? "Background image" : "Add an image"}
        onClose={() => setPicker(null)}
        onPick={(path) => {
          const target = picker;
          setPicker(null);
          if (typeof target === "object" && target) dispatch({ type: "updateNode", id: target.background, patch: { background: path } });
          else add({ id: newCanvasId(), type: "file", file: path, ...place({ width: 400, height: 300 }) });
        }}
      />
      <OutlineSheet
        visible={outline}
        nodes={doc.nodes}
        onClose={() => setOutline(false)}
        onPick={(n) => {
          setOutline(false);
          select([n.id]);
          setTimeout(() => board.current?.reveal(n), 250);
        }}
      />
    </View>
  );

}

function Action({ label, onPress, danger }: { label: string; onPress: () => void; danger?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.action, { borderColor: danger ? colors.negative : colors.controlEdge }, pressed && { backgroundColor: colors.active }]}
    >
      <Text variant="label" tone={danger ? "negative" : "text"}>
        {label}
      </Text>
    </Pressable>
  );
}

/** What a menu's trigger looks like in the action bar (the menu itself handles the press). */
function ActionLook({ label }: { label: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.action, { borderColor: colors.controlEdge }]} accessible accessibilityRole="button" accessibilityLabel={label}>
      <Text variant="label">{label}</Text>
    </View>
  );
}

function ColorMenu({ actions, onPick }: { actions: MenuAction[]; onPick: (c: string | undefined) => void }) {
  const { scheme } = useTheme();
  return (
    <MenuView title="Color" themeVariant={scheme} actions={actions} onPressAction={({ nativeEvent }) => onPick(nativeEvent.event.slice(6) || undefined)}>
      <ActionLook label="Color" />
    </MenuView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  headerActions: { flexDirection: "row", alignItems: "center" },
  menuButton: { width: touch.min, height: touch.min, alignItems: "center", justifyContent: "center" },
  brokenWrap: { padding: space[5], gap: space[4] },
  broken: { flexDirection: "row", gap: space[3], padding: space[4], borderWidth: 1, borderRadius: radius.panel },
  banner: { margin: space[3], padding: space[3], borderWidth: 1, borderRadius: radius.panel },
  zoom: { position: "absolute", right: space[3], bottom: space[3], flexDirection: "row", borderRadius: radius.panel, borderWidth: StyleSheet.hairlineWidth },
  actionsWrap: { borderTopWidth: StyleSheet.hairlineWidth, flexGrow: 0 },
  actions: { flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: space[3], paddingVertical: space[2], minHeight: touch.min + space[4] },
  action: { minHeight: touch.min - 4, paddingHorizontal: space[3], borderWidth: 1, borderRadius: radius.control, justifyContent: "center" },
  count: { paddingHorizontal: space[1] },
});
