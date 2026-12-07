import { intersects, type CanvasNode, type Point, type Rect } from "@nexus/core/canvas";

/**
 * Where a new card of `size` goes near `p` (world units): centred on it when that spot is clear,
 * else the nearest clear spot on growing rings around it, as the web canvas places new cards.
 */
export function freeSpot(nodes: readonly CanvasNode[], p: Point, size: { width: number; height: number }): Rect {
  const at = (x: number, y: number): Rect => ({ x: Math.round(x - size.width / 2), y: Math.round(y - size.height / 2), ...size });
  const cards = nodes.filter((n) => n.type !== "group");
  const gap = 24;
  const free = (r: Rect) => !cards.some((n) => intersects({ x: r.x - gap, y: r.y - gap, width: r.width + gap * 2, height: r.height + gap * 2 }, n));
  const first = at(p.x, p.y);
  if (free(first)) return first;
  const step = 60;
  for (let ring = 1; ring <= 20; ring++) {
    const d = ring * step;
    const tries: Point[] = [];
    for (let k = -ring; k <= ring; k++)
      tries.push({ x: p.x + k * step, y: p.y + d }, { x: p.x + k * step, y: p.y - d }, { x: p.x + d, y: p.y + k * step }, { x: p.x - d, y: p.y + k * step });
    tries.sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
    for (const c of tries) {
      const r = at(c.x, c.y);
      if (free(r)) return r;
    }
  }
  return first;
}

/** The path a note card stores: notes as "path.md", canvases with their own extension (as on the web). */
export const fileFor = (path: string) => (/\.canvas$/i.test(path) ? path : `${path}.md`);

/** Lookup from a file card's path to the note it shows, case-insensitive like the server's link resolution. */
export function noteIdsByFile(notes: readonly { id: string; path: string }[]) {
  const m = new Map<string, string>();
  for (const n of notes) {
    m.set(fileFor(n.path).toLowerCase(), n.id);
    m.set(n.path.toLowerCase(), n.id);
  }
  return m;
}
