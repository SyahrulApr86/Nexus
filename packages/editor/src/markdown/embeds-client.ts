import { extractSection } from "./embeds";
import { extractBlock } from "@nexus/core/markdown";
import { parseCanvas } from "@nexus/core/canvas";

/** Loads a note by wikilink target; null when it does not exist. */
export type EmbedLoader = (target: string) => Promise<{ id: string; content: string } | null>;

type Options = {
  load: EmbedLoader;
  /** Renders markdown to sanitised HTML (the same pipeline as the reading view). */
  render: (md: string) => string;
  signal: { cancelled: boolean };
  /** Called with each filled embed body, e.g. to draw diagrams inside it. */
  onRendered?: (body: HTMLElement) => void;
  depth?: number;
  chain?: string[];
};

let embedSeq = 0;

/**
 * Give an embed's ids (footnotes and their labels) a unique prefix, and point its
 * in-page links and aria references at the new ids, so the page never holds the same
 * id twice and footnote links stay inside their own note.
 */
function scopeIds(body: HTMLElement, prefix: string) {
  for (const el of body.querySelectorAll<HTMLElement>("[id]")) el.id = prefix + el.id;
  for (const a of body.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) a.setAttribute("href", `#${prefix}${a.getAttribute("href")!.slice(1)}`);
  for (const el of body.querySelectorAll<HTMLElement>("[aria-describedby]"))
    el.setAttribute("aria-describedby", prefix + el.getAttribute("aria-describedby"));
}

/** How many embed levels are drawn: an embed inside an embed, and no deeper. */
export const MAX_EMBED_DEPTH = 2;

function say(body: HTMLElement, message: string) {
  body.textContent = message;
  body.classList.add("embed-note");
}

/** A lightweight, non-interactive overview of an Excalidraw scene, made only with DOM APIs. */
function drawingPreview(value: unknown): SVGSVGElement | null {
  if (!value || typeof value !== "object" || !("elements" in value) || !Array.isArray(value.elements)) return null;
  const elements = value.elements.filter((e): e is Record<string, unknown> => !!e && typeof e === "object" && !e.isDeleted && [e.x, e.y, e.width, e.height].every((n) => typeof n === "number" && Number.isFinite(n))).slice(0, 5000);
  if (!elements.length) return null;
  const num = (n: unknown) => typeof n === "number" && Number.isFinite(n) ? n : 0;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  // Excalidraw's stored colours are chosen for a light drawing surface.
  svg.style.background = "#fff";
  const left = Math.min(...elements.map((e) => num(e.x)));
  const top = Math.min(...elements.map((e) => num(e.y)));
  const right = Math.max(...elements.map((e) => num(e.x) + Math.max(0, num(e.width))));
  const bottom = Math.max(...elements.map((e) => num(e.y) + Math.max(0, num(e.height))));
  svg.setAttribute("viewBox", `${left - 20} ${top - 20} ${Math.max(40, right - left + 40)} ${Math.max(40, bottom - top + 40)}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `Drawing preview with ${elements.length} elements`);
  const color = (v: unknown, fallback: string) => typeof v === "string" && /^(#[0-9a-f]{3,8}|transparent)$/i.test(v) ? v : fallback;
  for (const e of elements) {
    const x = num(e.x), y = num(e.y), w = num(e.width), h = num(e.height);
    let item: SVGElement | null = null;
    if (e.type === "rectangle") {
      item = document.createElementNS(ns, "rect");
      for (const [k, v] of Object.entries({ x, y, width: w, height: h })) item.setAttribute(k, String(v));
    } else if (e.type === "ellipse") {
      item = document.createElementNS(ns, "ellipse");
      for (const [k, v] of Object.entries({ cx: x + w / 2, cy: y + h / 2, rx: Math.abs(w / 2), ry: Math.abs(h / 2) })) item.setAttribute(k, String(v));
    } else if (e.type === "diamond") {
      item = document.createElementNS(ns, "polygon");
      item.setAttribute("points", `${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`);
    } else if (["line", "arrow", "freedraw"].includes(String(e.type)) && Array.isArray(e.points)) {
      item = document.createElementNS(ns, "polyline");
      item.setAttribute("points", e.points.slice(0, 10000).filter((p: unknown) => Array.isArray(p) && p.length >= 2 && p.every((v: unknown) => typeof v === "number" && Number.isFinite(v))).map((p: number[]) => `${x + p[0]},${y + p[1]}`).join(" "));
    } else if (e.type === "text" && typeof e.text === "string") {
      item = document.createElementNS(ns, "text");
      item.setAttribute("x", String(x));
      item.setAttribute("y", String(y + num(e.fontSize)));
      item.setAttribute("font-size", String(Math.max(1, num(e.fontSize))));
      item.textContent = e.text.slice(0, 5000);
    }
    if (!item) continue;
    item.setAttribute("fill", e.type === "text" ? color(e.strokeColor, "currentColor") : color(e.backgroundColor, "none"));
    item.setAttribute("stroke", e.type === "text" ? "none" : color(e.strokeColor, "currentColor"));
    item.setAttribute("stroke-width", String(Math.max(1, Math.min(20, num(e.strokeWidth)))));
    if (num(e.angle)) item.setAttribute("transform", `rotate(${num(e.angle) * 180 / Math.PI} ${x + w / 2} ${y + h / 2})`);
    svg.append(item);
  }
  return svg;
}

/**
 * Fill the embed placeholders that belong directly to `root` (not those inside a
 * nested embed body), then recurse into what was filled. Every write checks the
 * signal, so a re-render cancels work that is still in flight.
 */
export async function hydrateEmbeds(root: HTMLElement, opts: Options): Promise<void> {
  const depth = opts.depth ?? 0;
  const chain = opts.chain ?? [];
  const rootBody = root.classList.contains("embed-body") ? root : null;
  const embeds = [...root.querySelectorAll<HTMLElement>(".embed[data-embed]")].filter(
    (el) => (el.parentElement?.closest(".embed-body") ?? null) === rootBody,
  );

  await Promise.all(
    embeds.map(async (el) => {
      const body = el.querySelector<HTMLElement>(":scope > .embed-body");
      // "loading" left behind by a cancelled run is picked up again; finished states are kept.
      if (!body || (el.dataset.embedState && el.dataset.embedState !== "loading")) return;
      el.dataset.embedState = "loading";
      const loadId = String(Number(el.dataset.embedLoad ?? 0) + 1);
      el.dataset.embedLoad = loadId;
      if (el.hasAttribute("data-embed-missing")) {
        el.dataset.embedState = "missing";
        return;
      }
      if (depth >= MAX_EMBED_DEPTH) {
        say(body, "Embedded too deeply to show here. Open the note to read it.");
        el.dataset.embedState = "deep";
        return;
      }
      const target = el.dataset.embed ?? "";
      const hash = target.indexOf("#");
      const name = (hash === -1 ? target : target.slice(0, hash)).trim();
      const heading = hash === -1 ? "" : target.slice(hash + 1).trim();

      let note: { id: string; content: string } | null = null;
      try {
        note = await opts.load(name);
      } catch {
        if (el.dataset.embedLoad !== loadId) return;
        if (!opts.signal.cancelled) say(body, "Couldn’t load this note. Reopen the note to try again.");
        el.dataset.embedState = "error";
        return;
      }
      if (opts.signal.cancelled || el.dataset.embedLoad !== loadId) return;
      if (!note) {
        if (/\.canvas$/i.test(name)) {
          say(body, "Canvas not found. It may have been moved or deleted.");
          el.querySelector(":scope > .embed-title")?.removeAttribute("href");
        } else say(body, "Not created yet. Select the title to create it.");
        el.dataset.embedState = "missing";
        return;
      }
      if (chain.includes(note.id)) {
        say(body, "This note embeds itself, so it isn’t repeated here.");
        el.dataset.embedState = "cycle";
        return;
      }
      if (/\.canvas$/i.test(name)) {
        el.dataset.canvasId = note.id;
        const title = el.querySelector<HTMLAnchorElement>(":scope > .embed-title");
        if (title) title.setAttribute("aria-label", `Open canvas ${name}`);
        const parsed = parseCanvas(note.content);
        if (!parsed.ok) {
          say(body, "This canvas could not be displayed. Open it to inspect the file.");
          el.dataset.embedState = "error";
          return;
        }
        const { nodes, edges } = parsed.doc;
        const drawing = drawingPreview(parsed.doc.rest?.nexusDrawing);
        if (!nodes.length && !drawing) {
          say(body, "Empty canvas. Open it to add your first card.");
          el.dataset.embedState = "empty";
          return;
        }
        if (!nodes.length && drawing) {
          body.classList.remove("embed-note");
          body.classList.add("canvas-embed-preview");
          body.replaceChildren(drawing);
          el.dataset.embedState = "ready";
          opts.onRendered?.(body);
          return;
        }
        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        const minX = Math.min(...nodes.map((n) => n.x));
        const minY = Math.min(...nodes.map((n) => n.y));
        const maxX = Math.max(...nodes.map((n) => n.x + n.width));
        const maxY = Math.max(...nodes.map((n) => n.y + n.height));
        svg.setAttribute("viewBox", `${minX - 30} ${minY - 30} ${Math.max(60, maxX - minX + 60)} ${Math.max(60, maxY - minY + 60)}`);
        svg.setAttribute("role", "img");
        svg.setAttribute("aria-label", `Canvas preview with ${nodes.length} cards and ${edges.length} connections`);
        const byId = new Map(nodes.map((node) => [node.id, node]));
        for (const edge of edges) {
          const from = byId.get(edge.fromNode), to = byId.get(edge.toNode);
          if (!from || !to) continue;
          const line = document.createElementNS(ns, "line");
          line.setAttribute("x1", String(from.x + from.width / 2));
          line.setAttribute("y1", String(from.y + from.height / 2));
          line.setAttribute("x2", String(to.x + to.width / 2));
          line.setAttribute("y2", String(to.y + to.height / 2));
          line.setAttribute("stroke", "currentColor");
          line.setAttribute("stroke-width", "2");
          svg.append(line);
        }
        for (const node of nodes) {
          const shape = node.type === "text" ? node.nexusShape : null;
          const rect = document.createElementNS(ns, shape === "ellipse" ? "ellipse" : shape === "diamond" ? "polygon" : "rect");
          const attrs = shape === "ellipse"
            ? { cx: node.x + node.width / 2, cy: node.y + node.height / 2, rx: node.width / 2, ry: node.height / 2 }
            : shape === "diamond"
              ? { points: `${node.x + node.width / 2},${node.y} ${node.x + node.width},${node.y + node.height / 2} ${node.x + node.width / 2},${node.y + node.height} ${node.x},${node.y + node.height / 2}` }
              : { x: node.x, y: node.y, width: node.width, height: node.height };
          for (const [key, value] of Object.entries(attrs)) rect.setAttribute(key, String(value));
          rect.setAttribute("fill", node.type === "group" ? "none" : "var(--sheet, white)");
          rect.setAttribute("stroke", "currentColor");
          rect.setAttribute("rx", "8");
          svg.append(rect);
          const clip = document.createElementNS(ns, "clipPath");
          const clipId = `canvas-embed-clip-${++embedSeq}`;
          clip.setAttribute("id", clipId);
          const clipRect = document.createElementNS(ns, "rect");
          clipRect.setAttribute("x", String(node.x + 6));
          clipRect.setAttribute("y", String(node.y + 4));
          clipRect.setAttribute("width", String(Math.max(0, node.width - 12)));
          clipRect.setAttribute("height", String(Math.max(0, node.height - 8)));
          clip.append(clipRect);
          svg.append(clip);
          const label = document.createElementNS(ns, "text");
          label.setAttribute("x", String(node.x + 12));
          label.setAttribute("y", String(node.y + 26));
          label.setAttribute("fill", "currentColor");
          label.setAttribute("font-size", "16");
          label.setAttribute("clip-path", `url(#${clipId})`);
          const text = (node.type === "text" ? node.text : node.type === "file" ? node.file : node.type === "link" ? node.url : node.label ?? "Group").replace(/\s+/g, " ");
          const width = Math.max(1, Math.floor((node.width - 24) / 9));
          const lines = Math.min(20, Math.max(1, Math.floor((node.height - 12) / 20)));
          for (let i = 0; i < lines && i * width < text.length; i++) {
            const span = document.createElementNS(ns, "tspan");
            span.setAttribute("x", String(node.x + 12));
            if (i) span.setAttribute("dy", "20");
            span.textContent = text.slice(i * width, (i + 1) * width);
            label.append(span);
          }
          svg.append(label);
        }
        body.classList.remove("embed-note");
        body.classList.add("canvas-embed-preview");
        body.replaceChildren(svg, ...(drawing ? [drawing] : []));
        el.dataset.embedState = "ready";
        opts.onRendered?.(body);
        return;
      }
      // `#^id` embeds one block; `#Heading` embeds that section.
      const block = heading.startsWith("^");
      const md = !heading ? note.content : block ? extractBlock(note.content, heading) : extractSection(note.content, heading);
      if (md === null) {
        say(body, block ? `There is no block “${heading}” in this note.` : `There is no heading “${heading}” in this note.`);
        el.dataset.embedState = "missing";
        return;
      }
      if (!md.trim()) {
        say(body, "This note is empty.");
        el.dataset.embedState = "empty";
        return;
      }
      body.classList.remove("embed-note");
      body.innerHTML = opts.render(md);
      scopeIds(body, `embed-${++embedSeq}-`);
      el.dataset.embedState = "ready";
      opts.onRendered?.(body);
      await hydrateEmbeds(body, { ...opts, depth: depth + 1, chain: [...chain, note.id] });
    }),
  );
}

/** Refresh already rendered previews when their canvas has been saved in another pane. */
export function refreshCanvasEmbeds(root: HTMLElement, id: string, opts: Options) {
  const containers = new Set<HTMLElement>();
  for (const el of root.querySelectorAll<HTMLElement>(".embed[data-canvas-id]")) {
    if (el.dataset.canvasId !== id) continue;
    delete el.dataset.embedState;
    containers.add(el.parentElement?.closest<HTMLElement>(".embed-body") ?? root);
  }
  for (const container of containers) void hydrateEmbeds(container, opts);
}
