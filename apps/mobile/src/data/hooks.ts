import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FullNote, SearchSort } from "@/core-pending/api-types";
import { keys } from "./keys";
import { useData } from "./provider";

export function useTree() {
  const { repo, vault } = useData();
  return useQuery({ queryKey: keys.tree(vault), queryFn: () => repo.tree() });
}

export function useNote(id: string | undefined) {
  const { repo, vault } = useData();
  return useQuery({
    queryKey: keys.note(vault, id ?? ""),
    queryFn: () => repo.note(id!),
    enabled: !!id,
    // The editor owns the text once loaded; refetches are driven by live events instead.
    staleTime: Infinity,
  });
}

export function useSearch(q: string, sort: SearchSort) {
  const { repo, vault } = useData();
  const query = q.trim();
  return useQuery({
    queryKey: keys.search(vault, query, sort),
    queryFn: () => repo.search(query, { sort, limit: 50 }),
    enabled: query.length > 0,
    placeholderData: (prev) => prev,
  });
}

export function useVaults() {
  const { repo } = useData();
  return useQuery({ queryKey: keys.vaults(), queryFn: () => repo.vaults() });
}

/** Tree-changing actions: each refreshes the tree (and the vault list's note counts) when it settles. */
export function useTreeActions() {
  const { repo, vault } = useData();
  const qc = useQueryClient();
  const settle = () => {
    void qc.invalidateQueries({ queryKey: keys.tree(vault) });
    void qc.invalidateQueries({ queryKey: keys.vaults() });
  };
  const opts = { onSettled: settle };
  return {
    create: useMutation({ mutationFn: (v: { path: string; content?: string }) => repo.create(v.path, v.content), ...opts }),
    rename: useMutation({
      mutationFn: (v: { id: string; path: string }) => repo.rename(v.id, v.path),
      onSettled: (_d, _e, v) => {
        settle();
        // Links to the note were rewritten on the server: other open notes may have changed.
        void qc.invalidateQueries({ queryKey: [...keys.vault(vault), "note"] });
        void qc.invalidateQueries({ queryKey: keys.note(vault, v.id) });
      },
    }),
    remove: useMutation({
      mutationFn: (id: string) => repo.remove(id),
      onSettled: (_d, _e, id) => {
        settle();
        qc.removeQueries({ queryKey: keys.note(vault, id) });
      },
    }),
    mkdir: useMutation({ mutationFn: (path: string) => repo.mkdir(path), ...opts }),
    mvdir: useMutation({ mutationFn: (v: { from: string; to: string }) => repo.mvdir(v.from, v.to), ...opts }),
    rmdir: useMutation({ mutationFn: (path: string) => repo.rmdir(path), ...opts }),
  };
}

/** Puts a saved version into the cache so reopening the note shows it without a request. */
export function useNoteCache() {
  const { vault } = useData();
  const qc = useQueryClient();
  return {
    update: (id: string, patch: Partial<FullNote>) =>
      qc.setQueryData<FullNote>(keys.note(vault, id), (old) => (old ? { ...old, ...patch } : old)),
    invalidate: (id: string) => qc.invalidateQueries({ queryKey: keys.note(vault, id) }),
  };
}
