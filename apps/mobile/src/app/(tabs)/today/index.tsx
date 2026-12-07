import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { NoteEditor } from "@/components/note-editor";
import { ErrorState, LoadingState } from "@/components/states";
import { keys } from "@/data/keys";
import { useData } from "@/data/provider";
import { dailyPath } from "@/lib/daily";

const dayLabel = new Intl.DateTimeFormat("en", { weekday: "long", month: "short", day: "numeric" });

/** Today's daily note, created on first open (the web app's daily note, same folder and name). */
export default function TodayScreen() {
  const { repo, vault } = useData();
  const qc = useQueryClient();
  const [today, setToday] = useState(() => new Date());
  const path = dailyPath(today);

  // Coming back to the app on a new day opens the new day's note.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") setToday((d) => (dailyPath(new Date()) === dailyPath(d) ? d : new Date()));
    });
    return () => sub.remove();
  }, []);

  const daily = useQuery({
    queryKey: [...keys.vault(vault), "daily", path],
    queryFn: async () => {
      const note = await repo.resolve(path, true);
      if (!note) throw new Error("Couldn’t create today’s note.");
      void qc.invalidateQueries({ queryKey: keys.tree(vault) });
      return note;
    },
    staleTime: Infinity,
  });

  if (daily.isPending) return <LoadingState label="Opening today’s note" />;
  if (daily.isError) return <ErrorState message={daily.error.message} onRetry={() => void daily.refetch()} />;
  return <NoteEditor id={daily.data.id} title={dayLabel.format(today)} />;
}
