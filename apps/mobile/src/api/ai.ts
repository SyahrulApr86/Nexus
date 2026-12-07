import { fetch as streamingFetch } from "expo/fetch";
import { ApiError, type Api } from "@/api/client";
import { VAULT_HEADER } from "@/api/types";
import { SseParser } from "@/live/sse";

/*
 * The assistant's API (/api/ai/*), as the web's src/components/ai/ai-api.ts uses it: the user's
 * own key (BYOK) lives on the server, encrypted, per account; the phone only chats.
 */

export type ProposalStatus = "pending" | "applied" | "discarded" | "conflict";
export type Proposal = {
  id: string;
  tool: string;
  noteId: string | null;
  path: string;
  newPath: string | null;
  before: string;
  after: string;
  status: ProposalStatus;
  createdAt: string;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  tools: { name: string; label: string }[];
  error: string | null;
  createdAt: string;
  proposals: Proposal[];
};

export type ConversationSummary = { id: string; title: string; updatedAt: string };
export type AiSettingsSummary = { hasKey: boolean; model: string; provider: string; dailyRequests: number; dailyTokens: number } | null;

/** Longest message the server takes (the web's textarea limit). */
export const MAX_MESSAGE = 8000;

const KNOWN = ["no_key", "no_model", "daily_cap", "conflict", "blocked", "auth", "credits", "rate_limited", "not_found", "refused", "timeout", "unreachable", "provider_error"];

/** A failed assistant call with the server's own wording and its code (no_key, daily_cap…). */
export class AiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
    this.name = "AiError";
  }
}

export function aiErrorOf(status: number, data: unknown): AiError {
  const d = (data ?? {}) as { error?: unknown; message?: unknown };
  if (status === 401) return new AiError("Your session ended. Sign in again.", 401);
  if (status >= 500 && status !== 502 && status !== 504) return new AiError("Nexus couldn’t finish that. Try again in a moment.", status);
  const code = typeof d.error === "string" && KNOWN.includes(d.error) ? d.error : undefined;
  const message = typeof d.message === "string" ? d.message : typeof d.error === "string" && !code ? d.error : undefined;
  return new AiError(message ?? (status === 429 ? "Too many requests. Wait a moment." : "That didn’t work. Try again."), status, code);
}

/** JSON calls through the app's client, with errors in the assistant's terms. */
async function call<T>(api: Api, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  try {
    return await api.request<T>(path, init);
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 0) throw new AiError(e.message, 0);
      throw aiErrorOf(e.status, e.data);
    }
    throw e;
  }
}

export const aiApi = {
  settings: (api: Api) => call<{ settings: AiSettingsSummary; usage: { requests: number; tokens: number } }>(api, "/api/ai/settings"),
  conversations: (api: Api) => call<ConversationSummary[]>(api, "/api/ai/conversations"),
  conversation: (api: Api, id: string) => call<{ id: string; title: string; messages: ChatMessage[] }>(api, `/api/ai/conversations/${encodeURIComponent(id)}`),
  deleteConversation: (api: Api, id: string) => call<{ ok: true }>(api, `/api/ai/conversations/${encodeURIComponent(id)}`, { method: "DELETE" }),
  proposal: (api: Api, id: string, action: "apply" | "discard") =>
    call<{ proposal: Proposal; note: { id: string; path: string } | null }>(api, `/api/ai/proposals/${encodeURIComponent(id)}`, { method: "POST", body: { action } }),
};

export type StreamHandlers = {
  meta: (d: { conversationId: string; userMessageId: string; title: string }) => void;
  text: (delta: string) => void;
  tool: (d: { name: string; label: string }) => void;
  proposal: (p: Proposal) => void;
  notice: (message: string) => void;
  error: (message: string, code?: string) => void;
  done: (messageId: string) => void;
};

/** Route one parsed event to its handler; malformed events are skipped. Exported for tests. */
export function dispatchChatEvent(event: string, data: string, on: StreamHandlers) {
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(data);
  } catch {
    return;
  }
  if (event === "meta") on.meta(d as never);
  else if (event === "text" && typeof d.delta === "string") on.text(d.delta);
  else if (event === "tool") on.tool(d as never);
  else if (event === "proposal") on.proposal(d.proposal as Proposal);
  else if (event === "notice" && typeof d.message === "string") on.notice(d.message);
  else if (event === "error") on.error(String(d.message ?? "Something went wrong."), typeof d.code === "string" ? d.code : undefined);
  else if (event === "done" && typeof d.messageId === "string") on.done(d.messageId);
}

/**
 * POST /api/ai/chat and read its event stream with expo/fetch (React Native's fetch does not
 * stream). Errors before the reply starts throw AiError; a stop (abort) returns quietly.
 */
export async function streamChat(
  conn: { serverUrl: string; cookie: string; vault: string | null; fetch?: typeof streamingFetch },
  body: { conversationId?: string; message: string; contextNoteId?: string },
  on: StreamHandlers,
  signal: AbortSignal,
): Promise<void> {
  const doFetch = conn.fetch ?? streamingFetch;
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "text/event-stream" };
  if (conn.cookie) headers.Cookie = conn.cookie;
  if (conn.vault) headers[VAULT_HEADER] = conn.vault;
  let res: Awaited<ReturnType<typeof streamingFetch>>;
  try {
    res = await doFetch(`${conn.serverUrl}/api/ai/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      credentials: conn.cookie ? "omit" : "same-origin",
      signal,
    });
  } catch {
    if (signal.aborted) return;
    throw new AiError("You appear to be offline. Check your connection and try again.", 0);
  }
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw aiErrorOf(res.status, data);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser((e) => dispatchChatEvent(e.event, e.data, on));
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
  } catch {
    if (signal.aborted) return;
    throw new AiError("The connection dropped before the reply finished.", 0);
  }
}
