import { FULL_REFRESH, mergePlans, planRefresh, type RefreshPlan, type VaultChange } from "@/lib/live/change";

/*
 * The browser end of live vault updates (server: src/lib/live/hub.ts, GET /api/vault/events).
 *
 * One EventSource per tab. Each batch of changes becomes a refresh plan; plans arriving within
 * DEBOUNCE_MS are merged and applied once, so a burst (an import, a folder move) costs one tree
 * fetch. Whenever events may have been missed (a dropped or refused stream, a long time hidden,
 * coming back online) the next successful connection applies a full refresh instead of replaying.
 * If the stream keeps failing, a slow poll does full refreshes until it works again.
 */

export const DEBOUNCE_MS = 150;
/** At most one refresh per this long: a long import arriving in many small batches costs a refresh a second, not ten. */
export const MIN_APPLY_GAP_MS = 1_000;
/** Hidden this long, the stream is closed (phones, battery); showing the tab reconnects and refreshes. */
export const HIDDEN_CLOSE_MS = 5 * 60_000;
/** Reconnect delays after a refused or failed stream (doubling, capped). */
export const RECONNECT_MIN_MS = 2_000;
export const RECONNECT_MAX_MS = 60_000;
/** After this many failures in a row, poll as well. */
export const POLL_AFTER_FAILURES = 3;
export const POLL_MIN_MS = 30_000;
export const POLL_MAX_MS = 120_000;

type ES = Pick<EventSource, "addEventListener" | "close" | "readyState"> & { onerror: ((ev: Event) => void) | null };

export type LiveDeps = {
  url: string;
  apply: (plan: RefreshPlan) => void;
  ownSave: (id: string, updatedAt: number | undefined) => boolean;
  createEventSource?: (url: string) => ES;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (t: unknown) => void;
  /** Visibility and online signals; defaults to document/window. Return an unsubscribe. */
  onVisibility?: (fn: (hidden: boolean) => void) => () => void;
  onOnline?: (fn: () => void) => () => void;
  now?: () => number;
};

const CLOSED = 2;

export function startLiveSync(deps: LiveDeps): () => void {
  const st = deps.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const ct = deps.clearTimeout ?? ((t) => globalThis.clearTimeout(t as ReturnType<typeof setTimeout>));
  const create = deps.createEventSource ?? ((url: string) => new EventSource(url) as unknown as ES);

  let es: ES | null = null;
  let disposed = false;
  let missed = false; // events may have been lost: the next "ready" refreshes everything
  let failures = 0;
  let pending: RefreshPlan | null = null;
  let debounce: unknown = null;
  let reconnect: unknown = null;
  let hiddenTimer: unknown = null;
  let poll: unknown = null;
  let pollDelay = POLL_MIN_MS;

  let lastApply = -Infinity;
  const now = deps.now ?? (() => Date.now());
  const queue = (plan: RefreshPlan | null) => {
    if (!plan || disposed) return;
    pending = mergePlans(pending, plan);
    if (debounce !== null) return;
    const wait = Math.max(DEBOUNCE_MS, lastApply + MIN_APPLY_GAP_MS - now());
    debounce = st(() => {
      debounce = null;
      const p = pending;
      pending = null;
      if (p && !disposed) {
        lastApply = now();
        deps.apply(p);
      }
    }, wait);
  };

  const stopPoll = () => {
    if (poll !== null) ct(poll);
    poll = null;
    pollDelay = POLL_MIN_MS;
  };
  const startPoll = () => {
    if (poll !== null || disposed) return;
    const tick = () => {
      poll = null;
      if (disposed) return;
      queue(FULL_REFRESH);
      pollDelay = Math.min(pollDelay * 2, POLL_MAX_MS);
      poll = st(tick, pollDelay);
    };
    poll = st(tick, pollDelay);
  };

  const close = () => {
    if (es) {
      es.onerror = null;
      es.close();
    }
    es = null;
  };

  const scheduleReconnect = () => {
    if (reconnect !== null || disposed) return;
    const delay = Math.min(RECONNECT_MIN_MS * 2 ** Math.max(0, failures - 1), RECONNECT_MAX_MS);
    reconnect = st(() => {
      reconnect = null;
      connect();
    }, delay);
  };

  const fail = () => {
    close();
    missed = true;
    failures++;
    if (failures >= POLL_AFTER_FAILURES) startPoll();
    scheduleReconnect();
  };

  function connect() {
    if (disposed || es) return;
    const source = create(deps.url);
    es = source;
    source.addEventListener("ready", () => {
      failures = 0;
      stopPoll();
      if (missed) {
        missed = false;
        queue(FULL_REFRESH);
      }
    });
    source.addEventListener("changes", (ev) => {
      let changes: VaultChange[] = [];
      try {
        const data = JSON.parse((ev as MessageEvent<string>).data) as { changes?: unknown };
        if (Array.isArray(data.changes)) changes = data.changes as VaultChange[];
      } catch {
        return;
      }
      queue(planRefresh(changes, deps.ownSave));
    });
    source.addEventListener("resync", () => queue(FULL_REFRESH));
    // Too many streams for this user: back off like a failure.
    source.addEventListener("limit", () => fail());
    source.onerror = () => {
      if (es !== source) return;
      // The browser retries a dropped stream by itself (CONNECTING); anything sent meanwhile is
      // lost, so the next "ready" refreshes. A refused one (HTTP error) is CLOSED: retry ourselves.
      missed = true;
      if (source.readyState === CLOSED) fail();
    };
  }

  const offVisibility = (
    deps.onVisibility ??
    ((fn) => {
      if (typeof document === "undefined") return () => {};
      const h = () => fn(document.visibilityState === "hidden");
      document.addEventListener("visibilitychange", h);
      return () => document.removeEventListener("visibilitychange", h);
    })
  )((hidden) => {
    if (disposed) return;
    if (hidden) {
      if (hiddenTimer === null)
        hiddenTimer = st(() => {
          hiddenTimer = null;
          close();
          stopPoll();
          if (reconnect !== null) ct(reconnect);
          reconnect = null;
          missed = true;
        }, HIDDEN_CLOSE_MS);
      return;
    }
    if (hiddenTimer !== null) ct(hiddenTimer);
    hiddenTimer = null;
    if (!es && reconnect === null) connect();
  });

  const offOnline = (
    deps.onOnline ??
    ((fn) => {
      if (typeof window === "undefined") return () => {};
      window.addEventListener("online", fn);
      return () => window.removeEventListener("online", fn);
    })
  )(() => {
    if (disposed) return;
    // Back from offline: whatever changed meanwhile, one full refresh (the offline outbox replays on its own).
    if (es && es.readyState !== CLOSED) {
      queue(FULL_REFRESH);
      return;
    }
    missed = true;
    if (reconnect !== null) ct(reconnect);
    reconnect = null;
    failures = 0;
    close();
    connect();
  });

  connect();

  return () => {
    disposed = true;
    close();
    for (const t of [debounce, reconnect, hiddenTimer, poll]) if (t !== null) ct(t);
    offVisibility();
    offOnline();
  };
}
