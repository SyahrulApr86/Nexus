/**
 * Attachment rules shared by the web workspace, the editor package and the mobile app: where a new
 * file is uploaded, how its embed is written (Obsidian wikilink or standard markdown), the name a
 * pasted image gets, and how sizes read. Pure functions, no DOM or React. The settings they read
 * are part of the synced preferences (./preferences).
 */

import { DEFAULT_ATTACHMENT_SETTINGS, cleanFolder, parseAttachmentSettings, type AttachmentSettings, type LinkFormat } from "./preferences";

// The settings themselves (types, defaults, cleaning) belong to the synced preferences document.
export {
  DEFAULT_ATTACHMENT_SETTINGS,
  cleanFolder,
  type AttachmentLocation,
  type AttachmentSettings,
  type LinkFormat,
} from "./preferences";

export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** Saved settings, or the defaults for anything missing or malformed. */
export const parseSettings = (raw: unknown): AttachmentSettings => parseAttachmentSettings(raw);

/**
 * The folder a new attachment is uploaded into. `notePath` is the note being edited (no ".md"),
 * when there is one; without it "same folder as the note" falls back to the vault root.
 */
export function uploadFolder(settings: AttachmentSettings, notePath?: string | null): string {
  if (settings.location === "root") return "";
  if (settings.location === "note") return notePath ? folderOf(notePath) : "";
  return cleanFolder(settings.folder) || DEFAULT_ATTACHMENT_SETTINGS.folder;
}

/** Characters that end or split a `[[wikilink]]`; a path with one is embedded as a markdown image. */
const WIKI_UNSAFE = /[[\]|#^]/;

/**
 * The embed for an uploaded file. `![[path]]` like Obsidian; a path a wikilink cannot carry
 * becomes `![](<url-encoded path>)`, which the reading view resolves the same way.
 */
export function embedLink(path: string, format: LinkFormat = "wiki"): string {
  if (format === "wiki" && !WIKI_UNSAFE.test(path)) return `![[${path}]]`;
  // Markdown form: the alt is the file name without extension, the path URL-encoded per segment.
  const alt = format === "markdown" ? baseName(path).replace(/\.[^.]+$/, "").replace(/[[\]\\]/g, "") : "";
  return `![${alt}](${path.split("/").map(encodeURIComponent).join("/")})`;
}

/**
 * The text inserted when an upload succeeds. Several files dropped at once land one per line:
 * an embed after the first in a batch starts on a new line. At the start of a line that has text
 * (a heading, a list item) the embed gets a line of its own, so it never changes that line's meaning.
 */
export function embedInsert(
  path: string,
  insertedBefore: number,
  at?: { lineStart: boolean; restOfLine: string },
  format: LinkFormat = "wiki",
): string {
  const own = !!at?.lineStart && at.restOfLine.length > 0;
  const lead = insertedBefore > 0 && !at?.lineStart ? "\n" : "";
  return `${lead}${embedLink(path, format)}${own ? "\n" : ""}`;
}

/**
 * Appends embeds to the end of a note as a new paragraph (one blank line after the note's text),
 * each embed on a line of its own. Without the blank line an embed added to a note that already
 * ends in one joined its paragraph, so two uploads read as a single block. Used where there is no
 * caret (the mobile attachments sheet).
 */
export function appendEmbeds(note: string, paths: readonly string[], format: LinkFormat = "wiki"): string {
  if (!paths.length) return note;
  const lines = paths.map((p) => embedLink(p, format)).join("\n");
  // Only trailing blank lines go: "- " (an empty list item) keeps its space.
  const body = note.replace(/(\s*\n)+$/, "");
  if (!body) return `${lines}\n`;
  return `${body}\n\n${lines}\n`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The name a file is uploaded under. A screenshot pasted from the clipboard arrives as
 * "image.png"; like Obsidian it becomes "Pasted image 20261114093012.png".
 */
export function uploadName(name: string, mime: string, pasted: boolean, now = new Date()): string {
  const generic = !name || /^image\.(png|jpe?g|gif|webp|avif)$/i.test(name);
  if (!pasted || !generic) return name || "file";
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : (mime.split("/")[1] ?? "png");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `Pasted image ${stamp}.${ext === "jpeg" ? "jpg" : ext}`;
}

/** "2.4 MB", "830 KB", "512 bytes". */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
