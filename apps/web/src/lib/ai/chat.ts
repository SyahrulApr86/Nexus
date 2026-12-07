import "server-only";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { aiConversation, aiMessage, aiProposal, vault } from "@/db/schema";
import { readNoteRow } from "@/lib/mcp/vault-ops";
import { HttpError, logError, rateLimit } from "@/lib/session";
import { assistantToolbox } from "./assistant-tools";
import { conversationMessages, createConversation, ownedConversation, titleFrom } from "./conversations";
import { AI_LIMITS } from "./policy";
import { summary, type ProposalView } from "./proposals";
import { contextBlock, systemPrompt } from "./prompt";
import { describeProviderError, runTurn, type ChatTurn } from "./providers";
import { providerConfig, type ProviderConfig } from "./settings";
import { addTokens, reserveRequest } from "./usage";

/*
 * One chat turn, streamed to the panel as server-sent events:
 *   meta      { conversationId, userMessageId, title }
 *   text      { delta }                streamed reply text
 *   tool      { name, label }          a tool the model used
 *   proposal  { proposal }             a change waiting for the user's approval
 *   notice    { message }              e.g. the reply was cut off
 *   done      { messageId }
 *   error     { message, code }
 * Everything that can fail before the provider is called (no key, daily cap, rate limit, unknown
 * conversation) is a plain JSON error instead, so the panel can show it without a stream.
 */

export const ChatInput = z
  .object({
    conversationId: z.uuid().optional(),
    message: z.string().trim().min(1).max(AI_LIMITS.messageChars),
    contextNoteId: z.uuid().optional(),
  })
  .strict();

type Scope = { userId: string; vaultId: string };

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** Earlier messages as model turns, newest last, within the history budget. Proposal outcomes are noted. */
async function historyOf(conversationId: string): Promise<ChatTurn[]> {
  const msgs = await conversationMessages(conversationId);
  const turns: ChatTurn[] = [];
  let chars = 0;
  for (const m of msgs.slice(-AI_LIMITS.historyMessages).reverse()) {
    let text = m.content;
    if (m.role === "assistant" && m.proposals.length)
      text += `\n\n[Proposals in this reply: ${m.proposals.map((p) => `${summary(p)} — ${p.status}`).join("; ")}]`;
    if (!text.trim()) continue;
    if (chars + text.length > AI_LIMITS.historyChars) break;
    chars += text.length;
    turns.unshift({ role: m.role, text });
  }
  // Providers want the first turn to be the user's.
  while (turns.length && turns[0].role !== "user") turns.shift();
  return turns;
}

export async function chatTurn(scope: Scope, input: z.infer<typeof ChatInput>, requestSignal: AbortSignal): Promise<Response> {
  rateLimit(`ai-chat:${scope.userId}`, AI_LIMITS.chatsPerMinute, 60_000);
  const cfg = await providerConfig(scope.userId);
  const convo = input.conversationId
    ? await ownedConversation(scope.userId, scope.vaultId, input.conversationId)
    : await createConversation(scope.userId, scope.vaultId, titleFrom(input.message));
  let context = "";
  if (input.contextNoteId) {
    try {
      const n = await readNoteRow(scope.vaultId, input.contextNoteId);
      context = contextBlock(n.path, n.content, AI_LIMITS.contextChars);
    } catch (err) {
      if (!(err instanceof HttpError)) throw err; // a note of another vault, or deleted: no context
    }
  }
  await reserveRequest(scope.userId, cfg);

  const history = await historyOf(convo.id);
  const [userMsg] = await db
    .insert(aiMessage)
    .values({ conversationId: convo.id, role: "user", content: input.message })
    .returning({ id: aiMessage.id });
  await db.update(aiConversation).set({ updatedAt: new Date() }).where(eq(aiConversation.id, convo.id));
  const [v] = await db.select({ name: vault.name }).from(vault).where(eq(vault.id, scope.vaultId));

  const ctl = new AbortController();
  const onClientGone = () => ctl.abort(new DOMException("Aborted", "AbortError"));
  requestSignal.addEventListener("abort", onClientGone, { once: true });
  const timer = setTimeout(() => ctl.abort(new DOMException("Timed out", "TimeoutError")), AI_LIMITS.turnTimeoutMs);

  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (event: string, data: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(enc.encode(sse(event, data)));
        } catch {
          open = false;
        }
      };
      send("meta", { conversationId: convo.id, userMessageId: userMsg.id, title: convo.title });

      const used: { name: string; label: string }[] = [];
      const proposals: ProposalView[] = [];
      const box = assistantToolbox({ userId: scope.userId, vaultId: scope.vaultId, conversationId: convo.id }, (p) => {
        proposals.push(p);
        send("proposal", { proposal: p });
      });
      let text = "";
      let tokens = 0;
      let error: string | null = null;
      let code: string | null = null;
      try {
        const r = await runTurn(cfg as ProviderConfig, {
          system: systemPrompt({ now: new Date(), vaultName: v?.name ?? "My Vault" }),
          history: [...history, { role: "user", text: context ? `${context}\n\n${input.message}` : input.message }],
          tools: box.specs,
          exec: async (call) => {
            const label = box.label(call);
            used.push({ name: call.name, label });
            send("tool", { name: call.name, label });
            return box.exec(call);
          },
          on: {
            text: (delta) => {
              if (text.length + delta.length > AI_LIMITS.replyChars) {
                if (!ctl.signal.aborted) ctl.abort(new DOMException("Too long", "LengthError"));
                return;
              }
              text += delta;
              send("text", { delta });
            },
            notice: (message) => send("notice", { message }),
          },
          signal: ctl.signal,
        });
        tokens = r.tokens;
        // Some SDK streams end quietly on abort instead of throwing: report the reason all the same.
        if (ctl.signal.aborted) throw ctl.signal.reason;
      } catch (err) {
        const reason = ctl.signal.aborted && ctl.signal.reason instanceof DOMException ? ctl.signal.reason.name : "";
        if (reason === "TimeoutError") {
          error = "The reply took too long and was stopped.";
          code = "timeout";
        } else if (reason === "LengthError") {
          error = "The reply was too long and was cut off.";
          code = "too_long";
        } else if (ctl.signal.aborted) {
          error = "Stopped.";
          code = "aborted";
        } else {
          const e = describeProviderError(err, cfg.apiKey);
          error = e.message;
          code = e.code;
          if (e.code === "provider_error" || e.code === "unreachable") logError("ai-chat", err);
        }
      } finally {
        clearTimeout(timer);
        requestSignal.removeEventListener("abort", onClientGone);
      }

      try {
        const [msg] = await db
          .insert(aiMessage)
          .values({ conversationId: convo.id, role: "assistant", content: text, tools: used, error })
          .returning({ id: aiMessage.id });
        if (proposals.length)
          await db
            .update(aiProposal)
            .set({ messageId: msg.id })
            .where(and(inArray(aiProposal.id, proposals.map((p) => p.id)), isNull(aiProposal.messageId)));
        await db.update(aiConversation).set({ updatedAt: new Date() }).where(eq(aiConversation.id, convo.id));
        await addTokens(scope.userId, tokens);
        if (error) send("error", { message: error, code });
        send("done", { messageId: msg.id });
      } catch (err) {
        logError("ai-chat", err);
        send("error", { message: "Nexus couldn’t save this reply.", code: "internal" });
      }
      open = false;
      try {
        controller.close();
      } catch {
        // the client went away
      }
    },
    cancel() {
      ctl.abort(new DOMException("Aborted", "AbortError"));
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
      connection: "keep-alive",
    },
  });
}

/** The newest conversation id of the vault, for reopening the panel where the user left it. */
export async function latestConversation(scope: Scope): Promise<string | null> {
  const [row] = await db
    .select({ id: aiConversation.id })
    .from(aiConversation)
    .where(and(eq(aiConversation.userId, scope.userId), eq(aiConversation.vaultId, scope.vaultId)))
    .orderBy(desc(aiConversation.updatedAt))
    .limit(1);
  return row?.id ?? null;
}
