import { useQuery } from "@tanstack/react-query";
import { graphApi } from "@/api/graph";
import { keys } from "@/data/keys";
import { useData } from "@/data/provider";

/** The vault's graph. Live sync marks it stale on any note change; it refetches while on screen. */
export const graphKey = (vault: string | null) => [...keys.vault(vault), "graph"] as const;

export function useGraphData() {
  const { api, vault } = useData();
  return useQuery({
    queryKey: graphKey(vault),
    queryFn: () => graphApi.get(api),
    // Most refetches change nothing: keep the old object so the layout is not disturbed.
    structuralSharing: true,
  });
}
