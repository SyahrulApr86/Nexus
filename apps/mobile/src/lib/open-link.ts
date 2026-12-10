import { router } from "expo-router";
import { useCallback } from "react";
import { useData } from "@/data/provider";
import { confirm, notify } from "./confirm";
import { haptic } from "./haptics";

/**
 * Follows a [[link]] the way the web app does: the note it names opens; a name no note has yet
 * asks first, then creates the note (in the vault root, as on the web) and opens it.
 * `replace`: the sheet the link was tapped in closes first.
 */
export function useOpenLink() {
  const { repo } = useData();
  return useCallback(
    async (target: string, opts: { replace?: boolean } = {}) => {
      try {
        if (!target) return;
        const found = await repo.resolve(target);
        const go = (id: string) => {
          if (opts.replace) router.back();
          router.push({ pathname: "/note/[id]", params: { id } });
        };
        if (found) return go(found.id);
        const ok = await confirm({ title: `Create “${target}”?`, body: "No note has this name yet.", confirm: "Create note" });
        if (!ok) return;
        const created = await repo.resolve(target, true);
        if (created) {
          haptic.success();
          go(created.id);
        }
      } catch (e) {
        notify("Couldn’t open the link", e instanceof Error ? e.message : undefined);
      }
    },
    [repo],
  );
}

/** Whether a link target names a note in the tree: by name or by path, case-insensitive, `.md` optional. */
export function linkExists(names: ReadonlySet<string>, target: string): boolean {
  const t = target.trim().toLowerCase().replace(/\.md$/, "");
  return names.has(t) || names.has(t.slice(t.lastIndexOf("/") + 1));
}
