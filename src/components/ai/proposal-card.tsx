"use client";

import { useMemo, useState } from "react";
import { rowsOf, stats, type Row } from "@/components/workspace/history/diff";
import type { Proposal } from "./ai-api";

/*
 * A change the assistant proposed, as a compact unified diff with Apply and Discard. Nothing has
 * been written yet; Apply writes exactly what is shown, and only if the note is unchanged since.
 */

const TITLE: Record<string, string> = {
  create_note: "New note",
  update_note: "Edit",
  append_to_note: "Addition",
  move_note: "Move",
};

const STATUS: Record<Proposal["status"], string> = {
  pending: "Waiting for you",
  applied: "Applied",
  discarded: "Discarded",
  conflict: "Not applied: the note changed",
};

const MAX_ROWS = 60;

export function ProposalCard({
  proposal,
  onApply,
  onDiscard,
  onOpen,
}: {
  proposal: Proposal;
  onApply: () => Promise<void>;
  onDiscard: () => Promise<void>;
  onOpen?: () => void;
}) {
  const [busy, setBusy] = useState<"apply" | "discard" | null>(null);
  const [expanded, setExpanded] = useState(false);
  const isMove = proposal.tool === "move_note";
  const rows = useMemo<Row[]>(() => {
    if (isMove) return [];
    // A new note: every line is added (diffing against "" would show a removed empty line).
    if (proposal.before === "")
      return proposal.after.split(/\r?\n/).map((text, i) => ({ kind: "add", newNo: i + 1, text, segments: [], hunk: 0 }));
    return rowsOf(proposal.before, proposal.after, 2);
  }, [isMove, proposal.before, proposal.after]);
  const s = useMemo(() => stats(rows), [rows]);
  const shown = expanded ? rows : rows.slice(0, MAX_ROWS);
  const run = async (kind: "apply" | "discard") => {
    setBusy(kind);
    try {
      await (kind === "apply" ? onApply() : onDiscard());
    } finally {
      setBusy(null);
    }
  };
  const pending = proposal.status === "pending";

  return (
    <section className="ai-proposal" aria-label={`Proposed change: ${TITLE[proposal.tool] ?? "Change"} ${proposal.path}`} data-status={proposal.status}>
      <header className="flex items-baseline gap-2 px-3 pt-2.5">
        <span className="text-[12px] font-semibold text-fg">{TITLE[proposal.tool] ?? "Change"}</span>
        <span className="min-w-0 flex-1 truncate text-[12px] text-muted" translate="no" title={proposal.path}>
          {isMove ? `${proposal.path} → ${proposal.newPath}` : proposal.path}
        </span>
        {!isMove && (
          <span className="shrink-0 text-[11px] tabular text-faint">
            <span className="ai-add">+{s.added}</span> <span className="ai-del">−{s.removed}</span>
          </span>
        )}
      </header>
      {!isMove && (
        <div className="ai-diff mt-2" role="group" aria-label="Changes">
          {shown.map((r, i) =>
            r.kind === "gap" ? (
              <div key={i} className="ai-diff-gap">
                ⋯ {r.count} unchanged {r.count === 1 ? "line" : "lines"}
              </div>
            ) : (
              <div key={i} className={`ai-diff-line ai-diff-${r.kind}`}>
                <span aria-hidden="true" className="ai-diff-sign">
                  {r.kind === "add" ? "+" : r.kind === "del" ? "−" : " "}
                </span>
                <span className="sr-only">{r.kind === "add" ? "Added: " : r.kind === "del" ? "Removed: " : ""}</span>
                <span className="ai-diff-text">{r.text || " "}</span>
              </div>
            ),
          )}
          {rows.length > MAX_ROWS && !expanded && (
            <button type="button" className="ai-diff-more" onClick={() => setExpanded(true)}>
              Show all {rows.length} lines
            </button>
          )}
        </div>
      )}
      <footer className="flex flex-wrap items-center gap-2 px-3 py-2.5">
        {pending ? (
          <>
            <button type="button" className="ai-btn-primary" disabled={!!busy} onClick={() => run("apply")}>
              {busy === "apply" ? "Applying…" : "Apply"}
            </button>
            <button type="button" className="ai-btn" disabled={!!busy} onClick={() => run("discard")}>
              Discard
            </button>
          </>
        ) : (
          <span className="text-[12px] text-muted" data-testid="proposal-status">
            {STATUS[proposal.status]}
          </span>
        )}
        {proposal.status === "applied" && onOpen && (
          <button type="button" className="ai-link ml-auto" onClick={onOpen}>
            Open note
          </button>
        )}
      </footer>
    </section>
  );
}
