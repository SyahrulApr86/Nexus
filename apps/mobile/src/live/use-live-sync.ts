import { useQueryClient } from "@tanstack/react-query";
import { fetch as streamingFetch } from "expo/fetch";
import { useEffect } from "react";
import { AppState } from "react-native";
import { useAuth } from "@/auth/auth";
import type { VaultChange } from "@/api/types";
import { keys } from "@/data/keys";
import { useData } from "@/data/provider";
import { planChanges } from "./plan";
import { SseParser } from "./sse";

const MIN_RETRY = 3_000;
const MAX_RETRY = 60_000;

/**
 * Follows GET /api/vault/events for the active vault while the app is in the foreground, so
 * edits from MCP agents, the web app and other devices show up without pulling to refresh.
 * React Native has no EventSource: the stream is read with expo/fetch and parsed by SseParser.
 * Backgrounded, the stream is closed (battery); on return the app reconnects and refetches.
 */
export function useLiveSync() {
  const { serverUrl, cookie, user } = useAuth();
  const { vault, offline } = useData();
  const qc = useQueryClient();

  useEffect(() => {
    if (!user) return;
    let stopped = false;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let delay = MIN_RETRY;

    const vaultKey = keys.vault(vault);
    // With the offline store, every change goes through it: the copy is updated first, then the
    // screens refetch from it (VaultSync.onData). Without it (web target), refetch from the server.
    const sync = offline?.sync ?? null;
    const catchUp = () => (sync ? sync.kick(0) : void qc.invalidateQueries({ queryKey: vaultKey }));
    const apply = (changes: VaultChange[]) => {
      if (sync) return sync.kick(0);
      const plan = planChanges(changes);
      if (plan.tree) void qc.invalidateQueries({ queryKey: keys.tree(vault) });
      for (const id of plan.notes) void qc.invalidateQueries({ queryKey: keys.note(vault, id) });
      for (const id of plan.removed) qc.removeQueries({ queryKey: keys.note(vault, id) });
      if (plan.tree || plan.notes.length) void qc.invalidateQueries({ queryKey: [...vaultKey, "search"] });
      if (plan.bookmarks || plan.tree) void qc.invalidateQueries({ queryKey: keys.bookmarks(vault) });
      if (plan.attachments) void qc.invalidateQueries({ queryKey: keys.attachments(vault) });
      // Links and tags live in note text, so any note change can move the graph.
      if (plan.tree || plan.notes.length) void qc.invalidateQueries({ queryKey: [...vaultKey, "graph"] });
    };

    const schedule = (ms: number) => {
      if (stopped || AppState.currentState !== "active") return;
      timer = setTimeout(connect, ms);
    };

    async function connect() {
      timer = null;
      if (stopped) return;
      controller = new AbortController();
      const parser = new SseParser((e) => {
        if (e.event === "ready") delay = MIN_RETRY;
        else if (e.event === "resync") catchUp();
        else if (e.event === "limit") delay = MAX_RETRY;
        else if (e.event === "changes") {
          try {
            apply((JSON.parse(e.data) as { changes: VaultChange[] }).changes ?? []);
          } catch {
            // A malformed event is skipped; the next resync catches anything it carried.
          }
        }
      });
      try {
        const url = `${serverUrl}/api/vault/events?vault=${encodeURIComponent(vault ?? "")}`;
        const c = await cookie();
        const res = await streamingFetch(url, {
          headers: c ? { Accept: "text/event-stream", Cookie: c } : { Accept: "text/event-stream" },
          credentials: c ? "omit" : "same-origin",
          signal: controller.signal,
        });
        if (!res.ok || !res.body) throw new Error(`events ${res.status}`);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          parser.push(decoder.decode(value, { stream: true }));
        }
        // The server closes a stream after 15 minutes: reconnect and catch up on what was missed.
        catchUp();
        schedule(parser.retry ?? MIN_RETRY);
      } catch {
        if (stopped) return;
        schedule(delay);
        delay = Math.min(delay * 2, MAX_RETRY);
      } finally {
        controller = null;
      }
    }

    const stop = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      controller?.abort();
      controller = null;
    };

    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") {
        if (!controller && !timer) {
          delay = MIN_RETRY;
          catchUp();
          void connect();
        }
      } else stop();
    });
    if (AppState.currentState === "active") void connect();

    return () => {
      stopped = true;
      sub.remove();
      stop();
    };
  }, [serverUrl, cookie, user, vault, qc, offline]);
}
