import "server-only";
import { z } from "zod";
import { AppendToNoteInput, CreateNoteInput, MoveNoteInput, UpdateNoteInput } from "@/lib/mcp/schemas";
import { guard, nexusTools, type NexusTool, type ToolResult } from "@/lib/mcp/tools";
import { AI_LIMITS } from "./policy";
import { proposeAppend, proposeCreate, proposeMove, proposeUpdate, summary, type ProposalScope, type ProposalView } from "./proposals";
import type { ToolCall, ToolOutcome, ToolSpec } from "./providers";

/*
 * The assistant's tools: the vault tools the MCP server serves (src/lib/mcp/tools.ts), scoped to the
 * signed-in user's current vault. Read tools run as they are. Write tools do not write: they become
 * proposals (proposals.ts) the user reviews. Every argument is validated with the tool's own schema
 * before anything runs.
 */

const PROPOSE_NOTE =
  " In this app the change is not written: it is shown to the user as a proposal with a diff, and is applied only if they approve it.";

const toSchema = (t: NexusTool): Record<string, unknown> => {
  if (!t.inputSchema) return { type: "object", properties: {}, additionalProperties: false };
  const s = z.toJSONSchema(t.inputSchema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  delete s.$schema;
  return s;
};

export type AssistantToolbox = {
  specs: ToolSpec[];
  exec: (call: ToolCall) => Promise<ToolOutcome>;
  /** What the panel shows while a tool runs ("Searched “roadmap”"). */
  label: (call: ToolCall) => string;
};

const str = (v: unknown, max = 60) => (typeof v === "string" ? (v.length > max ? `${v.slice(0, max - 1)}…` : v) : "");

export function toolLabel(name: string, input: unknown): string {
  const a = (input ?? {}) as Record<string, unknown>;
  const note = str(a.path) || "a note";
  switch (name) {
    case "search_notes":
      return `Searched “${str(a.query)}”`;
    case "read_note":
      return `Read ${note}`;
    case "list_notes":
      return a.folder ? `Listed notes in ${str(a.folder)}` : "Listed notes";
    case "list_folders":
      return "Listed folders";
    case "get_backlinks":
      return `Looked up links of ${note}`;
    case "list_tags":
      return a.tag ? `Listed notes tagged #${str(a.tag)}` : "Listed tags";
    case "get_recent_notes":
      return "Looked at recent notes";
    case "query_notes":
      return "Ran a query";
    case "create_note":
      return `Proposed a new note ${note}`;
    case "update_note":
      return `Proposed an edit to ${note}`;
    case "append_to_note":
      return `Proposed an addition to ${note}`;
    case "move_note":
      return `Proposed moving ${note}`;
    default:
      return "Used a tool";
  }
}

const textOf = (r: ToolResult): ToolOutcome => {
  let text = r.content.map((c) => c.text).join("\n");
  if (text.length > AI_LIMITS.toolResultChars) text = `${text.slice(0, AI_LIMITS.toolResultChars)}\n[… cut at ${AI_LIMITS.toolResultChars} characters; read further with offset]`;
  return { text, isError: !!r.isError };
};

const issuesText = (err: z.ZodError) =>
  `Invalid arguments: ${err.issues
    .slice(0, 5)
    .map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`)
    .join("; ")}`;

export function assistantToolbox(scope: ProposalScope, onProposal: (p: ProposalView) => void): AssistantToolbox {
  const tools = nexusTools(scope.vaultId, true);
  const byName = new Map(tools.map((t) => [t.name, t]));
  const propose: Record<string, (args: unknown) => Promise<ProposalView>> = {
    create_note: (a) => proposeCreate(scope, a as z.infer<typeof CreateNoteInput>),
    update_note: (a) => proposeUpdate(scope, a as z.infer<typeof UpdateNoteInput>),
    append_to_note: (a) => proposeAppend(scope, a as z.infer<typeof AppendToNoteInput>),
    move_note: (a) => proposeMove(scope, a as z.infer<typeof MoveNoteInput>),
  };
  const specs: ToolSpec[] = tools.map((t) => ({
    name: t.name,
    description: (t.write ? t.description.replace(/\s*Requires a write token\.?/, "") + PROPOSE_NOTE : t.description).slice(0, 1024 * 4),
    parameters: toSchema(t),
  }));

  const exec = async (call: ToolCall): Promise<ToolOutcome> => {
    const t = byName.get(call.name);
    if (!t) return { text: `There is no tool named ${call.name}.`, isError: true };
    const parsed = t.inputSchema ? t.inputSchema.safeParse(call.input ?? {}) : { success: true as const, data: {} };
    if (!parsed.success) return { text: issuesText(parsed.error), isError: true };
    if (!t.write) return textOf(await t.run(parsed.data));
    const make = propose[t.name];
    if (!make) return { text: "That change is not available here.", isError: true };
    let made: ProposalView | null = null;
    const r = await guard(async () => {
      made = await make(parsed.data);
      return { content: [{ type: "text", text: "" }] };
    });
    if (r.isError || !made) return textOf(r);
    const p: ProposalView = made;
    onProposal(p);
    return {
      text: `Proposed: ${summary(p)} (proposal ${p.id}). It is NOT applied yet: the user reviews the diff in the panel and decides. Do not repeat the same change; tell the user briefly what you proposed and why.`,
      isError: false,
    };
  };

  return { specs, exec, label: (c) => toolLabel(c.name, c.input) };
}
