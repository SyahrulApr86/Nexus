import type { SkFont, SkPicture } from "@shopify/react-native-skia";
import type { SharedValue } from "react-native-reanimated";
import { withTiming } from "react-native-reanimated";
import { recordGraph, type GraphColors } from "./draw";
import { GraphLayout, startZoom, type Display, type Forces, type GNode } from "./layout";

export const MIN_K = 0.1;
export const MAX_K = 5;
/** Finger reach around a dot, in screen points (a 44pt target around a dot of a few points). */
export const SLOP = 18;
/** Above this many nodes only what is on screen is recorded. */
const CULL_FROM = 600;

export type Camera = { tx: SharedValue<number>; ty: SharedValue<number>; k: SharedValue<number> };
export type EngineProps = {
  colors: GraphColors;
  active: string | null;
  font: SkFont | null;
  reduceMotion: boolean;
  size: { w: number; h: number };
  onOpen: (id: string, ghost: boolean) => void;
  onFocus?: (node: { id: string; name: string; links: number } | null) => void;
};

/**
 * The graph screen's engine, outside React: the layout, a frame loop on the JS thread (one tick
 * and one picture per frame while the layout moves, or after the camera moved), and what the
 * gestures do. The camera lives in shared values the UI thread applies; the engine reads them to
 * record pictures that match the zoom, cull off-screen nodes and hit-test fingers.
 */
export class GraphEngine {
  readonly layout: GraphLayout;
  props: EngineProps;
  private dirty = true;
  private frame = 0;
  private alive = true;
  private placedCamera = false;
  focus: string | null = null;
  private drag: GNode | null = null;
  private perf = { n: 0, tick: 0, record: 0, worst: 0, since: 0 };

  constructor(
    display: Display,
    forces: Forces,
    props: EngineProps,
    private readonly cam: Camera,
    private readonly picture: SharedValue<SkPicture>,
  ) {
    this.layout = new GraphLayout(display, forces);
    this.props = props;
  }

  /** New props from the screen (theme, the note in focus, screen size…): redraw with them. */
  update(props: EngineProps) {
    this.props = props;
    this.kick();
  }

  destroy() {
    this.alive = false;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  revive() {
    this.alive = true;
  }

  /** Ask for a new picture on the next frame. */
  kick = () => {
    this.dirty = true;
    if (!this.frame && this.alive) this.frame = requestAnimationFrame(this.loop);
  };

  private draw() {
    const { size, active, colors, font } = this.props;
    const k = this.cam.k.get();
    let view = null;
    if (this.layout.nodes.length > CULL_FROM && size.w) {
      // What is on screen in world units, with half a screen of margin either way.
      const mx = size.w / k;
      const my = size.h / k;
      const cx = -this.cam.tx.get() / k;
      const cy = -this.cam.ty.get() / k;
      view = { x0: cx - mx, x1: cx + mx, y0: cy - my, y1: cy + my };
    }
    this.picture.set(recordGraph(this.layout, { k, view, focus: this.focus, active }, colors, font));
  }

  private loop = () => {
    this.frame = 0;
    if (!this.alive) return;
    const animate = !this.props.reduceMotion;
    const t0 = performance.now();
    const moving = this.layout.moving && animate;
    if (moving) this.layout.tick();
    const t1 = performance.now();
    if (moving || this.dirty) {
      this.dirty = false;
      this.draw();
    }
    const t2 = performance.now();
    if (__DEV__ && moving) this.measure(t0, t1, t2);
    if (this.layout.moving && animate) this.frame = requestAnimationFrame(this.loop);
  };

  /** Frame cost on the JS thread, logged every 2 s while the layout moves: `adb logcat | grep graph-perf`. */
  private measure(t0: number, t1: number, t2: number) {
    const p = this.perf;
    p.n++;
    p.tick += t1 - t0;
    p.record += t2 - t1;
    p.worst = Math.max(p.worst, t2 - t0);
    if (t2 - p.since > 2000) {
      console.log(
        `[graph-perf] nodes=${this.layout.nodes.length} links=${this.layout.links.length} frames=${p.n} tick=${(p.tick / p.n).toFixed(1)}ms record=${(p.record / p.n).toFixed(1)}ms worst=${p.worst.toFixed(1)}ms`,
      );
      Object.assign(p, { n: 0, tick: 0, record: 0, worst: 0, since: t2 });
    }
  }

  setView(view: Parameters<GraphLayout["setView"]>[0]) {
    const result = this.layout.setView(view);
    if (!this.placedCamera && this.layout.nodes.length) {
      this.placedCamera = true;
      this.cam.k.set(startZoom(this.layout.nodes.length));
    }
    if (result === "moved" && this.props.reduceMotion) {
      this.layout.settleNow();
      this.fit(false);
    }
    this.kick();
  }

  setDisplay(d: Display) {
    this.layout.setDisplay(d);
    if (this.props.reduceMotion) this.layout.settleNow();
    this.kick();
  }

  setForces(f: Forces) {
    this.layout.setForces(f);
    if (this.props.reduceMotion) this.layout.settleNow();
    this.kick();
  }

  private animateTo(sv: SharedValue<number>, v: number, ms: number, animate: boolean) {
    sv.set(animate && !this.props.reduceMotion ? withTiming(v, { duration: ms }) : v);
  }

  /** Frame the whole graph on screen. */
  fit(animate = true) {
    const b = this.layout.bounds();
    const { w, h } = this.props.size;
    if (!b || !w) return;
    const pad = 48;
    const k = Math.max(MIN_K, Math.min(2.5, Math.min((w - pad * 2) / Math.max(1, b.x1 - b.x0), (h - pad * 2) / Math.max(1, b.y1 - b.y0))));
    this.animateTo(this.cam.k, k, 280, animate);
    this.animateTo(this.cam.tx, (-(b.x0 + b.x1) / 2) * k, 280, animate);
    this.animateTo(this.cam.ty, (-(b.y0 + b.y1) / 2) * k, 280, animate);
  }

  zoomBy(f: number) {
    const k = this.cam.k.get();
    const next = Math.max(MIN_K, Math.min(MAX_K, k * f));
    const ratio = next / k;
    this.animateTo(this.cam.k, next, 200, true);
    this.animateTo(this.cam.tx, this.cam.tx.get() * ratio, 200, true);
    this.animateTo(this.cam.ty, this.cam.ty.get() * ratio, 200, true);
  }

  private toWorld(x: number, y: number) {
    const { w, h } = this.props.size;
    const k = this.cam.k.get();
    return { x: (x - w / 2 - this.cam.tx.get()) / k, y: (y - h / 2 - this.cam.ty.get()) / k };
  }

  private pickAt(x: number, y: number) {
    const p = this.toWorld(x, y);
    return this.layout.pick(p.x, p.y, SLOP / this.cam.k.get());
  }

  /** A tap: open the dot under the finger, or clear the focus on empty paper. Returns the node. */
  tap(x: number, y: number) {
    const n = this.pickAt(x, y);
    if (n) this.props.onOpen(n.id, n.ghost);
    else if (this.focus) {
      this.focus = null;
      this.props.onFocus?.(null);
      this.kick();
    }
    return n;
  }

  /** Press and hold: light the dot and its links, and start dragging it. */
  hold(x: number, y: number) {
    const n = this.pickAt(x, y);
    this.focus = n?.id ?? null;
    this.props.onFocus?.(n ? { id: n.id, name: n.name, links: this.layout.neighbors.get(n.id)?.size ?? 0 } : null);
    if (n) {
      this.drag = n;
      this.layout.grab(n, !this.props.reduceMotion);
    }
    this.kick();
    return n;
  }

  /** The finger moved while holding. Returns false when nothing is held (the caller pans instead). */
  holdMove(x: number, y: number) {
    const n = this.drag;
    if (!n) return false;
    const p = this.toWorld(x, y);
    this.layout.drag(n, p.x, p.y, !this.props.reduceMotion);
    this.kick();
    return true;
  }

  holdEnd() {
    if (this.drag) this.layout.release(this.drag);
    this.drag = null;
    this.kick();
  }
}
