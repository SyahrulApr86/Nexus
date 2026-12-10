import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { attachmentsApi, type AttachmentInfo } from "@/api/attachments";
import { keys } from "./keys";
import { useData } from "./provider";

/** The vault's attachments (the attachments sheet shares this cache). `enabled`: only when shown. */
export function useAttachmentList(enabled = true) {
  const { api, vault } = useData();
  const a = useMemo(() => attachmentsApi(api), [api]);
  return useQuery({ queryKey: keys.attachments(vault), queryFn: () => a.all(), enabled, staleTime: 30_000 });
}

/** Rename or move (the server rewrites links to the file) and delete, with the list and notes refreshed. */
export function useAttachmentActions() {
  const { api, vault } = useData();
  const qc = useQueryClient();
  const a = useMemo(() => attachmentsApi(api), [api]);
  const key = keys.attachments(vault);
  const rename = useMutation({
    mutationFn: (v: { path: string; to: string }) => a.rename(v.path, v.to),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: [...keys.vault(vault), "editor-attachments"] });
      // Notes whose links were rewritten: refetch them (an open note merges the change in).
      if (r.updatedLinks) void qc.invalidateQueries({ queryKey: [...keys.vault(vault), "note"] });
    },
  });
  const remove = useMutation({
    mutationFn: (path: string) => a.remove(path),
    onSuccess: (_r, path) => {
      qc.setQueryData<AttachmentInfo[]>(key, (l = []) => l.filter((x) => x.path !== path));
      void qc.invalidateQueries({ queryKey: [...keys.vault(vault), "editor-attachments"] });
    },
  });
  return { rename, remove };
}
