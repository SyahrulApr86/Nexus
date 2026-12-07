"use client";

/**
 * Keeps the synced preference stores in step with the server (GET/PATCH /api/preferences), so
 * daily-note, template and attachment settings are the same in every browser and in the mobile app.
 *
 * - Start: the server's values replace this device's. When the server has none yet (updatedAt null),
 *   this device's saved values are uploaded first: the one-time move out of browser storage.
 * - A local change is sent after a short pause, one PATCH per section.
 * - Coming back to the tab fetches again, so a change made on the phone shows up without a reload.
 * - Failures are quiet: the value stays saved locally and goes up with the next change or return.
 */

import type { PatchPreferencesBody, PreferenceSection, PreferencesResponse, SyncedPreferences } from "@nexus/core/preferences";
import { setPreferencePusher, type SyncedStore } from "./synced-store";

export type PreferenceApi = {
  get: () => Promise<PreferencesResponse>;
  patch: (body: PatchPreferencesBody) => Promise<PreferencesResponse>;
};

type Stores = { [K in PreferenceSection]: SyncedStore<SyncedPreferences[K]> };

const PUSH_DELAY = 600;

export function startPreferenceSync(api: PreferenceApi, stores: Stores, opts: { pushDelay?: number } = {}): () => void {
  const delay = opts.pushDelay ?? PUSH_DELAY;
  const pending = new Map<PreferenceSection, unknown>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let pulling: Promise<void> | null = null;

  const apply = (res: PreferencesResponse) => {
    if (stopped) return;
    for (const section of Object.keys(stores) as PreferenceSection[]) {
      // A change made here that is still on its way wins over the server's older copy.
      if (pending.has(section)) continue;
      (stores[section] as SyncedStore<unknown>).applyRemote(res.preferences[section]);
    }
  };

  const flush = async () => {
    timer = null;
    if (!pending.size || stopped) return;
    const body = Object.fromEntries(pending) as PatchPreferencesBody;
    pending.clear();
    try {
      apply(await api.patch(body));
    } catch {
      // Keep it for the next attempt unless a newer local value replaced it meanwhile.
      for (const [k, v] of Object.entries(body) as [PreferenceSection, unknown][]) if (!pending.has(k)) pending.set(k, v);
    }
  };

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), delay);
  };

  const pull = (first: boolean) => {
    pulling ??= (async () => {
      try {
        const res = await api.get();
        if (first && res.updatedAt === null) {
          const local = Object.fromEntries(
            (Object.keys(stores) as PreferenceSection[]).filter((s) => stores[s].hasLocal()).map((s) => [s, stores[s].read()]),
          ) as PatchPreferencesBody;
          if (Object.keys(local).length) {
            apply(await api.patch(local));
            return;
          }
        }
        apply(res);
      } catch {
        // Offline or signed out: the local values keep working.
      } finally {
        pulling = null;
      }
    })();
    return pulling;
  };

  setPreferencePusher((section, value) => {
    pending.set(section, value);
    schedule();
  });
  void pull(true);

  const onVisible = () => {
    if (document.visibilityState !== "visible") return;
    if (pending.size) void flush();
    else void pull(false);
  };
  document.addEventListener("visibilitychange", onVisible);

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    // Send what is still waiting; the page may be going away.
    if (pending.size) void api.patch(Object.fromEntries(pending) as PatchPreferencesBody).catch(() => {});
    setPreferencePusher(null);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
