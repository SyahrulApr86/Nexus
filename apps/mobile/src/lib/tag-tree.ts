import type { TagCount } from "@/api/types";

/**
 * Nested tags (#project/alpha) as a browsable tree, like the web's tag pane. Pure, so it is unit
 * tested on its own.
 */
export type TagNode = {
  /** Full tag without "#", e.g. "project/alpha". */
  tag: string;
  /** Last segment, e.g. "alpha". */
  name: string;
  /** Notes carrying exactly this tag (0 when only nested tags exist under it). */
  count: number;
  /** Tags nested under this one, at any depth. */
  nested: number;
};

/** The tags one level below `parent` ("" for the top level), sorted by name. */
export function tagLevel(tags: TagCount[], parent = ""): TagNode[] {
  const prefix = parent ? `${parent.toLowerCase()}/` : "";
  const level = new Map<string, TagNode>();
  for (const t of tags) {
    const lower = t.tag.toLowerCase();
    if (prefix && !lower.startsWith(prefix)) continue;
    const rest = t.tag.slice(prefix.length);
    if (!rest) continue;
    const slash = rest.indexOf("/");
    const name = slash === -1 ? rest : rest.slice(0, slash);
    const full = t.tag.slice(0, prefix.length) + name;
    const key = full.toLowerCase();
    const node = level.get(key) ?? { tag: full, name, count: 0, nested: 0 };
    if (slash === -1) node.count += t.count;
    else node.nested++;
    level.set(key, node);
  }
  return [...level.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
}

/** Tags whose name contains `q` (case-insensitive), sorted by count then name, for filtering. */
export function filterTags(tags: TagCount[], q: string): TagCount[] {
  const needle = q.trim().replace(/^#/, "").toLowerCase();
  return tags
    .filter((t) => t.tag.toLowerCase().includes(needle))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}
