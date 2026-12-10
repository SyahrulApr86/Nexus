import { focusManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Network from "expo-network";
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from "react";
import { AppState, Platform } from "react-native";
import { ApiError, createApi, type Api } from "@/api/client";
import { useAuth, type AuthClient } from "@/auth/auth";
import { notices } from "@/lib/notices";
import { keys } from "./keys";
import { OfflineSession, databaseName } from "./local/offline";
import { localFirstRepository } from "./local/repository";
import { openSql } from "./local/sql-expo";
import type { VaultSync } from "./local/sync";
import { remoteRepository, type NotesRepository } from "./repository";
import { useActiveVault, vaultStore } from "./vault-store";

/** The offline layer for the open vault; null on the web target (it stays remote-only). */
export type OfflineValue = { session: OfflineSession; sync: VaultSync };
type DataValue = { api: Api; repo: NotesRepository; vault: string | null; offline: OfflineValue | null };

const network = {
  isOnline: () => onlineManager.isOnline(),
  subscribe: (fn: (online: boolean) => void) => onlineManager.subscribe(fn),
};
/** How often the network state is read while the phone looks offline. */
const OFFLINE_POLL_MS = 5_000;
const DataContext = createContext<DataValue | null>(null);

if (Platform.OS !== "web") {
  // Refetch stale data when the app comes back to the foreground, and pause while offline.
  AppState.addEventListener("change", (s) => focusManager.setFocused(s === "active"));
  onlineManager.setEventListener((setOnline) => {
    const sub = Network.addNetworkStateListener((s) => setOnline(s.isConnected !== false));
    // The change event is not always delivered (seen on Android when airplane mode ends with the
    // app in the foreground), so while offline the state is also read every few seconds.
    const poll = setInterval(() => {
      if (onlineManager.isOnline() || AppState.currentState !== "active") return;
      Network.getNetworkStateAsync()
        .then((s) => s.isConnected !== false && setOnline(true))
        .catch(() => {});
    }, OFFLINE_POLL_MS);
    return () => {
      sub.remove();
      clearInterval(poll);
    };
  });
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Reads are served by the device's copy offline (phase 3): never pause them for the network.
        networkMode: "always",
        // Retry network trouble and server errors, never a 4xx: it will not get better.
        retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      },
      // Edits queue in the outbox offline, so they run without a connection too.
      mutations: { retry: false, networkMode: "always" },
    },
  });
}

/**
 * Server state for the signed-in user: one QueryClient per user and server, so signing in as
 * someone else (or to another server) never shows the previous account's cached notes.
 */
/**
 * The phone's offline layer for one user on one server (phase 3). The web target has no SQLite
 * file storage worth trusting (it is a layout check), so it stays remote-only.
 */
function makeOffline(serverUrl: string, userId: string | null, client: AuthClient, qc: QueryClient): OfflineSession | null {
  if (Platform.OS === "web" || !userId) return null;
  return new OfflineSession({
    name: databaseName(serverUrl, userId),
    open: openSql,
    api: { baseUrl: () => serverUrl, cookie: async () => client.getCookie() },
    network,
    onData: (v, c) => {
      if (c.tree) void qc.invalidateQueries({ queryKey: keys.tree(v) });
      for (const id of c.notes ?? []) void qc.invalidateQueries({ queryKey: keys.note(v, id) });
      for (const id of c.removed ?? []) qc.removeQueries({ queryKey: keys.note(v, id) });
      if (c.tree || c.notes?.length) void qc.invalidateQueries({ queryKey: [...keys.vault(v), "search"] });
    },
    onConflict: () => undefined,
    onNotice: (message) => notices.push(message),
  });
}

type Scope = { key: string; queryClient: QueryClient; offline: OfflineSession | null };

function makeScope(serverUrl: string, userId: string | null, client: AuthClient): Scope {
  const queryClient = makeQueryClient();
  return { key: `${serverUrl}|${userId}`, queryClient, offline: makeOffline(serverUrl, userId, client, queryClient) };
}

/**
 * Server state for the signed-in user: one QueryClient (and one offline store) per user and
 * server, so signing in as someone else (or to another server) never shows the previous
 * account's notes. Made during render, so the first queries already read the device's copy.
 */
export function DataProvider({ children }: { children: ReactNode }) {
  const { serverUrl, cookie, user, client } = useAuth();
  const userId = user?.id ?? null;
  vaultStore.bind(userId);
  const vault = useActiveVault();
  const [scope, setScope] = useState(() => makeScope(serverUrl, userId, client));
  if (scope.key !== `${serverUrl}|${userId}`) setScope(makeScope(serverUrl, userId, client));
  const { queryClient, offline } = scope;
  useEffect(() => {
    if (!offline) return;
    offline.retain();
    return () => offline.release();
  }, [offline]);

  const value = useMemo<DataValue>(() => {
    const api = createApi({ baseUrl: () => serverUrl, cookie, vault: vaultStore.get });
    if (!offline) return { api, repo: remoteRepository(api), vault, offline: null };
    const sync = offline.vault(vault);
    return { api, repo: localFirstRepository(api, sync), vault, offline: { session: offline, sync } };
  }, [serverUrl, cookie, vault, offline]);

  useEffect(() => () => queryClient.clear(), [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <DataContext value={value}>{children}</DataContext>
    </QueryClientProvider>
  );
}

export function useData(): DataValue {
  const v = use(DataContext);
  if (!v) throw new Error("useData outside DataProvider");
  return v;
}
