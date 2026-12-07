import { focusManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Network from "expo-network";
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from "react";
import { AppState, Platform } from "react-native";
import { ApiError, createApi, type Api } from "@/api/client";
import { useAuth } from "@/auth/auth";
import { remoteRepository, type NotesRepository } from "./repository";
import { useActiveVault, vaultStore } from "./vault-store";

type DataValue = { api: Api; repo: NotesRepository; vault: string | null };
const DataContext = createContext<DataValue | null>(null);

if (Platform.OS !== "web") {
  // Refetch stale data when the app comes back to the foreground, and pause while offline.
  AppState.addEventListener("change", (s) => focusManager.setFocused(s === "active"));
  onlineManager.setEventListener((setOnline) => {
    const sub = Network.addNetworkStateListener((s) => setOnline(s.isConnected !== false));
    return () => sub.remove();
  });
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Retry network trouble and server errors, never a 4xx: it will not get better.
        retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      },
      mutations: { retry: false },
    },
  });
}

/**
 * Server state for the signed-in user: one QueryClient per user and server, so signing in as
 * someone else (or to another server) never shows the previous account's cached notes.
 */
export function DataProvider({ children }: { children: ReactNode }) {
  const { serverUrl, cookie, user } = useAuth();
  const userId = user?.id ?? null;
  vaultStore.bind(userId);
  const vault = useActiveVault();
  const [queryClient, setQueryClient] = useState(makeQueryClient);
  const [scope, setScope] = useState(`${serverUrl}|${userId}`);
  if (scope !== `${serverUrl}|${userId}`) {
    setScope(`${serverUrl}|${userId}`);
    setQueryClient(makeQueryClient());
  }

  const value = useMemo<DataValue>(() => {
    const api = createApi({ baseUrl: () => serverUrl, cookie, vault: vaultStore.get });
    return { api, repo: remoteRepository(api), vault };
  }, [serverUrl, cookie, vault]);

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
