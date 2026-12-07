import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { NoteEditor } from "@/components/note-editor";
import { ErrorState, LoadingState } from "@/components/states";
import { useTree } from "@/data/hooks";
import { keys } from "@/data/keys";
import { usePreferences, usePreferencesQuery } from "@/data/preferences";
import { useData } from "@/data/provider";
import { notify } from "@/lib/confirm";
import { dailyPath, openDaily } from "@/lib/daily";

const dayLabel = new Intl.DateTimeFormat("en", { weekday: "long", month: "short", day: "numeric" });

/**
 * Today's daily note, created on first open in the folder and name format from the synced
 * settings, and filled from the daily note template like on the web.
 */
export default function TodayScreen() {
  const { api, vault } = useData();
  const qc = useQueryClient();
  const prefsQuery = usePreferencesQuery();
  const { daily, templates } = usePreferences();
  const tree = useTree();
  const [today, setToday] = useState(() => new Date());
  const path = dailyPath(today, daily);

  // Coming back to the app on a new day opens the new day's note.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") setToday((d) => (new Date().toDateString() === d.toDateString() ? d : new Date()));
    });
    return () => sub.remove();
  }, []);

  // Wait for the settings (or their saved copy) and the tree, which the template lookup needs.
  const ready = !!prefsQuery.data && !!tree.data;
  const note = useQuery({
    queryKey: [...keys.vault(vault), "daily", path],
    enabled: ready,
    queryFn: async () => {
      const r = await openDaily(
        { resolve: (p) => api.resolve(p, true), read: async (id) => (await api.get(id)).content, save: (id, text) => api.save(id, text) },
        { day: today, daily, templates, notes: tree.data?.notes ?? [] },
      );
      if (r.created) void qc.invalidateQueries({ queryKey: keys.tree(vault) });
      if (r.problem) notify(r.problem);
      return r;
    },
    staleTime: Infinity,
  });

  if (!ready && (prefsQuery.isError || tree.isError)) {
    const err = (prefsQuery.error ?? tree.error) as Error;
    return <ErrorState message={err.message} onRetry={() => void (prefsQuery.refetch(), tree.refetch())} />;
  }
  if (!ready || note.isPending) return <LoadingState label="Opening today’s note" />;
  if (note.isError) return <ErrorState message={note.error.message} onRetry={() => void note.refetch()} />;
  return <NoteEditor id={note.data.id} title={dayLabel.format(today)} />;
}
