// A scripted stand-in for an AI provider, for the assistant's tests (integration and end-to-end).
// It speaks just enough of Anthropic Messages (POST /v1/messages, streaming) and OpenAI Chat
// Completions (POST /v1/chat/completions, streaming) plus GET /v1/models. What it answers is
// decided by words in the user's latest message:
//   PROPOSE        asks for create_note "AI/Drafted"
//   APPEND <path>  asks for append_to_note on <path>
//   SEARCH <q>     asks for search_notes, then quotes the tool result
//   LOOP           asks for a tool on every turn (the tool-call limit)
//   SLOW           streams slowly (the Stop button)
//   HUGE           streams 250,000 characters (the reply length cap)
//   anything else  a plain streamed answer
// After a tool result it answers with "Tool said: <first line of the result>".
// Only the key "test-key-12345678" is accepted. GET /__requests returns what it received.
import http from "node:http";

export const FAKE_KEY = "test-key-12345678";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function lastUserText(body) {
  const msgs = body.messages ?? [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.role !== "user") continue;
    if (typeof m.content === "string") return m.content;
    if (Array.isArray(m.content)) {
      const t = m.content.find((c) => c.type === "text");
      if (t) return t.text;
    }
  }
  return "";
}

/** The tool result the request ends with, if any. */
function trailingToolResult(body, format) {
  const msgs = body.messages ?? [];
  const last = msgs[msgs.length - 1];
  if (!last) return null;
  if (format === "openai") return last.role === "tool" ? String(last.content) : null;
  if (last.role === "user" && Array.isArray(last.content)) {
    const r = last.content.find((c) => c.type === "tool_result");
    if (r) return typeof r.content === "string" ? r.content : JSON.stringify(r.content);
  }
  return null;
}

function plan(body, format) {
  const result = trailingToolResult(body, format);
  const text = lastUserText(body);
  // The user's own words: after a context block, if there is one.
  const said = text.includes("</context_note>") ? text.split("</context_note>").pop().trim() : text.trim();
  if (said.includes("LOOP")) return { tool: { name: "get_recent_notes", input: {} } };
  if (result !== null) return { text: `Tool said: ${result.split("\n")[0].slice(0, 120)}` };
  if (said.includes("PROPOSE")) return { text: "Drafting it now.", tool: { name: "create_note", input: { path: "AI/Drafted", content: "# Drafted\n\nHello from the assistant.\n" } } };
  const append = said.match(/APPEND (\S+)/);
  if (append) return { tool: { name: "append_to_note", input: { path: append[1], content: "Added by the assistant." } } };
  const search = said.match(/SEARCH (\S+)/);
  if (search) return { tool: { name: "search_notes", input: { query: search[1] } } };
  if (said.includes("HUGE")) return { text: "x".repeat(250_000), big: true };
  if (said.includes("SLOW")) return { text: "This is a slow answer that streams one word at a time so it can be stopped midway.", slow: true };
  const ctx = text.includes("<context_note") ? " I can see your open note." : "";
  return { text: `Hello! You said: ${said.slice(0, 80)}.${ctx}` };
}

function chunks(s, n = 8) {
  if (s.length > 10_000) n = 10_000;
  const out = [];
  for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n));
  return out;
}

async function anthropicStream(res, p) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev("message_start", {
    message: { id: "msg_fake", type: "message", role: "assistant", model: "fake-model", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 12, output_tokens: 1 } },
  });
  let index = 0;
  if (p.text) {
    ev("content_block_start", { index, content_block: { type: "text", text: "" } });
    for (const c of chunks(p.text)) {
      if (res.destroyed) return;
      ev("content_block_delta", { index, delta: { type: "text_delta", text: c } });
      await sleep(p.slow ? 150 : 5);
    }
    ev("content_block_stop", { index });
    index++;
  }
  if (p.tool) {
    ev("content_block_start", { index, content_block: { type: "tool_use", id: `toolu_${Date.now()}`, name: p.tool.name, input: {} } });
    ev("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(p.tool.input) } });
    ev("content_block_stop", { index });
  }
  ev("message_delta", { delta: { stop_reason: p.tool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
  ev("message_stop", {});
  res.end();
}

async function openaiStream(res, p) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const base = { id: "chatcmpl-fake", object: "chat.completion.chunk", created: 1, model: "fake-model" };
  const send = (obj) => res.write(`data: ${JSON.stringify({ ...base, ...obj })}\n\n`);
  send({ choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] });
  if (p.text)
    for (const c of chunks(p.text)) {
      if (res.destroyed) return;
      send({ choices: [{ index: 0, delta: { content: c }, finish_reason: null }] });
      await sleep(p.slow ? 150 : 5);
    }
  if (p.tool)
    send({
      choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${Date.now()}`, type: "function", function: { name: p.tool.name, arguments: JSON.stringify(p.tool.input) } }] }, finish_reason: null }],
    });
  send({ choices: [{ index: 0, delta: {}, finish_reason: p.tool ? "tool_calls" : "stop" }] });
  send({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 20, total_tokens: 32 } });
  res.write("data: [DONE]\n\n");
  res.end();
}

export function startFakeProvider(port = 0) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://fake");
    if (url.pathname === "/__requests") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(requests.slice(-50)));
    }
    let raw = "";
    for await (const c of req) raw += c;
    const auth = req.headers["x-api-key"] ?? String(req.headers.authorization ?? "").replace(/^Bearer /, "");
    requests.push({ method: req.method, path: url.pathname, headers: req.headers, body: raw ? JSON.parse(raw) : null });
    if (auth !== FAKE_KEY) {
      res.writeHead(401, { "content-type": "application/json" });
      return res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }));
    }
    if (req.method === "GET" && url.pathname === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ object: "list", data: [{ id: "fake-model", display_name: "Fake model", name: "Fake model" }], has_more: false }));
    }
    const body = raw ? JSON.parse(raw) : {};
    if (req.method === "POST" && url.pathname === "/v1/messages") return anthropicStream(res, plan(body, "anthropic"));
    if (req.method === "POST" && url.pathname === "/v1/chat/completions") return openaiStream(res, plan(body, "openai"));
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "not found" } }));
  });
  return new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () => resolve({ server, port: server.address().port, requests, close: () => new Promise((r) => server.close(r)) })),
  );
}

// `node tests/fake-provider/server.mjs <port>` runs it standalone (the end-to-end suite).
if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] ?? 3299);
  startFakeProvider(port).then((s) => console.log(`fake AI provider on http://127.0.0.1:${s.port}`));
}
