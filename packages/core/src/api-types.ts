/**
 * The HTTP API's wire contract: limits, request body schemas (zod) and response shapes for the
 * note, vault, search and attachment endpoints under /api. The web server validates with these
 * schemas; the web client and the mobile app type their requests and responses with them.
 *
 * Response types describe the JSON as it arrives: every timestamp is an ISO-8601 string.
 * Errors from any endpoint have the shape ApiError (status 4xx/5xx).
 */
import { z } from "zod";
import { isUnsafePath } from "./markdown/parse";

const KiB = 1024;
const MiB = 1024 * KiB;

/* ------------------------------------------------------------------ */
/* Shared                                                              */
/* ------------------------------------------------------------------ */

/** Every error response: { error } plus zod `issues` for a 400 "Invalid input". */
export type ApiError = { error: string; issues?: unknown };

/** UTF-8 byte length without Buffer or TextEncoder, so it runs the same in Node, browsers and Hermes. */
export function utf8Length(s: string): number {
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      bytes += 4; // a surrogate pair is one 4-byte code point
      i++;
    } else bytes += 3; // the rest of the BMP, and a lone surrogate (encoded as U+FFFD)
  }
  return bytes;
}

const hasNul = (s: string) => s.includes("\u0000");

/** An id in a URL or body. */
export const Id = z.uuid();

/* ------------------------------------------------------------------ */
/* Notes                                                               */
/* ------------------------------------------------------------------ */

/** Policy values: generous for a personal vault, small enough that no request can exhaust the server. */
export const LIMITS = {
  /** Characters in a path as typed or imported, before normalisation. */
  rawPath: 500,
  /** Characters in a normalised path. */
  path: 500,
  /** Folder depth of a path (segments). */
  segments: 32,
  /** Characters in one path segment (a common file-system limit). */
  segment: 255,
  /** UTF-8 bytes in one note. */
  noteBytes: 5 * 1024 * 1024,
  /** Notes in one vault. */
  vaultNotes: 20_000,
  /** UTF-8 bytes of all notes in one vault. */
  vaultBytes: 500 * 1024 * 1024,
  /** Distinct links and tags indexed per note; the rest of the note is still saved. */
  linksPerNote: 1_000,
  tagsPerNote: 200,
} as const;

/** Raw path from a request body: bounded, no NUL. Normalised and checked again by the server. */
export const NotePath = z
  .string()
  .max(LIMITS.rawPath)
  .refine((s) => !hasNul(s), "Path must not contain NUL");

/** Note content from a request body: at most LIMITS.noteBytes of UTF-8, no NUL (Postgres text refuses it). */
export const NoteContent = z
  .string()
  .refine((s) => s.length <= LIMITS.noteBytes && utf8Length(s) <= LIMITS.noteBytes, "Note is too large")
  .refine((s) => !hasNul(s), "Content must not contain NUL");

/** Why a normalised path is refused, or null when it is fine. */
export function pathProblem(path: string): string | null {
  if (!path) return "Invalid path";
  if (path.length > LIMITS.path) return "Path is too long";
  const segs = path.split("/");
  if (segs.length > LIMITS.segments) return "Path is nested too deeply";
  if (segs.some((s) => s.length > LIMITS.segment)) return "A path segment is too long";
  if (isUnsafePath(path)) return "Invalid path";
  return null;
}

/** POST /api/notes */
export const CreateNoteBody = z.object({
  path: NotePath,
  content: NoteContent.optional(),
});
export type CreateNoteBody = z.infer<typeof CreateNoteBody>;

/** PATCH /api/notes/:id. A different stored updatedAt than baseUpdatedAt is a 409 NoteConflict. */
export const PatchNoteBody = z
  .object({
    content: NoteContent.optional(),
    path: NotePath.optional(),
    /** Optimistic concurrency: the updatedAt the client last saw; a different stored one is a 409. */
    baseUpdatedAt: z.iso.datetime({ offset: true }).optional(),
  })
  .refine((b) => b.content !== undefined || b.path !== undefined, "Nothing to update");
export type PatchNoteBody = z.infer<typeof PatchNoteBody>;

/** One entry of GET /api/notes. */
export type NoteListItem = { id: string; path: string; name: string; updatedAt: string };

/** GET /api/notes: every note (by path) and every folder path of the vault. */
export type NoteTree = { notes: NoteListItem[]; folders: string[] };

/** A note linking to the one requested, with the line holding its first link (or null). */
export type Backlink = { id: string; path: string; name: string; context: string | null };

/** GET /api/notes/:id */
export type NoteDetail = {
  id: string;
  vaultId: string;
  path: string;
  name: string;
  content: string;
  frontmatter: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  backlinks: Backlink[];
};

/** POST /api/notes/batch: the notes to read, at most NOTES_BATCH_MAX per request. */
export const NOTES_BATCH_MAX = 100;
export const NotesBatchBody = z.object({ ids: z.array(Id).min(1).max(NOTES_BATCH_MAX) });

/** A note as POST /api/notes/batch returns it: NoteDetail without backlinks (a phone computes them locally). */
export type SyncNote = Omit<NoteDetail, "backlinks">;

/** POST /api/notes/batch: the requested notes that exist in the vault; unknown ids are left out. */
export type NotesBatchResult = { notes: SyncNote[] };

/** POST /api/notes (the path may get " 1", " 2"… when taken). */
export type CreatedNote = { id: string; path: string; name: string };

/** PATCH /api/notes/:id: updatedAt after a content write; path, name, updatedLinks after a rename. */
export type PatchNoteResult = {
  id: string;
  updatedAt?: string;
  path?: string;
  name?: string;
  updatedLinks?: number;
};

/** The 409 body of a PATCH whose baseUpdatedAt is stale: the note as the server holds it now. */
export type NoteConflict = {
  error: "conflict";
  note: { id: string; content: string; updatedAt: string };
};

/* ------------------------------------------------------------------ */
/* Vaults                                                              */
/* ------------------------------------------------------------------ */

export const VAULT_LIMITS = {
  /** Vaults one user may own. */
  vaults: 20,
  /** Characters in a vault name. */
  name: 100,
  /** Notes across all of a user's vaults: five vaults' worth. */
  userNotes: LIMITS.vaultNotes * 5,
  /** UTF-8 bytes of notes across all of a user's vaults: five vaults' worth. */
  userBytes: LIMITS.vaultBytes * 5,
} as const;

/** A vault name from a request body: trimmed, 1 to 100 characters, no control characters or slashes. */
export const VaultName = z
  .string()
  .trim()
  .min(1, "Give the vault a name")
  .max(VAULT_LIMITS.name, `A vault name has at most ${VAULT_LIMITS.name} characters`)
  .refine((s) => !/[\u0000-\u001f\u007f/\\]/.test(s), "A vault name cannot contain slashes or control characters");

/** POST /api/vaults and PATCH /api/vaults/:id */
export const VaultNameBody = z.object({ name: VaultName }).strict();
export type VaultNameBody = z.infer<typeof VaultNameBody>;

/** DELETE /api/vaults/:id: the vault's exact name, typed by the user. */
export const DeleteVaultBody = z.object({ confirm: z.string().max(1 * KiB) }).strict();
export type DeleteVaultBody = z.infer<typeof DeleteVaultBody>;

/** One entry of GET /api/vaults, oldest first; the oldest is the default vault. */
export type VaultSummary = { id: string; name: string; createdAt: string; isDefault: boolean; notes: number };

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

export type SearchSort = "relevance" | "modified" | "created" | "name";
export const SEARCH_SORTS: readonly SearchSort[] = ["relevance", "modified", "created", "name"];

/** No page of GET /api/search starts past this offset (400); `capped` says more hits exist beyond it. */
export const MAX_SEARCH_OFFSET = 1_000;

/** Snippet match markers: U+0002 opens a match, U+0003 closes it. */
export const MARK_START = "\u0002";
export const MARK_STOP = "\u0003";

export type SearchHit = {
  id: string;
  path: string;
  name: string;
  /** First fragment, matches wrapped in MARK_START (U+0002) / MARK_STOP (U+0003); "" without text terms. */
  snippet: string;
  /** Up to 3 fragments marked like `snippet`; [] without text terms. */
  snippets: string[];
  /** Approximate occurrences of the positive terms in name and content. */
  matchCount: number;
  updatedAt: string;
};

/** GET /api/search?q=…&sort=…&offset=…&limit=… (query syntax: ./search-query.ts). */
export type SearchResult = {
  hits: SearchHit[];
  /** More hits follow at an offset a search may still start at (at most MAX_SEARCH_OFFSET). */
  hasMore: boolean;
  /** More hits follow, but past MAX_SEARCH_OFFSET, where no page can start: narrow the query. */
  capped: boolean;
  /** The whole corrected query for "Did you mean …?", or null. */
  suggestion: string | null;
  /** True when the hits come from the typo-tolerant fallback. */
  fuzzy: boolean;
  /** Positive words and phrases (lowercased) for client highlighting. */
  terms: string[];
};

/* ------------------------------------------------------------------ */
/* Attachments                                                         */
/* ------------------------------------------------------------------ */

/** Policy values for attachments (see README, Attachments). */
export const ATTACHMENT_LIMITS = {
  /** Bytes in one file. */
  fileBytes: 25 * MiB,
  /** Bytes stored for one vault, each distinct file (blob) counted once. */
  vaultBytes: 1024 * MiB,
  /** Attachment rows in one vault. */
  vaultFiles: 20_000,
  /** Rows per page of GET /api/attachments. */
  pageSize: 500,
} as const;

/** POST /api/attachments (201) and POST /api/attachments/import-url. */
export type AttachmentInfo = { id: string; path: string; mime: string; size: number };

/** One entry of GET /api/attachments. */
export type AttachmentListItem = AttachmentInfo & { sha256: string; createdAt: string };

/** GET /api/attachments?after=&limit=: a page by path; pass `next` as `after` for the next one. */
export type AttachmentPage = { items: AttachmentListItem[]; next: string | null };

/** PATCH /api/attachments: rename or move; links to the file are rewritten. */
export const RenameAttachmentBody = z.object({ path: NotePath, newPath: NotePath });
export type RenameAttachmentBody = z.infer<typeof RenameAttachmentBody>;
export type RenameAttachmentResult = { path: string; updatedLinks: number };
