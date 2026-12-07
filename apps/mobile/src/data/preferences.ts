import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  parsePreferences,
  type PatchPreferencesBody,
  type PreferencesResponse,
  type SyncedPreferences,
} from "@nexus/core/preferences";
import { preferencesApi } from "@/api/preferences";
import { useAuth } from "@/auth/auth";
import { prefs } from "@/lib/prefs";
import { useData } from "./provider";

/*
 * Preferences shared with the web app (daily notes, templates and properties, attachments and link
 * format). The server is the source; the last copy is kept on the device so Today and the editor
 * have the right folder and format at start and offline.
 */

const KEY = ["preferences"] as const;
const cacheKey = (userId: string) => `nexus.preferences.${userId}`;

function cached(userId: string | undefined): PreferencesResponse | undefined {
  if (!userId) return undefined;
  const raw = prefs.get(cacheKey(userId));
  if (!raw) return undefined;
  try {
    const v = JSON.parse(raw) as PreferencesResponse;
    return { preferences: parsePreferences(v.preferences), updatedAt: v.updatedAt ?? null };
  } catch {
    return undefined;
  }
}

export function usePreferencesQuery() {
  const { api } = useData();
  const { user } = useAuth();
  return useQuery({
    queryKey: KEY,
    queryFn: async () => {
      const res = await preferencesApi(api).get();
      if (user) prefs.set(cacheKey(user.id), JSON.stringify(res));
      return res;
    },
    placeholderData: () => cached(user?.id),
    staleTime: 15_000,
  });
}

/** The current preferences: the server's, the last saved copy, or the defaults. */
export function usePreferences(): SyncedPreferences {
  return usePreferencesQuery().data?.preferences ?? parsePreferences(null);
}

/** Change some preferences. The screen shows the new value at once; a failure puts the old one back. */
export function usePatchPreferences() {
  const { api } = useData();
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: PatchPreferencesBody) => preferencesApi(api).patch(patch),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: KEY });
      const prev = qc.getQueryData<PreferencesResponse>(KEY);
      const base = prev?.preferences ?? parsePreferences(null);
      qc.setQueryData<PreferencesResponse>(KEY, {
        updatedAt: prev?.updatedAt ?? null,
        preferences: parsePreferences({
          daily: { ...base.daily, ...patch.daily },
          templates: { ...base.templates, ...patch.templates },
          attachments: { ...base.attachments, ...patch.attachments },
        }),
      });
      return { prev };
    },
    onError: (_e, _p, ctx) => {
      if (ctx?.prev) qc.setQueryData(KEY, ctx.prev);
    },
    onSuccess: (res) => {
      qc.setQueryData(KEY, res);
      if (user) prefs.set(cacheKey(user.id), JSON.stringify(res));
    },
  });
}
