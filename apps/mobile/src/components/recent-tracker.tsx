import { usePathname } from "expo-router";
import { useEffect } from "react";
import { useAuth } from "@/auth/auth";
import { useActiveVault } from "@/data/vault-store";
import { recents } from "@/lib/recents";

/**
 * Remembers which notes were opened, per user and vault, for the quick switcher's recent list.
 * It watches the route rather than the note screen, so every way into a note counts.
 */
export function RecentTracker() {
  const { user } = useAuth();
  const vault = useActiveVault();
  const pathname = usePathname();
  recents.bind(user?.id ?? null, vault);
  useEffect(() => {
    const m = /^\/note\/([^/?#]+)/.exec(pathname);
    if (m) recents.record(decodeURIComponent(m[1]));
  }, [pathname]);
  return null;
}
