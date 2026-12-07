"use client";

import { useEffect, useRef } from "react";
import { getActiveVault } from "../api";
import { useWorkspaceActions } from "../store";
import { startLiveSync } from "./connection";

/**
 * Keeps the open workspace in step with changes made elsewhere (MCP, another tab or device, an
 * import): the file tree, tags, backlinks, search results and open notes refresh without a reload.
 * Renders nothing; mounted once in the workspace. The vault is fixed for the page (switching
 * vaults loads a new page).
 */
export function LiveSync() {
  const actions = useWorkspaceActions();
  const ref = useRef(actions);
  useEffect(() => {
    ref.current = actions;
  });
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const vault = getActiveVault();
    return startLiveSync({
      url: `/api/vault/events${vault ? `?vault=${encodeURIComponent(vault)}` : ""}`,
      apply: (plan) => ref.current.remoteChanged(plan),
      ownSave: (id, at) => ref.current.ownSaveRecent(id, at),
    });
  }, []);
  return null;
}
