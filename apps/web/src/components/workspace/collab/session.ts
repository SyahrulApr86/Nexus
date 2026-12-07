// The sessions live in @nexus/editor (shared with the mobile editor); this module points them at
// the web app's service: NEXT_PUBLIC_COLLAB_URL or this origin, with the offline outbox's queue.
import { configureCollab } from "@nexus/editor/collab/session";
import { collabUrl } from "@nexus/editor/collab/mode";
import { hasQueuedEdits } from "../offline/offline-api";

configureCollab({
  url: () => (typeof window === "undefined" ? null : collabUrl(process.env.NEXT_PUBLIC_COLLAB_URL, window.location)),
  configured: () => !!process.env.NEXT_PUBLIC_COLLAB_URL?.trim(),
  hasQueuedEdits,
});

export * from "@nexus/editor/collab/session";
