/** The offline outbox lives in @nexus/core (the mobile app replays the same queue); tab remapping is the workspace's own. */
export * from "@nexus/core/offline/outbox";

type ViewLike = { type: string; id?: string };
type LayoutLike = { groups: { tabs: { history: ViewLike[] }[] }[] };

/** Point every tab history entry at a note's new id. */
export function remapLayout<L extends LayoutLike>(layout: L, from: string, to: string): L {
  let changed = false;
  const groups = layout.groups.map((g) => ({
    ...g,
    tabs: g.tabs.map((t) => ({
      ...t,
      history: t.history.map((v) => {
        if (v.type !== "note" || v.id !== from) return v;
        changed = true;
        return { ...v, id: to };
      }),
    })),
  }));
  return changed ? ({ ...layout, groups } as L) : layout;
}
