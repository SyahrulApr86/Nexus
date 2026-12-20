import { CANVAS_IMAGE, canvasTitle, groupBackground, isNoteFile, type CanvasNode, type Rect } from "@nexus/core/canvas";
import { Image } from "expo-image";
import { FileText, FileWarning, Globe, LayoutDashboard } from "lucide-react-native";
import { memo } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Ellipse, Polygon, Rect as SvgRect } from "react-native-svg";
import {
  GestureDetector,
  useCompetingGestures,
  useExclusiveGestures,
  usePanGesture,
  useTapGesture,
} from "react-native-gesture-handler";
import type { SharedValue } from "react-native-reanimated";
import { attachmentUrl } from "@/api/canvas";
import { Icon } from "@/components/icon";
import { Text } from "@/components/text";
import { useNote } from "@/data/hooks";
import { canvasColor } from "@/theme/canvas-colors";
import { radius, space } from "@/theme/tokens";
import { useTheme } from "@/theme/theme";
import { MarkdownLite } from "@/components/markdown-lite";

export type CardHandlers = {
  onTap: (id: string) => void;
  onEdit: (id: string) => void;
  onDragStart: (id: string) => void;
  /** Movement in world units since the last call. */
  onDrag: (id: string, dx: number, dy: number) => void;
  onDragEnd: () => void;
  onResize: (id: string, rect: Rect) => void;
  onResizeEnd: () => void;
};

type Props = {
  node: CanvasNode;
  selected: boolean;
  /** The resolved note behind a file card ("Folder/Note.md"), for its title and preview. */
  noteId: string | null;
  serverUrl: string;
  cookie: string;
  k: SharedValue<number>;
  handlers: CardHandlers;
};

/**
 * One card on the canvas, at its place in world units. Tap selects it, a double tap edits it
 * (text, link, group label); a selected card drags with one finger, an unselected one after a
 * short press (so a quick drag on a card still pans the canvas). A selected card has a resize
 * handle at its bottom-right corner.
 */
export const CanvasCard = memo(function CanvasCard({ node, selected, noteId, serverUrl, cookie, k, handlers }: Props) {
  const { colors, scheme } = useTheme();
  const tint = canvasColor(node.color, scheme, colors.sheet);
  const group = node.type === "group";
  const shape = node.type === "text" && (node.nexusShape === "rectangle" || node.nexusShape === "ellipse" || node.nexusShape === "diamond") ? node.nexusShape : null;

  const tap = useTapGesture({ runOnJS: true, maxDistance: 10, onActivate: () => handlers.onTap(node.id) });
  const double = useTapGesture({ runOnJS: true, numberOfTaps: 2, maxDistance: 16, onActivate: () => handlers.onEdit(node.id) });
  const drag = usePanGesture({
    runOnJS: true,
    activateAfterLongPress: selected ? 0 : 280,
    minDistance: selected ? 4 : 0,
    onActivate: () => handlers.onDragStart(node.id),
    onUpdate: (e) => handlers.onDrag(node.id, e.changeX / k.get(), e.changeY / k.get()),
    onFinalize: () => handlers.onDragEnd(),
  });
  const gesture = useCompetingGestures(drag, useExclusiveGestures(double, tap));

  const resize = usePanGesture({
    runOnJS: true,
    minDistance: 0,
    onUpdate: (e) => {
      const kk = k.get();
      handlers.onResize(node.id, { x: node.x, y: node.y, width: node.width + e.translationX / kk, height: node.height + e.translationY / kk });
    },
    onFinalize: () => handlers.onResizeEnd(),
  });

  const edge = tint?.edge ?? (group ? colors.mist : colors.controlEdge);
  return (
    <View
      style={[styles.abs, { left: node.x, top: node.y, width: node.width, height: node.height }]}
      accessible
      accessibilityRole="button"
      accessibilityLabel={describe(node)}
      accessibilityState={{ selected }}
      accessibilityHint="Selects the card. The actions below the canvas edit, colour, connect or delete it."
      onAccessibilityTap={() => handlers.onTap(node.id)}
    >
      <GestureDetector gesture={gesture}>
        <View
          style={[
            styles.card,
            group ? styles.group : null,
            {
              borderColor: selected ? colors.accent : edge,
              borderWidth: selected ? 2 : shape ? 0 : 1,
              backgroundColor: shape ? "transparent" : group ? (tint?.wash ?? "transparent") : (tint?.wash ?? colors.raised),
            },
          ]}
        >
          {shape ? <Svg style={StyleSheet.absoluteFill} viewBox="0 0 100 100" preserveAspectRatio="none" pointerEvents="none">
            {shape === "ellipse" ? <Ellipse cx="50" cy="50" rx="49" ry="49" fill={tint?.wash ?? colors.raised} stroke={edge} /> : shape === "diamond" ? <Polygon points="50,1 99,50 50,99 1,50" fill={tint?.wash ?? colors.raised} stroke={edge} /> : <SvgRect x="1" y="1" width="98" height="98" rx="3" fill={tint?.wash ?? colors.raised} stroke={edge} />}
          </Svg> : null}
          {node.type === "text" ? (
            <View style={styles.pad}>
              <MarkdownLite text={node.text} />
            </View>
          ) : node.type === "file" ? (
            <FileBody file={node.file} noteId={noteId} serverUrl={serverUrl} cookie={cookie} />
          ) : node.type === "link" ? (
            <LinkBody url={node.url} />
          ) : (
            <GroupBody node={node} serverUrl={serverUrl} cookie={cookie} />
          )}
        </View>
      </GestureDetector>
      {group && node.label ? (
        <View style={[styles.groupLabel, { backgroundColor: colors.sheet }]} pointerEvents="none">
          <Text variant="label" tone="slate" numberOfLines={1}>
            {node.label}
          </Text>
        </View>
      ) : null}
      {selected ? (
        <GestureDetector gesture={resize}>
          <View style={styles.handleHit} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={[styles.handle, { backgroundColor: colors.accent, borderColor: colors.sheet }]} />
          </View>
        </GestureDetector>
      ) : null}
    </View>
  );
});

function describe(n: CanvasNode) {
  if (n.type === "text") return `${typeof n.nexusShape === "string" ? "Shape" : "Text card"}: ${n.text.slice(0, 120) || (typeof n.nexusShape === "string" ? n.nexusShape : "empty")}`;
  if (n.type === "file") return `${CANVAS_IMAGE.test(n.file) ? "Image" : "Note"} card: ${n.file}`;
  if (n.type === "link") return `Web page card: ${n.url}`;
  return `Group${n.label ? `: ${n.label}` : ""}`;
}

function FileBody({ file, noteId, serverUrl, cookie }: { file: string; noteId: string | null; serverUrl: string; cookie: string }) {
  if (CANVAS_IMAGE.test(file) && !isNoteFile(file))
    return (
      <Image
        source={{ uri: attachmentUrl(serverUrl, file), headers: cookie ? { Cookie: cookie } : undefined }}
        style={styles.fill}
        contentFit="contain"
        accessibilityIgnoresInvertColors
        transition={120}
      />
    );
  if (!isNoteFile(file))
    return (
      <View style={[styles.pad, styles.center]}>
        <Text variant="label" tone="slate" numberOfLines={2}>
          {file}
        </Text>
      </View>
    );
  return <NoteBody file={file} noteId={noteId} />;
}

/** A note card: its name, then the start of the note (fetched once and cached like any open note). */
function NoteBody({ file, noteId }: { file: string; noteId: string | null }) {
  const { colors } = useTheme();
  const note = useNote(noteId ?? undefined);
  const name = canvasTitle(file.replace(/\.md$/i, "").split("/").pop() ?? file);
  const isCanvas = /\.canvas$/i.test(file);
  return (
    <View style={styles.fill}>
      <View style={[styles.fileHead, { borderBottomColor: colors.hairline }]}>
        <Icon icon={isCanvas ? LayoutDashboard : noteId ? FileText : FileWarning} size={14} tone={noteId ? "fog" : "negative"} />
        <Text variant="label" numberOfLines={1} style={styles.flex}>
          {name}
        </Text>
      </View>
      <View style={styles.pad}>
        {!noteId ? (
          <Text variant="meta" tone="negative">
            Not found. It may have been moved or deleted.
          </Text>
        ) : isCanvas ? (
          <Text variant="meta" tone="fog">
            A canvas
          </Text>
        ) : note.data ? (
          <MarkdownLite text={stripFrontmatter(note.data.content)} maxLines={40} />
        ) : null}
      </View>
    </View>
  );
}

function LinkBody({ url }: { url: string }) {
  let host = url;
  try {
    host = new URL(url).hostname;
  } catch {
    // Not a valid address: shown as written.
  }
  return (
    <View style={[styles.pad, styles.linkBody]}>
      <Icon icon={Globe} size={18} tone="accentInk" />
      <Text variant="bodyMedium" numberOfLines={1}>
        {host}
      </Text>
      <Text variant="meta" tone="fog" numberOfLines={3}>
        {url}
      </Text>
    </View>
  );
}

function GroupBody({ node, serverUrl, cookie }: { node: Extract<CanvasNode, { type: "group" }>; serverUrl: string; cookie: string }) {
  const bg = groupBackground(node);
  if (!bg) return null;
  return (
    <Image
      source={{ uri: attachmentUrl(serverUrl, bg.path), headers: cookie ? { Cookie: cookie } : undefined }}
      style={[styles.fill, { opacity: 0.85 }]}
      contentFit={bg.style === "ratio" ? "contain" : "cover"}
      accessibilityIgnoresInvertColors
    />
  );
}

const stripFrontmatter = (s: string) => s.replace(/^---\n[\s\S]*?\n---\n?/, "");

const styles = StyleSheet.create({
  abs: { position: "absolute" },
  card: { flex: 1, borderRadius: radius.panel, overflow: "hidden" },
  group: { borderRadius: radius.panel + 4 },
  pad: { padding: space[3] },
  fill: { flex: 1 },
  flex: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  fileHead: { flexDirection: "row", alignItems: "center", gap: space[2], paddingHorizontal: space[3], paddingVertical: space[2], borderBottomWidth: StyleSheet.hairlineWidth },
  linkBody: { gap: space[1] },
  groupLabel: { position: "absolute", left: 0, top: -26, paddingHorizontal: space[2], paddingVertical: 2, borderRadius: radius.key, maxWidth: "100%" },
  handleHit: { position: "absolute", right: -22, bottom: -22, width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  handle: { width: 16, height: 16, borderRadius: 8, borderWidth: 2 },
});
