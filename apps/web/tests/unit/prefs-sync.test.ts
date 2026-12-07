/**
 * Preference sync (components/workspace/prefs): the one-time upload of browser-stored settings,
 * applying the server's values, sending local changes, and keeping a pending local change over an
 * older server copy.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mergePreferences, parsePreferences, type PatchPreferencesBody, type PreferencesResponse } from "@nexus/core/preferences";

const storage = new Map<string, string>();
let visibility = "visible";
const docListeners = new Set<() => void>();

beforeEach(() => {
  storage.clear();
  vi.useFakeTimers();
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  });
  vi.stubGlobal("document", {
    get visibilityState() {
      return visibility;
    },
    addEventListener: (_: string, fn: () => void) => docListeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => docListeners.delete(fn),
  });
  vi.resetModules();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  docListeners.clear();
});

function fakeServer(initial: unknown = null) {
  let data = initial;
  let updatedAt: string | null = initial ? "2026-12-01T00:00:00.000Z" : null;
  const patches: PatchPreferencesBody[] = [];
  const respond = (): PreferencesResponse => ({ preferences: parsePreferences(data), updatedAt });
  return {
    patches,
    set: (next: unknown) => {
      data = next;
      updatedAt = new Date().toISOString();
    },
    api: {
      get: vi.fn(async () => respond()),
      patch: vi.fn(async (body: PatchPreferencesBody) => {
        patches.push(body);
        data = mergePreferences(data, body);
        updatedAt = new Date().toISOString();
        return respond();
      }),
    },
  };
}

async function load() {
  const { createSyncedStore } = await import("@/components/workspace/prefs/synced-store");
  const core = await import("@nexus/core/preferences");
  const { startPreferenceSync } = await import("@/components/workspace/prefs/prefs-sync");
  const stores = {
    daily: createSyncedStore({ section: "daily", key: "nexus-daily", parse: core.parseDailyPrefsValue, defaults: core.DEFAULT_DAILY_PREFS }),
    templates: createSyncedStore({ section: "templates", key: "nexus-templates", parse: core.parseTemplatePrefsValue, defaults: core.DEFAULT_TEMPLATE_PREFS }),
    attachments: createSyncedStore({ section: "attachments", key: "nexus-attachments", parse: core.parseAttachmentSettings, defaults: core.DEFAULT_ATTACHMENT_SETTINGS }),
  };
  return { stores, startPreferenceSync };
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("preference sync", () => {
  it("uploads this browser's saved settings once when the server has none", async () => {
    storage.set("nexus-daily", JSON.stringify({ folder: "Journal", format: "YYYY/MM/DD" }));
    const server = fakeServer();
    const { stores, startPreferenceSync } = await load();
    const stop = startPreferenceSync(server.api, stores);
    await settle();
    expect(server.patches).toHaveLength(1);
    expect(server.patches[0]).toHaveProperty("daily.folder", "Journal");
    expect(server.patches[0]).not.toHaveProperty("templates");
    expect(stores.daily.read().folder).toBe("Journal");
    stop();
  });

  it("replaces local values with the server's and sends local changes after a pause", async () => {
    storage.set("nexus-daily", JSON.stringify({ folder: "Old" }));
    const server = fakeServer({ daily: { folder: "FromPhone" }, attachments: { linkFormat: "markdown" } });
    const { stores, startPreferenceSync } = await load();
    const stop = startPreferenceSync(server.api, stores, { pushDelay: 100 });
    await settle();
    expect(server.patches).toHaveLength(0);
    expect(stores.daily.read().folder).toBe("FromPhone");
    expect(stores.attachments.read().linkFormat).toBe("markdown");

    stores.templates.set({ folder: "Tpl" });
    stores.templates.set({ dateFormat: "DD/MM" });
    expect(server.patches).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(150);
    expect(server.patches).toEqual([{ templates: expect.objectContaining({ folder: "Tpl", dateFormat: "DD/MM" }) }]);
    stop();
  });

  it("refetches on return to the tab, keeping a change that has not been sent yet", async () => {
    const server = fakeServer({ daily: { folder: "A" } });
    const { stores, startPreferenceSync } = await load();
    const stop = startPreferenceSync(server.api, stores, { pushDelay: 10_000 });
    await settle();

    server.set({ daily: { folder: "B" }, templates: { folder: "Remote" } });
    stores.templates.set({ folder: "Local" });
    visibility = "visible";
    // A pending change is flushed first; its answer carries the server's other sections.
    docListeners.forEach((fn) => fn());
    await settle();
    expect(stores.templates.read().folder).toBe("Local");
    expect(stores.daily.read().folder).toBe("B");

    server.set({ daily: { folder: "C" }, templates: { folder: "Local" } });
    docListeners.forEach((fn) => fn());
    await settle();
    expect(stores.daily.read().folder).toBe("C");
    stop();
  });
});
