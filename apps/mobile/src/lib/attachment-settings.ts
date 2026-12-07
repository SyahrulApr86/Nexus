import { parseSettings, type AttachmentSettings } from "@nexus/core/attachments";
import { prefs } from "./prefs";

/** Attachment preferences, the web app's shape and key ("nexus-attachments"), kept on the phone. */
const KEY = "nexus-attachments";

export function readAttachmentSettings(): AttachmentSettings {
  try {
    return parseSettings(JSON.parse(prefs.get(KEY) ?? "null"));
  } catch {
    return parseSettings(null);
  }
}

export function setAttachmentSettings(patch: Partial<AttachmentSettings>) {
  prefs.set(KEY, JSON.stringify({ ...readAttachmentSettings(), ...patch }));
}
