import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { aiConversation, aiMessage, aiProposal } from "@/db/schema";
import { HttpError } from "@/lib/session";
import { AI_LIMITS } from "./policy";
import { viewOf, type ProposalView } from "./proposals";

/* Conversations: owned by one user, about one vault. Every query checks both. */

export type ConversationSummary = { id: string; title: string; updatedAt: string };
export type MessageView = {
  id: string;
  role: "user" | "assistant";
  content: string;
  tools: { name: string; label: string }[];
  error: string | null;
  createdAt: string;
  proposals: ProposalView[];
};

export async function listConversations(userId: string, vaultId: string): Promise<ConversationSummary[]> {
  const rows = await db
    .select({ id: aiConversation.id, title: aiConversation.title, updatedAt: aiConversation.updatedAt })
    .from(aiConversation)
    .where(and(eq(aiConversation.userId, userId), eq(aiConversation.vaultId, vaultId)))
    .orderBy(desc(aiConversation.updatedAt))
    .limit(AI_LIMITS.conversationsListed);
  return rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() }));
}

export async function ownedConversation(userId: string, vaultId: string, id: string) {
  const [row] = await db
    .select()
    .from(aiConversation)
    .where(and(eq(aiConversation.id, id), eq(aiConversation.userId, userId), eq(aiConversation.vaultId, vaultId)));
  if (!row) throw new HttpError(404, "Conversation not found");
  return row;
}

export async function createConversation(userId: string, vaultId: string, title = "New chat") {
  const [row] = await db.insert(aiConversation).values({ userId, vaultId, title: title.slice(0, 80) || "New chat" }).returning();
  return row;
}

export async function deleteConversation(userId: string, vaultId: string, id: string) {
  const res = await db
    .delete(aiConversation)
    .where(and(eq(aiConversation.id, id), eq(aiConversation.userId, userId), eq(aiConversation.vaultId, vaultId)))
    .returning({ id: aiConversation.id });
  if (!res.length) throw new HttpError(404, "Conversation not found");
}

export async function conversationMessages(conversationId: string): Promise<MessageView[]> {
  const rows = await db
    .select()
    .from(aiMessage)
    .where(eq(aiMessage.conversationId, conversationId))
    .orderBy(asc(aiMessage.createdAt))
    .limit(AI_LIMITS.messagesPerConversation);
  const ids = rows.map((r) => r.id);
  const proposals = ids.length
    ? await db.select().from(aiProposal).where(inArray(aiProposal.messageId, ids)).orderBy(asc(aiProposal.createdAt))
    : [];
  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    content: r.content,
    tools: r.tools ?? [],
    error: r.error,
    createdAt: r.createdAt.toISOString(),
    proposals: proposals.filter((p) => p.messageId === r.id).map(viewOf),
  }));
}

export const titleFrom = (text: string) => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > 60 ? `${one.slice(0, 59)}…` : one || "New chat";
};
