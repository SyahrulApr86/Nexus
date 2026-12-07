import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { RemoteError } from "@/lib/attachments/remote";
import { AI_LIMITS, providerAddressBlocked } from "./policy";
import { guardedFetch, GuardError } from "./safe-fetch";
import type { ProviderConfig } from "./settings";

/*
 * The two wire formats the assistant speaks, through the official SDKs: Anthropic Messages
 * (Anthropic, Command Code's Anthropic endpoint, any Anthropic-compatible API) and OpenAI Chat
 * Completions (OpenAI, Command Code's OpenAI endpoint, any compatible API). Both run the same
 * loop: stream a reply, run the tools it asks for, send the results back, until it stops asking
 * or AI_LIMITS.toolIterations is reached. Every request goes through guardedFetch (SSRF guard), and
 * the clients are given the key explicitly: no environment variable or credential file is read.
 */

export type ChatTurn = { role: "user" | "assistant"; text: string };
export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };
export type ToolCall = { id: string; name: string; input: unknown };
export type ToolOutcome = { text: string; isError: boolean };

export type TurnEvents = {
  text: (delta: string) => void;
  notice: (message: string) => void;
};

export type TurnInput = {
  system: string;
  history: ChatTurn[];
  tools: ToolSpec[];
  exec: (call: ToolCall) => Promise<ToolOutcome>;
  on: TurnEvents;
  signal: AbortSignal;
};

export type TurnResult = { text: string; tokens: number; stoppedEarly: boolean };

const ZDR_HEADER = { "x-cmd-zdr": "1" };

function fetchFor() {
  return guardedFetch({ isBlocked: providerAddressBlocked });
}

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

function causeChain(err: unknown): unknown[] {
  const out: unknown[] = [];
  let e: unknown = err;
  for (let i = 0; e && i < 6; i++) {
    out.push(e);
    e = (e as { cause?: unknown }).cause;
  }
  return out;
}

const CREDITS = /credit|insufficient|balance|quota|billing|payment/i;

/** A message safe to show: fixed text per status; a provider's own detail only for 400/404/422, without the key. */
export function describeProviderError(err: unknown, apiKey?: string): ProviderError {
  if (err instanceof ProviderError) return err;
  const chain = causeChain(err);
  if (chain.some((e) => (e instanceof RemoteError && e.status === 403) || e instanceof GuardError))
    return new ProviderError("Nexus doesn’t connect to that address (a private or local network). Check the base URL in Settings → AI.", 400, "blocked");
  const named = (e: unknown, n: string) => e instanceof Error && e.name === n;
  if (chain.some((e) => named(e, "AbortError") || e instanceof Anthropic.APIUserAbortError || e instanceof OpenAI.APIUserAbortError))
    return new ProviderError("Stopped.", 499, "aborted");
  if (chain.some((e) => e instanceof Anthropic.APIConnectionTimeoutError || e instanceof OpenAI.APIConnectionTimeoutError))
    return new ProviderError("The provider took too long to answer. Try again.", 504, "timeout");
  const api = chain.find((e) => e instanceof Anthropic.APIError || e instanceof OpenAI.APIError) as
    | (Error & { status?: number; error?: unknown })
    | undefined;
  const status = api?.status;
  if (!api || status === undefined)
    return new ProviderError("Nexus couldn’t reach the provider. Check the base URL and your connection.", 502, "unreachable");
  const raw = JSON.stringify(api.error ?? "") + " " + (api.message ?? "");
  const detail = () => {
    const body = api.error as { error?: { message?: unknown }; message?: unknown } | undefined;
    const m = body?.error?.message ?? body?.message;
    if (typeof m !== "string" || !m) return "";
    let s = m.slice(0, 200);
    if (apiKey) s = s.split(apiKey).join("[key]");
    return ` (${s})`;
  };
  if (status === 401 || status === 403)
    return new ProviderError("The provider rejected your API key. Check it in Settings → AI.", 401, "auth");
  if (status === 402 || (status === 429 && CREDITS.test(raw)))
    return new ProviderError("Your provider account is out of credits or over its plan limit.", 402, "credits");
  if (status === 429) return new ProviderError("The provider is limiting requests right now. Wait a moment and try again.", 429, "rate_limited");
  if (status === 404)
    return new ProviderError(`The provider doesn’t know that model or address. Check the model and base URL in Settings → AI.${detail()}`, 404, "not_found");
  if (status === 400 || status === 422) return new ProviderError(`The provider refused the request.${detail()}`, 400, "refused");
  if (status >= 500) return new ProviderError(`The provider had a problem (${status}). Try again in a moment.`, 502, "provider_error");
  return new ProviderError(`The provider answered ${status}.`, 502, "provider_error");
}

/* ------------------------------------------------------------------ */
/* Models                                                              */
/* ------------------------------------------------------------------ */

export type ModelInfo = { id: string; name: string };

/** GET {base}/v1/models (Anthropic) or {base}/models (OpenAI), filtered to models the format can call. */
export async function listModels(cfg: Pick<ProviderConfig, "provider" | "baseUrl" | "apiKey" | "zdr">, signal?: AbortSignal): Promise<ModelInfo[]> {
  const url = cfg.provider === "anthropic" ? `${cfg.baseUrl}/v1/models?limit=1000` : `${cfg.baseUrl}/models`;
  const headers: Record<string, string> =
    cfg.provider === "anthropic"
      ? { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01", accept: "application/json" }
      : { authorization: `Bearer ${cfg.apiKey}`, accept: "application/json" };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  signal?.addEventListener("abort", () => ctl.abort(), { once: true });
  let res: Response;
  try {
    res = await fetchFor()(url, { headers, signal: ctl.signal });
  } catch (err) {
    clearTimeout(timer);
    const e = describeProviderError(err, cfg.apiKey);
    throw e.code === "aborted" ? new ProviderError("The provider took too long to answer. Try again.", 504, "timeout") : e;
  }
  try {
    if (!res.ok) {
      const body = await readCapped(res, 64_000).catch(() => "");
      const fake = new Anthropic.APIError(res.status, safeJson(body.slice(0, 4000)) as object | undefined, undefined, res.headers);
      throw describeProviderError(fake, cfg.apiKey);
    }
    const text = await readCapped(res, 4_000_000);
    const data = safeJson(text) as { data?: unknown } | undefined;
    const list = Array.isArray(data?.data) ? (data.data as Record<string, unknown>[]) : [];
    const want = cfg.provider === "anthropic" ? "/messages" : "/chat/completions";
    return list
      .filter((m) => typeof m.id === "string" && m.id.length <= 200)
      .filter((m) => !Array.isArray(m.supported_endpoints) || (m.supported_endpoints as unknown[]).some((e) => String(e).endsWith(want)))
      .slice(0, 500)
      .map((m) => {
        const label = typeof m.display_name === "string" ? m.display_name : typeof m.name === "string" ? m.name : (m.id as string);
        return { id: m.id as string, name: label.slice(0, 200) };
      });
  } finally {
    clearTimeout(timer);
  }
}

/** The body as text, refusing past `max` bytes without reading the rest. */
async function readCapped(res: Response, max: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new ProviderError("The provider’s answer is too large.", 502, "provider_error");
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* Turns                                                               */
/* ------------------------------------------------------------------ */

export function runTurn(cfg: ProviderConfig, input: TurnInput): Promise<TurnResult> {
  return cfg.provider === "anthropic" ? anthropicTurn(cfg, input) : openaiTurn(cfg, input);
}

const LIMIT_NOTE = "I stopped after using many tools in one reply. Ask me to continue if you need more.";

async function anthropicTurn(cfg: ProviderConfig, { system, history, tools, exec, on, signal }: TurnInput): Promise<TurnResult> {
  const client = new Anthropic({
    apiKey: cfg.apiKey,
    authToken: null,
    baseURL: cfg.baseUrl,
    fetch: fetchFor(),
    maxRetries: 1,
    timeout: AI_LIMITS.requestTimeoutMs,
    defaultHeaders: cfg.zdr ? ZDR_HEADER : undefined,
  });
  const messages: Anthropic.MessageParam[] = history.map((m) => ({ role: m.role, content: m.text }));
  const toolDefs: Anthropic.Tool[] = tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters as Anthropic.Tool.InputSchema,
  }));
  let text = "";
  let tokens = 0;
  for (let i = 0; ; i++) {
    const stream = client.messages.stream(
      { model: cfg.model, max_tokens: AI_LIMITS.maxOutputTokens, system, messages, tools: toolDefs },
      { signal },
    );
    stream.on("text", (delta) => {
      text += delta;
      on.text(delta);
    });
    const final = await stream.finalMessage();
    tokens += (final.usage?.input_tokens ?? 0) + (final.usage?.output_tokens ?? 0);
    if (final.stop_reason === "refusal") {
      on.notice("The model declined to answer this.");
      return { text, tokens, stoppedEarly: true };
    }
    if (final.stop_reason === "max_tokens") on.notice("The reply was cut off at the length limit.");
    const calls = final.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (final.stop_reason !== "tool_use" || !calls.length) return { text, tokens, stoppedEarly: false };
    if (i + 1 >= AI_LIMITS.toolIterations) {
      on.notice(LIMIT_NOTE);
      return { text, tokens, stoppedEarly: true };
    }
    messages.push({ role: "assistant", content: final.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const c of calls) {
      const r = await exec({ id: c.id, name: c.name, input: c.input });
      results.push({ type: "tool_result", tool_use_id: c.id, content: r.text, ...(r.isError ? { is_error: true } : {}) });
    }
    messages.push({ role: "user", content: results });
    if (text && !text.endsWith("\n")) {
      text += "\n\n";
      on.text("\n\n");
    }
  }
}

async function openaiTurn(cfg: ProviderConfig, { system, history, tools, exec, on, signal }: TurnInput): Promise<TurnResult> {
  const client = new OpenAI({
    apiKey: cfg.apiKey,
    baseURL: cfg.baseUrl,
    organization: null,
    project: null,
    fetch: fetchFor(),
    maxRetries: 1,
    timeout: AI_LIMITS.requestTimeoutMs,
    defaultHeaders: cfg.zdr ? ZDR_HEADER : undefined,
  });
  const messages: OpenAI.ChatCompletionMessageParam[] = [
    { role: "system", content: system },
    ...history.map((m) => ({ role: m.role, content: m.text }) as OpenAI.ChatCompletionMessageParam),
  ];
  const toolDefs: OpenAI.ChatCompletionTool[] = tools.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
  let text = "";
  let tokens = 0;
  for (let i = 0; ; i++) {
    const stream = await client.chat.completions.create(
      {
        model: cfg.model,
        messages,
        tools: toolDefs,
        max_completion_tokens: AI_LIMITS.maxOutputTokens,
        stream: true,
        stream_options: { include_usage: true },
      },
      { signal },
    );
    let content = "";
    let finish: string | null = null;
    const calls: { id: string; name: string; args: string }[] = [];
    for await (const chunk of stream) {
      if (chunk.usage) tokens += (chunk.usage.prompt_tokens ?? 0) + (chunk.usage.completion_tokens ?? 0);
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      const d = choice.delta;
      if (d?.content) {
        content += d.content;
        text += d.content;
        on.text(d.content);
      }
      for (const tc of d?.tool_calls ?? []) {
        const slot = (calls[tc.index] ??= { id: "", name: "", args: "" });
        if (tc.id) slot.id = tc.id;
        if (tc.function?.name) slot.name += tc.function.name;
        if (tc.function?.arguments) slot.args += tc.function.arguments;
        if (slot.args.length > 1_000_000) throw new ProviderError("The model sent a tool call that is too large.", 502, "provider_error");
      }
      if (choice.finish_reason) finish = choice.finish_reason;
    }
    if (finish === "length") on.notice("The reply was cut off at the length limit.");
    if (finish === "content_filter") {
      on.notice("The model declined to answer this.");
      return { text, tokens, stoppedEarly: true };
    }
    const real = calls.filter((c) => c && c.name);
    if (!real.length) return { text, tokens, stoppedEarly: false };
    if (i + 1 >= AI_LIMITS.toolIterations) {
      on.notice(LIMIT_NOTE);
      return { text, tokens, stoppedEarly: true };
    }
    real.forEach((c, k) => (c.id ||= `call_${i}_${k}`));
    messages.push({
      role: "assistant",
      content: content || null,
      tool_calls: real.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args || "{}" } })),
    });
    for (const c of real) {
      let input: unknown;
      try {
        input = c.args ? JSON.parse(c.args) : {};
      } catch {
        messages.push({ role: "tool", tool_call_id: c.id, content: "Error: the arguments were not valid JSON. Send them again as a JSON object." });
        continue;
      }
      const r = await exec({ id: c.id, name: c.name, input });
      messages.push({ role: "tool", tool_call_id: c.id, content: r.isError ? `Error: ${r.text}` : r.text });
    }
    if (text && !text.endsWith("\n")) {
      text += "\n\n";
      on.text("\n\n");
    }
  }
}
