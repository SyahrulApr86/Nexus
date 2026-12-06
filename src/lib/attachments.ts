import "server-only";
import { createHash } from "node:crypto";
import { and, asc, count, eq, gt, inArray, like, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { attachment, folder, note } from "@/db/schema";
import { attachmentPathProblem, normalizeAttachmentPath, numberedPath } from "@/lib/attachments/path";
import { ALLOWED_EXTENSIONS as ALLOWED, FILE_TYPES, checkFile, sniffType } from "@/lib/attachments/sniff";
import { fetchRemote, type FetchOptions } from "@/lib/attachments/remote";
import { deleteBlob, writeBlob } from "@/lib/attachments/storage";
import { encodePath, rewriteAttachmentLinks, shortestTarget } from "@/lib/attachments/links";
import { isCanvasPath, parseCanvas, serializeCanvas, isNoteFile } from "@/lib/canvas";
import { createAttachmentLookup } from "@/lib/markdown/attachments";
import { importNotes, previewImport, renameFolderTx, rewriteNoteTx, type ImportPreview, type ImportResult } from "@/lib/notes";
import { MiB, HttpError } from "@/lib/session";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Exec = typeof db | Tx;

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

export type AttachmentInfo = { id: string; path: string; mime: string; size: number };
export type AttachmentRow = AttachmentInfo & { sha256: string; createdAt: Date };

const sha256Hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Serialises every attachment write of one vault (upload, delete, import) for the rest of `tx`, so
 * the quota check, the blob on disk and the rows that reference it always agree.
 */
async function lockVault(tx: Tx, vaultId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`attach:${vaultId}`}))`);
}

/** Files and stored bytes of a vault; a blob shared by several paths is counted once. */
async function usage(tx: Exec, vaultId: string) {
  const [files] = await tx.select({ n: count() }).from(attachment).where(eq(attachment.vaultId, vaultId));
  const [bytes] = await tx.execute<{ bytes: string | null }>(
    sql`select coalesce(sum(size), 0)::bigint as bytes from (
          select max(${attachment.size}) as size from ${attachment}
          where ${attachment.vaultId} = ${vaultId} group by ${attachment.sha256}) blobs`,
  );
  return { files: files.n, bytes: Number(bytes?.bytes ?? 0) };
}

async function shaInVault(tx: Exec, vaultId: string, sha: string) {
  const [row] = await tx
    .select({ id: attachment.id })
    .from(attachment)
    .where(and(eq(attachment.vaultId, vaultId), eq(attachment.sha256, sha)))
    .limit(1);
  return !!row;
}

/**
 * Deletes the blobs of `shas` that no row of the vault references any more. Runs after the
 * transaction that dropped the references has committed (a rollback must find its blobs), in its
 * own transaction under the vault lock, so an upload cannot start using a blob while it goes.
 */
export async function collectBlobs(vaultId: string, shas: Iterable<string>) {
  const list = [...new Set(shas)];
  if (!list.length) return;
  await db.transaction(async (tx) => {
    await lockVault(tx, vaultId);
    for (const sha of list) if (!(await shaInVault(tx, vaultId, sha))) await deleteBlob(vaultId, sha);
  });
}

async function ensureFolders(tx: Exec, vaultId: string, path: string) {
  const parts = path.split("/").slice(0, -1);
  const paths = parts.map((_, i) => parts.slice(0, i + 1).join("/"));
  if (paths.length)
    await tx
      .insert(folder)
      .values(paths.map((p) => ({ vaultId, path: p })))
      .onConflictDoNothing();
}

/** `path`, or the first free "name N.ext", in one query. */
async function uniquePath(tx: Exec, vaultId: string, path: string) {
  const dot = path.lastIndexOf(".");
  const stem = path.slice(0, dot);
  const ext = path.slice(dot);
  const taken = await tx
    .select({ path: attachment.path })
    .from(attachment)
    .where(
      and(
        eq(attachment.vaultId, vaultId),
        or(eq(attachment.path, path), like(attachment.path, `${escapeLike(stem)} %${escapeLike(ext)}`)),
      ),
    );
  const used = new Set(taken.map((t) => t.path));
  if (!used.has(path)) return path;
  for (let i = 1; ; i++) if (!used.has(numberedPath(path, i))) return numberedPath(path, i);
}

function assertQuota(current: { files: number; bytes: number }, addFiles: number, addBytes: number) {
  if (current.files + addFiles > ATTACHMENT_LIMITS.vaultFiles)
    throw new HttpError(413, `A vault holds at most ${ATTACHMENT_LIMITS.vaultFiles} attachments`);
  if (current.bytes + addBytes > ATTACHMENT_LIMITS.vaultBytes)
    throw new HttpError(413, "The vault has no room for this file. Delete attachments to free space.");
}

/* ------------------------------------------------------------------ */
/* Upload, read, list, delete                                          */
/* ------------------------------------------------------------------ */

/**
 * Stores one uploaded file at `folder/name` (a taken path gets " 1", " 2"… before the extension).
 * Uploading the same bytes to the same path again returns the existing attachment. Refuses
 * (400/413/415) before anything is written.
 */
export async function uploadAttachment(
  vaultId: string,
  input: { name: string; folder?: string; bytes: Uint8Array },
): Promise<AttachmentInfo> {
  const clean = normalizeAttachmentPath(input.name, input.folder ?? "");
  const problem = attachmentPathProblem(clean);
  if (problem) throw new HttpError(problem === "Unsupported file type" ? 415 : 400, problem);
  if (input.bytes.byteLength > ATTACHMENT_LIMITS.fileBytes)
    throw new HttpError(413, `A file can be at most ${ATTACHMENT_LIMITS.fileBytes / MiB} MiB`);
  const sniffed = checkFile(input.bytes, clean);
  if (!sniffed.ok) throw new HttpError(415, sniffed.reason);
  const sha = sha256Hex(input.bytes);
  const size = input.bytes.byteLength;

  return db.transaction(async (tx) => {
    await lockVault(tx, vaultId);
    const [same] = await tx
      .select({ id: attachment.id, path: attachment.path, mime: attachment.mime, size: attachment.size, sha256: attachment.sha256 })
      .from(attachment)
      .where(and(eq(attachment.vaultId, vaultId), eq(attachment.path, clean)))
      .limit(1);
    if (same && same.sha256 === sha) return { id: same.id, path: same.path, mime: same.mime, size: same.size };

    const path = await uniquePath(tx, vaultId, clean);
    const problem = attachmentPathProblem(path);
    if (problem) throw new HttpError(400, problem);
    const shared = await shaInVault(tx, vaultId, sha);
    assertQuota(await usage(tx, vaultId), 1, shared ? 0 : size);

    const wrote = await writeBlob(vaultId, sha, input.bytes);
    try {
      await ensureFolders(tx, vaultId, path);
      const [row] = await tx
        .insert(attachment)
        .values({ vaultId, path, mime: sniffed.mime, size, sha256: sha })
        .returning({ id: attachment.id, path: attachment.path, mime: attachment.mime, size: attachment.size });
      return row;
    } catch (err) {
      // Still under the vault lock, so no other row can have started using a blob written just now.
      if (wrote) await deleteBlob(vaultId, sha).catch(() => {});
      throw err;
    }
  });
}

/** The attachment at exactly `rawPath`, or null. */
export async function getAttachment(vaultId: string, rawPath: string): Promise<AttachmentRow | null> {
  const path = normalizeAttachmentPath(rawPath);
  if (!path || attachmentPathProblem(path)) return null;
  const [row] = await db
    .select({
      id: attachment.id,
      path: attachment.path,
      mime: attachment.mime,
      size: attachment.size,
      sha256: attachment.sha256,
      createdAt: attachment.createdAt,
    })
    .from(attachment)
    .where(and(eq(attachment.vaultId, vaultId), eq(attachment.path, path)))
    .limit(1);
  return row ?? null;
}

/**
 * One page of the vault's attachments by path (keyset pagination: pass the last path as `after`).
 * `next` is the cursor for the following page, or null on the last one.
 */
export async function listAttachments(vaultId: string, after: string | null, limit: number = ATTACHMENT_LIMITS.pageSize) {
  const n = Math.max(1, Math.min(limit, ATTACHMENT_LIMITS.pageSize));
  const rows = await db
    .select({
      id: attachment.id,
      path: attachment.path,
      mime: attachment.mime,
      size: attachment.size,
      sha256: attachment.sha256,
      createdAt: attachment.createdAt,
    })
    .from(attachment)
    .where(and(eq(attachment.vaultId, vaultId), after === null ? undefined : gt(attachment.path, after)))
    .orderBy(asc(attachment.path))
    .limit(n + 1);
  const items = rows.slice(0, n);
  return { items, next: rows.length > n ? items[items.length - 1].path : null };
}

/** Deletes the attachment at `rawPath` (404 when there is none) and its blob once unused. */
export async function deleteAttachment(vaultId: string, rawPath: string) {
  const path = normalizeAttachmentPath(rawPath);
  if (!path) throw new HttpError(400, "Invalid path");
  const [gone] = await db
    .delete(attachment)
    .where(and(eq(attachment.vaultId, vaultId), eq(attachment.path, path)))
    .returning({ sha256: attachment.sha256 });
  if (!gone) throw new HttpError(404, "Attachment not found");
  await collectBlobs(vaultId, [gone.sha256]);
}

/** "Pasted image 20261207153012": the name of an imported image whose link names nothing usable. */
function stampName(now = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `Pasted image ${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

/** A file name for bytes of `type` downloaded from `url`: the link's last segment, with the right extension. */
export function importName(url: URL, type: keyof typeof FILE_TYPES): string {
  const exts: readonly string[] = FILE_TYPES[type].exts;
  let last = url.pathname.slice(url.pathname.lastIndexOf("/") + 1);
  try {
    last = decodeURIComponent(last);
  } catch {}
  // Keep letters, digits, spaces and a few marks; anything that could mean a path or a link goes.
  let stem = last
    .replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const dot = stem.lastIndexOf(".");
  if (dot > 0) stem = stem.slice(0, dot).trim();
  stem = stem.replace(/^\.+/, "").slice(0, 80).trim();
  if (!stem) stem = stampName();
  return `${stem}.${exts[0]}`;
}

/**
 * Downloads an image from `rawUrl` (src/lib/attachments/remote.ts: http(s) only, no private or
 * internal address, redirects re-checked, size cap, deadline) and stores it like an upload into
 * `folder`. Only images are imported (415 otherwise).
 */
export async function importAttachmentFromUrl(
  vaultId: string,
  input: { url: string; folder?: string },
  opts: Omit<FetchOptions, "maxBytes"> = {},
): Promise<AttachmentInfo> {
  const file = await fetchRemote(input.url, { ...opts, maxBytes: ATTACHMENT_LIMITS.fileBytes }).catch((err: unknown) => {
    const e = err as { status?: number; message?: string };
    throw new HttpError(e.status && e.status >= 400 ? e.status : 502, e.message || "The download failed");
  });
  const type = sniffType(file.bytes);
  if (!type || FILE_TYPES[type].kind !== "image") throw new HttpError(415, "That link is not an image Nexus can store (PNG, JPEG, GIF, WebP, AVIF or SVG)");
  return uploadAttachment(vaultId, { name: importName(file.finalUrl, type), folder: input.folder ?? "", bytes: file.bytes });
}

/* ------------------------------------------------------------------ */
/* Rename and move                                                     */
/* ------------------------------------------------------------------ */

/** Notes scanned per link rewrite at most; a vault holds far fewer notes that name one file. */
const MAX_REWRITE_SCAN = 20_000;

/**
 * Moves attachment rows (`moves`: old path → new path, both normalised and checked) and points every
 * link to them at the new paths, all inside `tx` and under the vault's attachment lock. Links are
 * matched the way the reading view resolves them (exact path, else the shortest path with that file
 * name), using the vault's attachments from before the move. Returns how many notes changed.
 */
async function moveAttachmentsTx(tx: Tx, vaultId: string, moves: Map<string, string>): Promise<number> {
  if (!moves.size) return 0;
  const rows = await tx
    .select({ id: attachment.id, path: attachment.path, mime: attachment.mime })
    .from(attachment)
    .where(eq(attachment.vaultId, vaultId));
  const before = createAttachmentLookup(rows);
  const remaining = new Set(rows.map((r) => r.path));
  for (const from of moves.keys()) {
    if (!remaining.has(from)) throw new HttpError(404, "Attachment not found");
    remaining.delete(from);
  }
  for (const to of moves.values()) {
    if (remaining.has(to)) throw new HttpError(409, `${to} already exists`);
    remaining.add(to);
  }
  if (remaining.size !== rows.length) throw new HttpError(409, "Two files cannot move to the same path");
  const after = createAttachmentLookup(rows.map((r) => ({ ...r, path: moves.get(r.path) ?? r.path })));

  // Two passes so a swap (a → b, b → a) never trips the unique index halfway.
  const byPath = new Map(rows.map((r) => [r.path, r.id]));
  for (const [from] of moves) await tx.update(attachment).set({ path: `__nexus_moving__/${byPath.get(from)}` }).where(eq(attachment.id, byPath.get(from)!));
  for (const [from, to] of moves) {
    await ensureFolders(tx, vaultId, to);
    await tx.update(attachment).set({ path: to }).where(eq(attachment.id, byPath.get(from)!));
  }

  const movedTarget = (target: string) => {
    const hit = before(target);
    return hit ? (moves.get(hit.path) ?? null) : null;
  };
  const targetFor = shortestTarget((t) => after(t)?.path ?? null);

  // Only notes that mention a moved file name (raw or URL-encoded) can link to it.
  const names = new Set<string>();
  for (const from of moves.keys()) {
    const base = from.slice(from.lastIndexOf("/") + 1);
    names.add(`%${escapeLike(base)}%`);
    names.add(`%${escapeLike(encodePath(base))}%`);
  }
  const candidates = await tx
    .select({ id: note.id, path: note.path, content: note.content })
    .from(note)
    .where(and(eq(note.vaultId, vaultId), sql`${note.content} ilike any(${sql`array[${sql.join([...names].map((n) => sql`${n}`), sql`, `)}]::text[]`})`))
    .limit(MAX_REWRITE_SCAN);

  let changed = 0;
  for (const n of candidates) {
    const next = isCanvasPath(n.path)
      ? rewriteCanvasAttachments(n.content, movedTarget, (text) => rewriteAttachmentLinks(text, movedTarget, targetFor))
      : rewriteAttachmentLinks(n.content, movedTarget, targetFor);
    if (next === null || next === n.content) continue;
    await rewriteNoteTx(tx, vaultId, n.id, n.path, next);
    changed++;
  }
  return changed;
}

/** A canvas: image cards hold a vault path; text cards are markdown. */
function rewriteCanvasAttachments(
  content: string,
  moved: (target: string) => string | null,
  rewriteText: (text: string) => string | null,
): string | null {
  const parsed = parseCanvas(content);
  if (!parsed.ok) return null;
  let changed = false;
  const nodes = parsed.doc.nodes.map((n) => {
    if (n.type === "file" && !isNoteFile(n.file)) {
      const to = moved(n.file);
      if (to !== null && to !== n.file) {
        changed = true;
        return { ...n, file: to };
      }
    }
    if (n.type === "text") {
      const next = rewriteText(n.text);
      if (next !== null && next !== n.text) {
        changed = true;
        return { ...n, text: next };
      }
    }
    return n;
  });
  return changed ? serializeCanvas({ ...parsed.doc, nodes }) : null;
}

/**
 * Renames or moves one attachment to `rawTo` and updates every link to it. The extension stays: a
 * new name without one gets the old extension, a different extension is refused (the bytes would no
 * longer match it). 404 when the file is not there, 409 when the new path is taken.
 */
export async function renameAttachment(vaultId: string, rawFrom: string, rawTo: string) {
  const from = normalizeAttachmentPath(rawFrom);
  if (!from || attachmentPathProblem(from)) throw new HttpError(404, "Attachment not found");
  const ext = from.slice(from.lastIndexOf("."));
  let to = normalizeAttachmentPath(rawTo.trim());
  if (!to) throw new HttpError(400, "Invalid path");
  const base = to.slice(to.lastIndexOf("/") + 1);
  const toExt = base.includes(".") ? base.slice(base.lastIndexOf(".")) : "";
  if (toExt.toLowerCase() !== ext.toLowerCase()) {
    if (toExt && ALLOWED.has(toExt.slice(1).toLowerCase())) throw new HttpError(400, `The extension must stay ${ext}`);
    to = `${to}${ext}`;
  } else if (toExt !== ext) to = `${to.slice(0, -ext.length)}${ext}`;
  const problem = attachmentPathProblem(to);
  if (problem) throw new HttpError(400, problem);
  if (to === from) return { path: from, updatedLinks: 0 };
  return db.transaction(async (tx) => {
    await lockVault(tx, vaultId);
    const updatedLinks = await moveAttachmentsTx(tx, vaultId, new Map([[from, to]]));
    return { path: to, updatedLinks };
  });
}

/**
 * Renames a folder with everything in it: notes and subfolders (src/lib/notes.ts) and the
 * attachments under it, whose links are updated, in one transaction.
 */
export async function renameFolderWithAttachments(vaultId: string, from: string, to: string) {
  return db.transaction(async (tx) => {
    await lockVault(tx, vaultId);
    const res = await renameFolderTx(tx, vaultId, from, to);
    const inside = await tx
      .select({ path: attachment.path })
      .from(attachment)
      .where(and(eq(attachment.vaultId, vaultId), like(attachment.path, `${escapeLike(res.src)}/%`)));
    const moves = new Map<string, string>();
    for (const a of inside) {
      const next = normalizeAttachmentPath(res.dst + a.path.slice(res.src.length));
      const problem = attachmentPathProblem(next);
      if (!next || problem) throw new HttpError(400, problem ?? "Invalid path");
      moves.set(a.path, next);
    }
    const updatedLinks = await moveAttachmentsTx(tx, vaultId, moves);
    return { moved: res.moved, attachments: moves.size, updatedLinks };
  });
}

/* ------------------------------------------------------------------ */
/* Vault import / export                                               */
/* ------------------------------------------------------------------ */

export type PlannedAttachment = { data: Uint8Array; mime: string; sha256: string };
export type AttachmentPlan = { byPath: Map<string, PlannedAttachment>; skipped: { path: string; reason: string }[] };

/** The attachments an import would write, by normalised path, after the same checks as an upload. */
export function planAttachments(files: { path: string; data: Uint8Array }[]): AttachmentPlan {
  const byPath = new Map<string, PlannedAttachment>();
  const skipped: AttachmentPlan["skipped"] = [];
  for (const f of files) {
    const path = normalizeAttachmentPath(f.path);
    if (!path) continue;
    const problem = attachmentPathProblem(path);
    if (problem) {
      skipped.push({ path: f.path.slice(0, 200), reason: problem });
      continue;
    }
    if (f.data.byteLength > ATTACHMENT_LIMITS.fileBytes) {
      skipped.push({ path, reason: "File is too large" });
      continue;
    }
    const sniffed = checkFile(f.data, path);
    if (!sniffed.ok) {
      skipped.push({ path, reason: sniffed.reason });
      continue;
    }
    byPath.set(path, { data: f.data, mime: sniffed.mime, sha256: sha256Hex(f.data) });
  }
  return { byPath, skipped };
}

/** Paths of `paths` that already hold an attachment (dry run of an import). */
export async function existingAttachmentPaths(vaultId: string, paths: string[]): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < paths.length; i += 500) {
    const rows = await db
      .select({ path: attachment.path })
      .from(attachment)
      .where(and(eq(attachment.vaultId, vaultId), inArray(attachment.path, paths.slice(i, i + 500))));
    for (const r of rows) out.push(r.path);
  }
  return out;
}

/**
 * Writes an import's attachments inside the import's transaction: upsert by path (a file at an
 * existing path replaces it), then the quota check. When anything later in `tx` fails, the caller
 * runs `discard()` before the transaction ends (the vault lock is still held, so no other row can
 * have started using a blob written here). After commit it passes `replaced` to collectBlobs.
 */
export async function importAttachmentsTx(tx: Tx, vaultId: string, plan: AttachmentPlan["byPath"]) {
  const written: string[] = [];
  let created = 0;
  let updated = 0;
  const replaced = new Set<string>();
  if (!plan.size) return { created, updated, replaced, discard: async () => {} };
  await lockVault(tx, vaultId);
  const discard = async () => {
    for (const sha of written) await deleteBlob(vaultId, sha).catch(() => {});
  };
  try {
    const entries = [...plan];
    for (let i = 0; i < entries.length; i += 500) {
      const part = entries.slice(i, i + 500);
      const existing = await tx
        .select({ path: attachment.path, sha256: attachment.sha256 })
        .from(attachment)
        .where(and(eq(attachment.vaultId, vaultId), inArray(attachment.path, part.map(([p]) => p))));
      const before = new Map(existing.map((e) => [e.path, e.sha256]));
      for (const [path, f] of part) {
        const old = before.get(path);
        if (old === f.sha256) continue; // unchanged
        if (await writeBlob(vaultId, f.sha256, f.data)) written.push(f.sha256);
        await ensureFolders(tx, vaultId, path);
        await tx
          .insert(attachment)
          .values({ vaultId, path, mime: f.mime, size: f.data.byteLength, sha256: f.sha256 })
          .onConflictDoUpdate({
            target: [attachment.vaultId, attachment.path],
            set: { mime: sql`excluded.mime`, size: sql`excluded.size`, sha256: sql`excluded.sha256` },
          });
        if (old === undefined) created++;
        else {
          updated++;
          replaced.add(old);
        }
      }
    }
    assertQuota(await usage(tx, vaultId), 0, 0);
  } catch (err) {
    await discard();
    throw err;
  }
  return { created, updated, replaced, discard };
}

/** One page of attachments for a streaming export, by path after `afterPath`. */
export async function exportAttachmentPage(vaultId: string, afterPath: string | null, limit: number) {
  return db
    .select({ path: attachment.path, sha256: attachment.sha256 })
    .from(attachment)
    .where(and(eq(attachment.vaultId, vaultId), afterPath === null ? undefined : gt(attachment.path, afterPath)))
    .orderBy(asc(attachment.path))
    .limit(limit);
}

export type VaultImportResult = ImportResult & { attachments: { created: number; updated: number } };

/**
 * Imports notes and attachments in one transaction: either all of it lands or none of it does.
 * Skipped files of both kinds are listed in `skipped`.
 */
export async function importVault(
  vaultId: string,
  notes: { path: string; content: string }[],
  files: { path: string; data: Uint8Array }[],
): Promise<VaultImportResult> {
  const plan = planAttachments(files);
  let stats = { created: 0, updated: 0, replaced: new Set<string>() };
  const res = await importNotes(vaultId, notes, async (tx) => {
    const r = await importAttachmentsTx(tx, vaultId, plan.byPath);
    stats = r;
    return { discard: r.discard };
  });
  await collectBlobs(vaultId, stats.replaced);
  return {
    ...res,
    skipped: [...res.skipped, ...plan.skipped],
    attachments: { created: stats.created, updated: stats.updated },
  };
}

export type VaultImportPreview = ImportPreview & { attachments: number; attachmentConflicts: string[] };

/**
 * Dry run of importVault. `conflicts` lists every path that would be overwritten, notes (no
 * extension) and attachments (with theirs) together, sorted; `attachmentConflicts` repeats the
 * attachment ones. `total` counts notes, `attachments` the attachments it would write.
 */
export async function previewVaultImport(
  vaultId: string,
  notes: { path: string; content: string }[],
  files: { path: string; data: Uint8Array }[],
): Promise<VaultImportPreview> {
  const preview = await previewImport(vaultId, notes);
  const { byPath } = planAttachments(files);
  const attachmentConflicts = (await existingAttachmentPaths(vaultId, [...byPath.keys()])).sort();
  return {
    conflicts: [...preview.conflicts, ...attachmentConflicts].sort(),
    total: preview.total,
    attachments: byPath.size,
    attachmentConflicts,
  };
}
