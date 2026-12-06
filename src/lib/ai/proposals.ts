import "server-only";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { db } from "@/db";
import { aiProposal, type AiProposalStatus } from "@/db/schema";
import { isCanvasPath } from "@/lib/canvas";
import { basename, normalizePath } from "@/lib/markdown/parse";
import type { AppendToNoteInput, CreateNoteInput, MoveNoteInput, UpdateNoteInput } from "@/lib/mcp/schemas";
import { findNote, pathTaken, readNoteRow, templateContent } from "@/lib/mcp/vault-ops";
import { createNote, LIMITS, renameNote, updateContent } from "@/lib/notes";
import { HttpError } from "@/lib/session";
import { applyTemplate, renderTemplate } from "@/lib/templates";

/*
 * The assistant never writes on its own. Its write tools (create_note, update_note, append_to_note,
 * move_note) compute the exact change and store it as a proposal; the panel shows the diff and the
 * user applies or discards it. Applying writes exactly the reviewed text through the app's normal
 * write path (revisions, link index, collab NOTIFY), and only if the note still has the version the
 * proposal was computed from: otherwise it is marked "conflict" and nothing is written.
 */

export type ProposalView = {
  id: string;
  tool: string;
  noteId: string | null;
  path: string;
  newPath: string | null;
  before: string;
  after: string;
  status: AiProposalStatus;
  createdAt: string;
};

type Row = typeof aiProposal.$inferSelect;

export const viewOf = (r: Row): ProposalView => ({
  id: r.id,
  tool: r.tool,
  noteId: r.noteId,
  path: r.path,
  newPath: r.newPath,
  before: r.before,
  after: r.after,
  status: r.status,
  createdAt: r.createdAt.toISOString(),
});

export type ProposalScope = { userId: string; vaultId: string; conversationId: string };

function assertMarkdown(path: string) {
  if (isCanvasPath(path)) throw new HttpError(400, "That is a canvas (.canvas) file. The assistant edits markdown notes only.");
}

function assertSize(text: string) {
  if (text.length > LIMITS.noteBytes || Buffer.byteLength(text, "utf8") > LIMITS.noteBytes)
    throw new HttpError(413, "The note would be too large");
}

function conflict(current: Date): never {
  throw new HttpError(409, "conflict", { error: "conflict", note: { updatedAt: current } });
}

async function insert(scope: ProposalScope, values: Omit<typeof aiProposal.$inferInsert, "userId" | "vaultId" | "conversationId">) {
  const [row] = await db
    .insert(aiProposal)
    .values({ ...values, userId: scope.userId, vaultId: scope.vaultId, conversationId: scope.conversationId })
    .returning();
  return viewOf(row);
}

export async function proposeCreate(scope: ProposalScope, args: z.infer<typeof CreateNoteInput>) {
  const clean = normalizePath(args.path);
  if (!clean) throw new HttpError(400, "Invalid path");
  assertMarkdown(clean);
  if (await pathTaken(scope.vaultId, clean))
    throw new HttpError(409, `A note already exists at "${clean}". Read it and use update_note or append_to_note.`);
  let text = args.content ?? "";
  if (args.template) {
    const rendered = renderTemplate(await templateContent(scope.vaultId, args.template), { title: basename(clean), now: new Date() });
    text = applyTemplate(text, rendered, 0).text;
  }
  assertSize(text);
  return insert(scope, { tool: "create_note", path: clean, before: "", after: text });
}

export async function proposeUpdate(scope: ProposalScope, args: z.infer<typeof UpdateNoteInput>) {
  const ref = await findNote(scope.vaultId, { path: args.path, id: args.id });
  assertMarkdown(ref.path);
  const cur = await readNoteRow(scope.vaultId, ref.id);
  if (cur.updatedAt.getTime() !== new Date(args.baseUpdatedAt).getTime()) conflict(cur.updatedAt);
  assertSize(args.content);
  return insert(scope, { tool: "update_note", noteId: cur.id, path: cur.path, before: cur.content, after: args.content, baseUpdatedAt: cur.updatedAt });
}

export async function proposeAppend(scope: ProposalScope, args: z.infer<typeof AppendToNoteInput>) {
  const ref = await findNote(scope.vaultId, { path: args.path, id: args.id });
  assertMarkdown(ref.path);
  const cur = await readNoteRow(scope.vaultId, ref.id);
  const sep = cur.content === "" || cur.content.endsWith("\n") ? "" : "\n";
  // A note that ended with a newline still does, so the change is a pure addition.
  const tail = cur.content.endsWith("\n") && !args.content.endsWith("\n") ? "\n" : "";
  const after = cur.content + sep + args.content + tail;
  assertSize(after);
  return insert(scope, { tool: "append_to_note", noteId: cur.id, path: cur.path, before: cur.content, after, baseUpdatedAt: cur.updatedAt });
}

export async function proposeMove(scope: ProposalScope, args: z.infer<typeof MoveNoteInput>) {
  const ref = await findNote(scope.vaultId, { path: args.path, id: args.id });
  assertMarkdown(ref.path);
  const target = normalizePath(args.newPath);
  if (!target) throw new HttpError(400, "Invalid path");
  assertMarkdown(target);
  const cur = await readNoteRow(scope.vaultId, ref.id);
  if (args.baseUpdatedAt && cur.updatedAt.getTime() !== new Date(args.baseUpdatedAt).getTime()) conflict(cur.updatedAt);
  if (target === cur.path) throw new HttpError(400, "The note is already at that path.");
  return insert(scope, { tool: "move_note", noteId: cur.id, path: cur.path, newPath: target, baseUpdatedAt: cur.updatedAt });
}

/** One line for the model and the panel: what the proposal would do. */
export function summary(p: ProposalView): string {
  switch (p.tool) {
    case "create_note":
      return `create the note "${p.path}"`;
    case "update_note":
      return `replace the content of "${p.path}"`;
    case "append_to_note":
      return `add text at the end of "${p.path}"`;
    case "move_note":
      return `move "${p.path}" to "${p.newPath}"`;
    default:
      return `change "${p.path}"`;
  }
}

async function owned(userId: string, vaultId: string, id: string): Promise<Row> {
  const [row] = await db
    .select()
    .from(aiProposal)
    .where(and(eq(aiProposal.id, id), eq(aiProposal.userId, userId), eq(aiProposal.vaultId, vaultId)));
  if (!row) throw new HttpError(404, "Proposal not found");
  return row;
}

async function setStatus(id: string, status: AiProposalStatus, noteId?: string) {
  await db
    .update(aiProposal)
    .set(noteId ? { status, noteId } : { status })
    .where(eq(aiProposal.id, id));
}

export type ApplyResult = { proposal: ProposalView; note: { id: string; path: string } | null };

/** Applies a pending proposal, exactly as reviewed. A changed or missing note marks it "conflict" (409). */
export async function applyProposal(userId: string, vaultId: string, id: string): Promise<ApplyResult> {
  const row = await owned(userId, vaultId, id);
  if (row.status !== "pending") throw new HttpError(409, row.status === "applied" ? "This change was already applied." : "This change can no longer be applied.");
  let note: { id: string; path: string } | null = null;
  try {
    if (row.tool === "create_note") {
      if (await pathTaken(vaultId, row.path)) throw new HttpError(409, "conflict");
      const n = await createNote(vaultId, row.path, row.after);
      note = { id: n.id, path: n.path };
    } else if (row.tool === "update_note" || row.tool === "append_to_note") {
      if (!row.noteId || !row.baseUpdatedAt) throw new HttpError(409, "conflict");
      const r = await updateContent(vaultId, row.noteId, row.after, "autosave", row.baseUpdatedAt);
      note = { id: r.id, path: row.path };
    } else if (row.tool === "move_note") {
      if (!row.noteId || !row.newPath) throw new HttpError(409, "conflict");
      const r = await renameNote(vaultId, row.noteId, row.newPath, row.baseUpdatedAt ?? undefined);
      note = { id: r.id, path: r.path };
    } else {
      throw new HttpError(400, "Unknown change");
    }
  } catch (err) {
    if (err instanceof HttpError && (err.status === 409 || err.status === 404)) {
      await setStatus(id, "conflict");
      const message = "The note changed since this was proposed, so nothing was written. Ask the assistant to try again.";
      throw new HttpError(409, message, {
        error: "conflict",
        message,
        proposal: viewOf({ ...row, status: "conflict" }),
      });
    }
    throw err;
  }
  await setStatus(id, "applied", note?.id);
  return { proposal: viewOf({ ...row, status: "applied", noteId: note?.id ?? row.noteId }), note };
}

export async function discardProposal(userId: string, vaultId: string, id: string): Promise<ProposalView> {
  const row = await owned(userId, vaultId, id);
  if (row.status !== "pending") return viewOf(row);
  await setStatus(id, "discarded");
  return viewOf({ ...row, status: "discarded" });
}
