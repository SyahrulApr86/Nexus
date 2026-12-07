import { boundsOf, intersects, placeEdges, type CanvasDoc, type Rect } from "@nexus/core/canvas";
import { useImperativeHandle, useMemo, useState, type Ref } from "react";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { useTheme } from "@/theme/theme";
import { CanvasCard, type CardHandlers } from "./canvas-card";
import { CanvasEdges, EdgeKnobs } from "./canvas-edges";

export type BoardHandle = {
  fit: () => void;
  zoomBy: (f: number) => void;
  /** Bring a card into view (outline, a new card). */
  reveal: (r: Rect) => void;
  /** The middle of the screen in world units, where new cards go. */
  centre: () => { x: number; y: number };
};

type Props = {
  doc: CanvasDoc;
  selection: string[];
  /** Note id per file card path ("Folder/Note.md"), resolved from the vault tree. */
  noteIds: Map<string, string>;
  names: Map<string, string>;
  serverUrl: string;
  cookie: string;
  handlers: CardHandlers & { onTapEdge: (id: string) => void; onTapEmpty: () => void };
  ref?: Ref<BoardHandle>;
};

const MIN_K = 0.15;
const MAX_K = 3;

/**
 * The canvas paper: cards at their places in world units inside one transformed view, so pan and
 * pinch (shared values, UI thread) move everything at once. Groups sit under the connections,
 * cards above them, as on the web.
 */
export function CanvasBoard({ doc, selection, noteIds, names, serverUrl, cookie, handlers, ref }: Props) {
  const { colors } = useTheme();
  const reduce = useReducedMotion();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const tx = useSharedValue(40);
  const ty = useSharedValue(40);
  const k = useSharedValue(1);
  const [placed, setPlaced] = useState(false);

  const selected = useMemo(() => new Set(selection), [selection]);
  const edges = useMemo(() => placeEdges(doc, names), [doc, names]);
  const bounds = useMemo(() => {
    const pts = edges.flatMap((e) => [e.geo.from, e.geo.to, e.geo.c1, e.geo.c2]).map((p) => ({ x: p.x, y: p.y, width: 0, height: 0 }));
    return boundsOf([...doc.nodes, ...pts]) ?? { x: 0, y: 0, width: 1, height: 1 };
  }, [doc.nodes, edges]);
  const groups = doc.nodes.filter((n) => n.type === "group");
  const cards = doc.nodes.filter((n) => n.type !== "group");

  const go = (x: number, y: number, kk: number, animate: boolean) => {
    const t = (v: number) => (animate && !reduce ? withTiming(v, { duration: 260 }) : v);
    k.set(t(kk));
    tx.set(t(x));
    ty.set(t(y));
  };
  const fitTo = (r: Rect | null, animate: boolean, maxK = 1.2) => {
    if (!r || !size.w) return;
    const pad = 32;
    const kk = Math.max(MIN_K, Math.min(maxK, Math.min((size.w - pad * 2) / Math.max(1, r.width), (size.h - pad * 2) / Math.max(1, r.height))));
    go(size.w / 2 - (r.x + r.width / 2) * kk, size.h / 2 - (r.y + r.height / 2) * kk, kk, animate);
  };

  useImperativeHandle(
    ref,
    () => ({
      fit: () => fitTo(boundsOf(doc.nodes), true),
      zoomBy: (f) => {
        const k0 = k.get();
        const next = Math.max(MIN_K, Math.min(MAX_K, k0 * f));
        const cx = size.w / 2;
        const cy = size.h / 2;
        go(cx - (cx - tx.get()) * (next / k0), cy - (cy - ty.get()) * (next / k0), next, true);
      },
      reveal: (r) => {
        const kk = k.get();
        const view = { x: -tx.get() / kk, y: -ty.get() / kk, width: size.w / kk, height: size.h / kk };
        if (!intersects(view, r) || r.width * kk > size.w || r.height * kk > size.h) fitTo(r, true, 1);
        else go(size.w / 2 - (r.x + r.width / 2) * kk, size.h / 2 - (r.y + r.height / 2) * kk, kk, true);
      },
      centre: () => {
        const kk = k.get();
        return { x: (size.w / 2 - tx.get()) / kk, y: (size.h / 2 - ty.get()) / kk };
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc.nodes, size, reduce],
  );

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize({ w: width, h: height });
    if (!placed && width) {
      setPlaced(true);
      const b = boundsOf(doc.nodes);
      if (b) {
        const pad = 32;
        const kk = Math.max(MIN_K, Math.min(1, Math.min((width - pad * 2) / Math.max(1, b.width), (height - pad * 2) / Math.max(1, b.height))));
        go(width / 2 - (b.x + b.width / 2) * kk, height / 2 - (b.y + b.height / 2) * kk, kk, false);
      }
    }
  };

  const pan = usePanGesture({
    maxPointers: 2,
    onUpdate: (e) => {
      "worklet";
      tx.set(tx.get() + e.changeX);
      ty.set(ty.get() + e.changeY);
    },
  });
  const pinch = usePinchGesture({
    onUpdate: (e) => {
      "worklet";
      const k0 = k.get();
      const next = Math.max(MIN_K, Math.min(MAX_K, k0 * e.scaleChange));
      const r = next / k0;
      tx.set(e.focalX - (e.focalX - tx.get()) * r);
      ty.set(e.focalY - (e.focalY - ty.get()) * r);
      k.set(next);
    },
  });
  const tapEmpty = useTapGesture({
    runOnJS: true,
    maxDistance: 10,
    onActivate: (e) => {
      // A tap that a card or a connection's knob took is not a tap on the paper.
      const kk = k.get();
      const p = { x: (e.x - tx.get()) / kk, y: (e.y - ty.get()) / kk, width: 0, height: 0 };
      const hitCard = cards.some((n) => p.x >= n.x && p.x <= n.x + n.width && p.y >= n.y && p.y <= n.y + n.height);
      const hitKnob = edges.some((ed) => Math.abs(ed.geo.mid.x - p.x) < 24 / kk && Math.abs(ed.geo.mid.y - p.y) < 24 / kk);
      const hitGroup = groups.some((n) => p.x >= n.x && p.x <= n.x + n.width && p.y >= n.y && p.y <= n.y + n.height);
      if (!hitCard && !hitKnob && !hitGroup) handlers.onTapEmpty();
    },
  });
  const gesture = useSimultaneousGestures(pan, pinch, tapEmpty);

  const world = useAnimatedStyle(() => ({ transform: [{ translateX: tx.get() }, { translateY: ty.get() }, { scale: k.get() }] }));

  const card = (n: CanvasDoc["nodes"][number]) => (
    <CanvasCard
      key={n.id}
      node={n}
      selected={selected.has(n.id)}
      noteId={n.type === "file" ? (noteIds.get(n.file.toLowerCase()) ?? null) : null}
      serverUrl={serverUrl}
      cookie={cookie}
      k={k}
      handlers={handlers}
    />
  );

  return (
    <GestureDetector gesture={gesture}>
      <View style={[styles.fill, { backgroundColor: colors.sheet }]} onLayout={onLayout} collapsable={false}>
        <Animated.View style={[styles.world, world]}>
          {groups.map(card)}
          <CanvasEdges edges={edges} bounds={bounds} selected={selected} />
          {cards.map(card)}
          <EdgeKnobs edges={edges} selected={selected} onTap={handlers.onTapEdge} />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: "hidden" },
  world: { position: "absolute", left: 0, top: 0, width: 1, height: 1, transformOrigin: "0 0", overflow: "visible" },
});
