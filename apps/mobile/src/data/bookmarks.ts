import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { bookmarksApi, type Bookmark } from "@/api/bookmarks";
import { keys } from "./keys";
import { useData } from "./provider";

export function useBookmarks() {
  const { api, vault } = useData();
  const b = useMemo(() => bookmarksApi(api), [api]);
  return useQuery({ queryKey: keys.bookmarks(vault), queryFn: () => b.list() });
}

/** `path` and `name` fill the optimistic row until the server's list arrives. */
type ToggleVars = { noteId: string; on: boolean; path?: string; name?: string };

/** Bookmark or unbookmark a note, shown at once and rolled back if the server refuses. */
export function useToggleBookmark() {
  const { api, vault } = useData();
  const qc = useQueryClient();
  const b = useMemo(() => bookmarksApi(api), [api]);
  const key = keys.bookmarks(vault);
  return useMutation({
    mutationFn: (v: ToggleVars) => (v.on ? b.add(v.noteId) : b.remove(v.noteId)),
    onMutate: async (v: ToggleVars) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<Bookmark[]>(key);
      qc.setQueryData<Bookmark[]>(key, (old = []) =>
        v.on
          ? old.some((x) => x.noteId === v.noteId)
            ? old
            : [...old, { noteId: v.noteId, path: v.path ?? "", name: v.name ?? "", position: old.length }]
          : old.filter((x) => x.noteId !== v.noteId),
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(key, ctx?.prev),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}

/** Moves one bookmark (the web panel's drag order, through PATCH /api/bookmarks), shown at once. */
export function useMoveBookmark() {
  const { api, vault } = useData();
  const qc = useQueryClient();
  const b = useMemo(() => bookmarksApi(api), [api]);
  const key = keys.bookmarks(vault);
  return useMutation({
    mutationFn: (order: string[]) => b.reorder(order),
    onMutate: async (order: string[]) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<Bookmark[]>(key);
      if (prev) {
        const byId = new Map(prev.map((x) => [x.noteId, x]));
        qc.setQueryData<Bookmark[]>(
          key,
          order.flatMap((id, position) => {
            const x = byId.get(id);
            return x ? [{ ...x, position }] : [];
          }),
        );
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(key, ctx?.prev),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}
