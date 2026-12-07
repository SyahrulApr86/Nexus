/**
 * Attachments in the workspace: pure helpers shared by the explorer, the editor (paste and drop
 * uploads), the reading view and the attachment tab. No React, no DOM, so they are unit tested
 * (tests/unit/attachments-ui.test.ts).
 */
import { kindOf, type AttachmentKind } from "@/lib/markdown/attachments";
import { baseName } from "@nexus/core/attachments";

/** One stored attachment, as GET /api/attachments lists it. */
export type AttachmentItem = {
  id: string;
  path: string;
  mime: string;
  size: number;
  sha256?: string;
  createdAt?: string;
};

/** A tab showing one attachment (store.tsx View). */
export type AttachmentView = { type: "attachment"; path: string };

/* The settings, embed and naming rules are shared with the mobile app: they live in @nexus/core. */
export {
  DEFAULT_ATTACHMENT_SETTINGS,
  baseName,
  cleanFolder,
  embedInsert,
  embedLink,
  folderOf,
  formatSize,
  parseSettings,
  uploadFolder,
  uploadName,
  type AttachmentLocation,
  type AttachmentSettings,
  type LinkFormat,
} from "@nexus/core/attachments";

/** Prefix of the explorer's row keys for attachments; note ids are UUIDs and never start with it. */
export const ATTACHMENT_ROW = "att:";

/** "Uploading photo.png…": the inline placeholder while a file uploads. */
export const uploadingLabel = (name: string) => `Uploading ${name}…`;

export function attachmentKind(mime: string): AttachmentKind {
  return kindOf(mime);
}

const KIND_LABEL: Record<AttachmentKind, string> = { image: "Image", pdf: "PDF", audio: "Audio", video: "Video", file: "File" };
export const kindLabel = (mime: string) => KIND_LABEL[kindOf(mime)];

/** Explorer rows for attachments, shaped like notes so the tree sorts and nests them the same way. */
export function attachmentTreeRows(items: readonly AttachmentItem[]) {
  return items.map((a) => ({
    id: `${ATTACHMENT_ROW}${a.path}`,
    path: a.path,
    name: baseName(a.path),
    updatedAt: a.createdAt ?? new Date(0).toISOString(),
  }));
}

export const isAttachmentRow = (id: string) => id.startsWith(ATTACHMENT_ROW);
export const attachmentRowPath = (id: string) => id.slice(ATTACHMENT_ROW.length);

/** Files from a DataTransfer (paste or drop), in the order the user picked them. */
export function filesOf(data: DataTransfer | null): File[] {
  if (!data) return [];
  if (data.files?.length) return [...data.files];
  return [...(data.items ?? [])].flatMap((it) => (it.kind === "file" ? [it.getAsFile()].filter((f): f is File => !!f) : []));
}
