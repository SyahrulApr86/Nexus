import Storage from "expo-sqlite/kv-store";

/**
 * Small, non-secret preferences that must be readable synchronously at start (server URL, the
 * active vault, theme). Secrets (the session cookie) never go here: Better Auth keeps them in
 * SecureStore. The web build uses localStorage instead (prefs.web.ts).
 */
export const prefs = {
  get: (key: string): string | null => {
    try {
      return Storage.getItemSync(key);
    } catch {
      return null;
    }
  },
  set: (key: string, value: string | null): void => {
    try {
      if (value === null) Storage.removeItemSync(key);
      else Storage.setItemSync(key, value);
    } catch {
      // A failed write only loses a preference; the app keeps working with the default.
    }
  },
};
