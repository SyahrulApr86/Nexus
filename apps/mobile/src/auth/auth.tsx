import { expoClient } from "@better-auth/expo/client";
import { createAuthClient } from "better-auth/react";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { createContext, use, useCallback, useMemo, useState, type ReactNode } from "react";
import { wipeOffline } from "@/data/local/offline";
import { deleteSql } from "@/data/local/sql-expo";
import { readServerUrl, writeServerUrl } from "./server-url";

/** One Better Auth client per server: the cookie in SecureStore is kept per server by its prefix. */
function makeClient(baseURL: string) {
  const host = baseURL.replace(/^https?:\/\//, "").replace(/[^a-z0-9]/gi, "_");
  return createAuthClient({
    baseURL,
    plugins: [
      expoClient({
        scheme: "nexus",
        storagePrefix: `nexus_${host}`,
        storage: SecureStore,
      }),
    ],
  });
}

export type AuthClient = ReturnType<typeof makeClient>;
export type SessionUser = { id: string; name: string; email: string };

type AuthValue = {
  client: AuthClient;
  serverUrl: string;
  /** Switching servers signs out of the old one first (its cookie stays only in its own slot). */
  setServerUrl: (url: string) => void;
  user: SessionUser | null;
  pending: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  cookie: () => Promise<string>;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [serverUrl, setServer] = useState(readServerUrl);
  const client = useMemo(() => makeClient(serverUrl), [serverUrl]);
  const session = client.useSession();

  const signIn = useCallback(
    async (email: string, password: string) => {
      const { error } = await client.signIn.email({ email, password });
      if (!error) return { error: null };
      if (error.status === 401 || error.status === 400) return { error: "That email and password don’t match an account." };
      if (error.status === 429) return { error: "Too many attempts. Wait a minute and try again." };
      return { error: error.message || "Couldn’t sign in. Check the server address and your connection." };
    },
    [client],
  );

  const value = useMemo<AuthValue>(
    () => ({
      client,
      serverUrl,
      setServerUrl: (url) => {
        writeServerUrl(url);
        setServer(url);
      },
      user: (session.data?.user as SessionUser | undefined) ?? null,
      pending: session.isPending,
      signIn,
      signOut: async () => {
        const id = (session.data?.user as SessionUser | undefined)?.id;
        await client.signOut().catch(() => undefined);
        // This account's offline copy and unsent edits leave the phone with it.
        if (id && Platform.OS !== "web") await wipeOffline(serverUrl, id, deleteSql).catch(() => undefined);
      },
      // The web build (development) rides on the browser's own same-origin cookie instead.
      cookie: async () => (Platform.OS === "web" ? "" : client.getCookie()),
    }),
    [client, serverUrl, session.data, session.isPending, signIn],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthValue {
  const v = use(AuthContext);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
