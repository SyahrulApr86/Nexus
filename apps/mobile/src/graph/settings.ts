import { useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS, parseSettings, type GraphSettings } from "@nexus/core/graph";
import { prefs } from "@/lib/prefs";

/**
 * Graph settings per vault on this phone, as the web keeps them per vault per browser: filters,
 * groups, display and forces. One store shared by the graph screen and its settings sheet, so a
 * change in the sheet moves the graph behind it at once. Saved to preferences on every change.
 */
const keyOf = (vault: string | null) => `nexus.graph.${vault ?? "default"}`;

const cache = new Map<string, GraphSettings>();
const listeners = new Set<() => void>();

export function readGraphSettings(vault: string | null): GraphSettings {
  const key = keyOf(vault);
  let s = cache.get(key);
  if (!s) {
    let raw: unknown = null;
    try {
      const text = prefs.get(key);
      raw = text ? JSON.parse(text) : null;
    } catch {
      raw = null;
    }
    s = parseSettings(raw);
    cache.set(key, s);
  }
  return s;
}

export function patchGraphSettings(vault: string | null, patch: Partial<GraphSettings>) {
  const key = keyOf(vault);
  const next = parseSettings({ ...readGraphSettings(vault), ...patch });
  cache.set(key, next);
  prefs.set(key, JSON.stringify(next));
  for (const l of listeners) l();
}

export function resetGraphSettings(vault: string | null, part: "filters" | "display" | "forces" | "groups") {
  const d = DEFAULT_SETTINGS;
  const by: Record<typeof part, Partial<GraphSettings>> = {
    filters: { search: d.search, tags: d.tags, folders: d.folders, showAttachments: d.showAttachments, showOrphans: d.showOrphans, existingOnly: d.existingOnly },
    display: { sizeByLinks: d.sizeByLinks, linkWidth: d.linkWidth, labels: d.labels },
    forces: { centre: d.centre, repel: d.repel, linkDistance: d.linkDistance },
    groups: { groups: [] },
  };
  patchGraphSettings(vault, by[part]);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useGraphSettings(vault: string | null): [GraphSettings, (p: Partial<GraphSettings>) => void] {
  const s = useSyncExternalStore(subscribe, () => readGraphSettings(vault));
  return [s, (p) => patchGraphSettings(vault, p)];
}
