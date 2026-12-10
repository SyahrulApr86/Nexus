import { PaintStyle, Skia, StrokeJoin, type SkFont, type SkPaint, type SkPicture } from "@shopify/react-native-skia";
import type { GroupColor } from "@nexus/core/graph";
import { labelRule, radius, shortName, type GraphLayout, type GNode } from "./layout";

/**
 * One frame of the graph as a Skia picture, in world units: links, dots, the ring around the
 * open note and labels. The web graph's look (blueprint line-art: slate dots on hairline links,
 * blue for the note you are on, orange for a tag search) and its batching: one path per colour,
 * never one draw call per node, so 5k-note vaults stay smooth. The screen applies the camera on
 * the UI thread, so a pan or pinch never waits for a new recording.
 */
export type GraphColors = {
  fg: string;
  node: string;
  label: string;
  accent: string;
  mark: string;
  edge: string;
  ghost: string;
  sheet: string;
  group: Record<GroupColor, string>;
};

export type Frame = {
  /** Zoom the frame is recorded for: line widths and text sizes are 1/k so they read the same on screen. */
  k: number;
  /** What is on screen in world units (with a margin); null draws everything. */
  view: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Long-pressed node: it and its neighbours stay lit, the rest dims. */
  focus: string | null;
  /** The note the graph was opened from (local graph centre). */
  active: string | null;
};

/** Paints and the recorder, made on first use (Skia is not ready while modules load on every platform). */
let tools: { recorder: ReturnType<typeof Skia.PictureRecorder>; fill: SkPaint; stroke: SkPaint; halo: SkPaint } | null = null;
function getTools() {
  if (tools) return tools;
  const fill = Skia.Paint();
  fill.setAntiAlias(true);
  const stroke = Skia.Paint();
  stroke.setAntiAlias(true);
  stroke.setStyle(PaintStyle.Stroke);
  const halo = Skia.Paint();
  halo.setAntiAlias(true);
  halo.setStyle(PaintStyle.Stroke);
  halo.setStrokeJoin(StrokeJoin.Round);
  tools = { recorder: Skia.PictureRecorder(), fill, stroke, halo };
  return tools;
}

const paintColor = (p: SkPaint, color: string, alpha = 1) => {
  p.setColor(Skia.Color(color));
  p.setAlphaf(alpha);
};

export function recordGraph(layout: GraphLayout, frame: Frame, colors: GraphColors, font: SkFont | null): SkPicture {
  const { recorder, fill, stroke, halo } = getTools();
  const { k, view, focus, active } = frame;
  const sizeBy = layout.display.sizeByLinks;
  const nodes = layout.nodes;
  const near = focus ? layout.neighbors.get(focus) : undefined;
  const canvas = recorder.beginRecording(Skia.XYWHRect(-1e6, -1e6, 2e6, 2e6));
  const visible = (n: GNode) => !view || (n.x >= view.x0 && n.x <= view.x1 && n.y >= view.y0 && n.y <= view.y1);

  // Links: one path per state.
  const plain = Skia.PathBuilder.Make();
  const lit = Skia.PathBuilder.Make();
  for (const l of layout.links) {
    const s = l.source as GNode;
    const t = l.target as GNode;
    if (s.x === undefined || t.x === undefined) continue;
    if (view && ((s.x < view.x0 && t.x < view.x0) || (s.x > view.x1 && t.x > view.x1) || (s.y < view.y0 && t.y < view.y0) || (s.y > view.y1 && t.y > view.y1)))
      continue;
    const p = focus && (s.id === focus || t.id === focus) ? lit : plain;
    p.moveTo(s.x, s.y);
    p.lineTo(t.x, t.y);
  }
  stroke.setStrokeWidth(layout.display.linkWidth / k);
  paintColor(stroke, colors.edge, focus ? 0.25 : 1);
  canvas.drawPath(plain.detach(), stroke);
  if (focus) {
    paintColor(stroke, colors.accent);
    canvas.drawPath(lit.detach(), stroke);
  }

  // Dots, batched by fill and dimming; ghosts (notes not created yet) hollow.
  const fills = new Map<string, ReturnType<typeof Skia.PathBuilder.Make>>();
  const hollow = [Skia.PathBuilder.Make(), Skia.PathBuilder.Make()];
  for (const n of nodes) {
    if (n.x === undefined || !visible(n)) continue;
    const dim = !!focus && n.id !== focus && !near?.has(n.id);
    const on = n.id === focus || n.id === active;
    const r = radius(n, sizeBy);
    if (n.ghost && !on) {
      hollow[dim ? 1 : 0].addCircle(n.x, n.y, r);
      continue;
    }
    const color = on ? colors.accent : n.tagged ? colors.mark : n.group ? colors.group[n.group] : colors.node;
    const key = `${dim ? 1 : 0}${color}`;
    let p = fills.get(key);
    if (!p) fills.set(key, (p = Skia.PathBuilder.Make()));
    // Under 3px on screen a square reads as a dot and is far cheaper to fill.
    if (r * k < 1.5) p.addRect(Skia.XYWHRect(n.x - r, n.y - r, 2 * r, 2 * r));
    else p.addCircle(n.x, n.y, r);
  }
  for (const [key, p] of fills) {
    paintColor(fill, key.slice(1), key[0] === "1" ? 0.2 : 1);
    canvas.drawPath(p.detach(), fill);
  }
  stroke.setStrokeWidth(1 / k);
  hollow.forEach((b, i) => {
    const p = b.detach();
    paintColor(fill, colors.sheet, i ? 0.2 : 1);
    canvas.drawPath(p, fill);
    paintColor(stroke, colors.ghost, i ? 0.2 : 1);
    canvas.drawPath(p, stroke);
  });
  const here = active ? nodes.find((n) => n.id === active) : undefined;
  if (here && here.x !== undefined) {
    paintColor(stroke, colors.accent);
    canvas.drawCircle(here.x, here.y, radius(here, sizeBy) + 4 / k, stroke);
  }

  // Labels, knocked out of the links with a halo in the sheet's colour.
  if (font) {
    const { all, hubs } = labelRule(nodes.length, k, layout.display.labels);
    const size = font.getSize();
    const scale = 12 / size / k;
    halo.setStrokeWidth(4 / scale / k);
    paintColor(halo, colors.sheet);
    for (const n of nodes) {
      if (n.x === undefined) continue;
      const mine = n.id === focus || n.id === active || !!near?.has(n.id);
      if (!mine && !(all || (hubs && n.degree > 3))) continue;
      if (!visible(n)) continue;
      const dim = !!focus && n.id !== focus && !near?.has(n.id);
      const text = shortName(n.name, n.id === focus);
      const width = font.getTextWidth(text);
      canvas.save();
      canvas.translate(n.x, n.y + radius(n, sizeBy) + 15 / k);
      canvas.scale(scale, scale);
      const alpha = dim ? 0.2 : n.ghost ? 0.6 : 1;
      halo.setAlphaf(alpha);
      canvas.drawText(text, -width / 2, 0, halo, font);
      paintColor(fill, n.id === focus || n.id === active ? colors.fg : colors.label, alpha);
      canvas.drawText(text, -width / 2, 0, fill, font);
      canvas.restore();
    }
  }
  return recorder.finishRecordingAsPicture();
}
