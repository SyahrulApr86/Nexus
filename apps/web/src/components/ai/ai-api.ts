import { vaultHeaders } from "@/components/workspace/api";
import { SseReader } from "./sse";

/* Client calls for the in-app assistant (/api/ai/*). Same-origin, session cookie, JSON bodies. */

export type AiProvider = "anthropic" | "openai";

export type AiSettings = {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  keyLast4: string | null;
  keyUnreadable: boolean;
  zdr: boolean;
  dailyRequests: number;
  dailyTokens: number;
};

export type AiSettingsInput = Omit<AiSettings, "hasKey" | "keyLast4" | "keyUnreadable"> & { apiKey?: string };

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

export class AiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      credentials: "same-origin",
      headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...vaultHeaders() },
    });
  } catch {
    throw new AiError("You appear to be offline. Check your connection and try again.", 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) throw errorOf(res.status, data);
  return data as T;
}

function errorOf(status: number, data: { error?: string; message?: string; issues?: unknown }) {
  if (status === 401) return new AiError("Your session ended. Sign in again.", 401);
  if (status >= 500 && status !== 502 && status !== 504) return new AiError("Nexus couldn’t finish that. Try again in a moment.", status);
  // The server's own messages are written for people; codes (no_key, daily_cap…) ride along.
  const known = ["no_key", "no_model", "daily_cap", "conflict", "blocked", "auth", "credits", "rate_limited", "not_found", "refused", "timeout", "unreachable", "provider_error"];
  const code = typeof data.error === "string" && known.includes(data.error) ? data.error : undefined;
  const message = typeof data.message === "string" ? data.message : typeof data.error === "string" && !code ? data.error : undefined;
  return new AiError(message ?? (status === 429 ? "Too many requests. Wait a moment." : "That didn’t work. Try again."), status, code);
}

/** Fired after the AI settings change, so an open assistant panel rechecks whether it can chat. */
export const AI_SETTINGS_EVENT = "nexus:ai-settings";
export const announceSettings = () => window.dispatchEvent(new Event(AI_SETTINGS_EVENT));

export const aiApi = {
  settings: () => call<{ settings: AiSettings | null; usage: { requests: number; tokens: number } }>("/api/ai/settings"),
  save: (body: AiSettingsInput) => call<{ settings: AiSettings }>("/api/ai/settings", { method: "PUT", body: JSON.stringify(body) }),
  forgetKey: () => call<{ ok: true }>("/api/ai/settings/key", { method: "DELETE" }),
  forgetAll: () => call<{ ok: true }>("/api/ai/settings", { method: "DELETE" }),
  models: (body: { provider: AiProvider; baseUrl: string; apiKey?: string; zdr?: boolean }) =>
    call<{ models: { id: string; name: string }[] }>("/api/ai/models", { method: "POST", body: JSON.stringify(body) }),
  conversations: () => call<ConversationSummary[]>("/api/ai/conversations"),
  conversation: (id: string) =>
    call<{ id: string; title: string; messages: ChatMessage[] }>(`/api/ai/conversations/${encodeURIComponent(id)}`),
  deleteConversation: (id: string) => call<{ ok: true }>(`/api/ai/conversations/${encodeURIComponent(id)}`, { method: "DELETE" }),
  proposal: (id: string, action: "apply" | "discard") =>
    call<{ proposal: Proposal; note: { id: string; path: string } | null }>(`/api/ai/proposals/${encodeURIComponent(id)}`, {
      method: "POST",
      body: JSON.stringify({ action }),
    }),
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

/** POST /api/ai/chat and read the event stream. Errors before the stream starts throw AiError. */
export async function streamChat(
  body: { conversationId?: string; message: string; contextNoteId?: string },
  on: StreamHandlers,
  signal: AbortSignal,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch("/api/ai/chat", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...vaultHeaders() },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal.aborted) return;
    void err;
    throw new AiError("You appear to be offline. Check your connection and try again.", 0);
  }
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw errorOf(res.status, data);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const sse = new SseReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const ev of sse.push(dec.decode(value, { stream: true }))) {
        let d: Record<string, unknown>;
        try {
          d = JSON.parse(ev.data);
        } catch {
          continue;
        }
        if (ev.event === "meta") on.meta(d as never);
        else if (ev.event === "text" && typeof d.delta === "string") on.text(d.delta);
        else if (ev.event === "tool") on.tool(d as never);
        else if (ev.event === "proposal") on.proposal(d.proposal as Proposal);
        else if (ev.event === "notice" && typeof d.message === "string") on.notice(d.message);
        else if (ev.event === "error") on.error(String(d.message ?? "Something went wrong."), typeof d.code === "string" ? d.code : undefined);
        else if (ev.event === "done" && typeof d.messageId === "string") on.done(d.messageId);
      }
    }
  } catch (err) {
    if (signal.aborted) return;
    void err;
    throw new AiError("The connection dropped before the reply finished.", 0);
  }
}
