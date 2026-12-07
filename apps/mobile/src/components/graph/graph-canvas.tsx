import { Canvas, Group, Picture, Skia, useFont } from "@shopify/react-native-skia";
import type { GraphViewModel } from "@nexus/core/graph";
import { useEffect, useImperativeHandle, useLayoutEffect, useState, type Ref } from "react";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import { useAnimatedReaction, useDerivedValue, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { GraphColors } from "@/graph/draw";
import { GraphEngine, MAX_K, MIN_K } from "@/graph/engine";
import type { Display, Forces } from "@/graph/layout";
import { haptic } from "@/lib/haptics";

export type GraphCanvasHandle = { fit: () => void; zoomBy: (f: number) => void };

type Props = {
  view: GraphViewModel;
  display: Display;
  forces: Forces;
  colors: GraphColors;
  /** The note the graph is about (local graph centre, or the note it was opened from). */
  active: string | null;
  reduceMotion: boolean;
  onOpen: (id: string, ghost: boolean) => void;
  /** Long-press focus changed: the screen names the node and its links. */
  onFocus?: (node: { id: string; name: string; links: number } | null) => void;
  ref?: Ref<GraphCanvasHandle>;
};

function emptyPicture() {
  const r = Skia.PictureRecorder();
  r.beginRecording(Skia.XYWHRect(0, 0, 1, 1));
  return r.finishRecordingAsPicture();
}

/**
 * The graph, drawn with Skia. The layout (d3-force) runs on the JS thread in GraphEngine, one tick
 * and one recorded picture per frame while it moves. The camera (pan, pinch) lives in shared
 * values applied on the UI thread, so moving around never waits for JS; after a camera move JS
 * records a picture whose line widths, labels and culling match the new zoom.
 *
 * Gestures: drag to pan, pinch to zoom, tap a dot to open it, press and hold a dot to light it and
 * its links, then move to drag it.
 */
export function GraphCanvas({ view, display, forces, colors, active, reduceMotion, onOpen, onFocus, ref }: Props) {
  const font = useFont(require("../../../assets/fonts/HankenGrotesk-Medium.ttf"), 24);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const k = useSharedValue(1);
  const [blank] = useState(emptyPicture);
  const picture = useSharedValue(blank);
  const [engine] = useState(
    () => new GraphEngine(display, forces, { colors, active, font, reduceMotion, size, onOpen, onFocus }, { tx, ty, k }, picture),
  );

  useLayoutEffect(() => {
    engine.update({ colors, active, font, reduceMotion, size, onOpen, onFocus });
  }, [engine, colors, active, font, reduceMotion, size, onOpen, onFocus]);

  useEffect(() => {
    engine.revive();
    return () => engine.destroy();
  }, [engine]);

  useEffect(() => engine.setView(view), [engine, view]);
  useEffect(() => engine.setDisplay(display), [engine, display]);
  useEffect(() => engine.setForces(forces), [engine, forces]);

  useImperativeHandle(ref, () => ({ fit: () => engine.fit(true), zoomBy: (f) => engine.zoomBy(f) }), [engine]);

  // A camera move asks JS for a picture that matches the new zoom (it is drawn scaled until then).
  const kick = engine.kick;
  useAnimatedReaction(
    () => [tx.get(), ty.get(), k.get()],
    (now, before) => {
      if (before && (now[0] !== before[0] || now[1] !== before[1] || now[2] !== before[2])) scheduleOnRN(kick);
    },
  );

  const transform = useDerivedValue(() => [{ translateX: size.w / 2 + tx.get() }, { translateY: size.h / 2 + ty.get() }, { scale: k.get() }]);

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
      const ratio = next / k0;
      // Zoom about the fingers: the world point under the focal point stays under it.
      const fx = e.focalX - size.w / 2;
      const fy = e.focalY - size.h / 2;
      tx.set(fx - (fx - tx.get()) * ratio);
      ty.set(fy - (fy - ty.get()) * ratio);
      k.set(next);
    },
  });

  const tap = useTapGesture({
    runOnJS: true,
    maxDistance: 12,
    onActivate: (e) => {
      if (engine.tap(e.x, e.y)) haptic.tap();
    },
  });

  const hold = usePanGesture({
    runOnJS: true,
    activateAfterLongPress: 350,
    onActivate: (e) => {
      if (engine.hold(e.x, e.y)) haptic.heavy();
    },
    onUpdate: (e) => {
      // Held on empty paper: pan, as a short press would have.
      if (!engine.holdMove(e.x, e.y)) {
        tx.set(tx.get() + e.changeX);
        ty.set(ty.get() + e.changeY);
      }
    },
    onFinalize: () => engine.holdEnd(),
  });

  const camera = useSimultaneousGestures(pan, pinch);
  const gesture = useCompetingGestures(hold, tap, camera);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize({ w: width, h: height });
  };

  return (
    <GestureDetector gesture={gesture}>
      <View style={styles.fill} onLayout={onLayout} collapsable={false}>
        {size.w > 0 ? (
          <Canvas style={styles.fill} pointerEvents="none">
            <Group transform={transform}>
              <Picture picture={picture} />
            </Group>
          </Canvas>
        ) : null}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
