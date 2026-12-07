"use client";

import { useId, useMemo, useState } from "react";
import { Copy, X } from "lucide-react";
import { Modal, IconButton } from "../ui";
import { expandGap, revertHunks, rowsOf, stats, type Row } from "@nexus/core/diff";
import { blocksOf, Rows, useWide, type Signs, type ViewMode } from "../history/diff-view";
import { closeConflict, openConflict, useConflict, useOpenConflict, type ConflictEntry } from "./state";

/*
 * A save that answered 409 and could not be merged: the other version beside this device's text,
 * line by line with word marks. Keep mine, load theirs, or take their side of single changes and
 * save the combination. Closing keeps the choice open (the banner above the editor stays), so
 * nothing is lost until the user picks.
 */

const SIGNS: Signs = { del: "Only in their version: ", add: "Only in your version: " };
const when = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

export function ConflictHost() {
  const entry = useOpenConflict();
  if (!entry) return null;
  return <ConflictDialog key={`${entry.id}:${entry.theirs.updatedAt}`} entry={entry} onClose={closeConflict} />;
}

/** One line above the editor while a note waits for that choice. */
export function ConflictBanner({ noteId }: { noteId: string }) {
  const entry = useConflict(noteId);
  if (!entry) return null;
  return (
    <div role="status" className="conflict-banner mb-6">
      <p className="min-w-0 flex-1">
        <span className="font-medium text-fg">Changed elsewhere.</span> Your edits here aren’t saved yet; they stay on this device until you
        choose.
      </p>
      <button type="button" className="conflict-banner-btn" onClick={() => openConflict(noteId)}>
        Compare…
      </button>
    </div>
  );
}

function ConflictDialog({ entry, onClose }: { entry: ConflictEntry; onClose: () => void }) {
  const id = useId();
  const theirs = entry.theirs.content;
  // The editor is behind the dialog, so this device's text holds still while it is open.
  const [mine] = useState(() => entry.mine());
  const [rows, setRows] = useState<Row[]>(() => rowsOf(theirs, mine));
  const [view, setView] = useState<ViewMode>("split");
  const shownView: ViewMode = useWide() ? view : "inline";
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => new Set());
  const [copied, setCopied] = useState("");
  const blocks = useMemo(() => blocksOf(rows), [rows]);
  const totals = useMemo(() => stats(rowsOf(theirs, mine)), [theirs, mine]);
  const hunks = totals.changes;
  const identical = theirs === mine;

  const expand = (from: number) => {
    setRows((rs) => {
      const at = rs.findIndex((r) => r.kind === "gap" && r.from === from);
      if (at < 0) return rs;
      const gap = rs[at] as Extract<Row, { kind: "gap" }>;
      return [...rs.slice(0, at), ...expandGap(theirs, mine, gap), ...rs.slice(at + 1)];
    });
  };
  const toggle = (i: number) =>
    setPicked((s) => {
      const n = new Set(s);
      if (!n.delete(i)) n.add(i);
      return n;
    });
  const choose = (choice: Parameters<ConflictEntry["resolve"]>[0]) => {
    entry.resolve(choice);
    onClose();
  };
  const copyMine = async () => {
    try {
      await navigator.clipboard.writeText(mine);
      setCopied("Your text is on the clipboard.");
    } catch {
      setCopied("Couldn’t copy. Select the text in the editor instead.");
    }
  };
  const some = picked.size > 0 && picked.size < hunks;

  return (
    <Modal label={`Compare versions of ${entry.name}`} describedBy={`${id}-why`} onClose={onClose} className="max-w-6xl">
      <div className="float-panel flex h-[calc(100dvh-24px)] flex-col overflow-hidden md:h-[min(86dvh,880px)]">
        <div className="flex shrink-0 items-start gap-3 border-b border-border px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-medium leading-6">
              “<span translate="no">{entry.name}</span>” was changed elsewhere
            </h2>
            <p id={`${id}-why`} className="text-[13px] leading-5 text-muted">
              Their version was saved {when.format(new Date(entry.theirs.updatedAt))}. Your edits on this device aren’t saved yet, and
              nothing is lost until you choose.
            </p>
          </div>
          <IconButton label="Close and decide later" className="-mr-2" onClick={onClose}>
            <X />
          </IconButton>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-2.5 text-[13px] md:px-5">
          <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-muted">
            <span className="diff-count-del">− Theirs (saved)</span>
            <span className="diff-count-add">+ Yours (this device)</span>
            {!identical && (
              <span className="tabular text-faint">
                {hunks === 1 ? "1 difference" : `${hunks} differences`}
              </span>
            )}
          </p>
          <fieldset className="ml-auto hidden h-8 items-stretch rounded-md border border-control p-0.5 md:flex">
            <legend className="sr-only">Diff layout</legend>
            {(
              [
                ["split", "Side by side"],
                ["inline", "Inline"],
              ] as const
            ).map(([v, label]) => (
              <label
                key={v}
                className="grid cursor-pointer place-items-center rounded-[4px] px-2.5 text-[12px] font-medium text-muted transition-colors hover:text-fg has-checked:bg-active has-checked:text-fg has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-[var(--focus)]"
              >
                <input type="radio" name={`${id}-view`} value={v} checked={view === v} onChange={() => setView(v)} className="sr-only" />
                {label}
              </label>
            ))}
          </fieldset>
        </div>

        <div tabIndex={0} role="region" aria-label="Differences" className="diff min-h-0 flex-1 overflow-auto overscroll-contain outline-offset-[-2px]">
          {identical ? (
            <p className="p-5 text-[14px] text-muted">Both versions have the same text.</p>
          ) : (
            <div className="pb-6">
              {blocks.map((b, bi) =>
                b.kind === "rows" ? (
                  <Rows key={`r${bi}`} rows={b.rows} view={shownView} onExpand={expand} signs={SIGNS} />
                ) : (
                  <section
                    key={`h${b.index}`}
                    aria-label={`Difference ${b.index + 1} of ${hunks}`}
                    className={`diff-hunk border-y border-rule ${picked.has(b.index) ? "conflict-picked" : ""}`}
                  >
                    <div className="flex min-h-8 items-center gap-3 bg-frame px-4 text-[12px] text-faint md:px-5">
                      <span className="tabular">
                        Difference {b.index + 1} of {hunks}
                        {picked.has(b.index) ? " · using theirs" : " · using yours"}
                      </span>
                      <button
                        type="button"
                        aria-pressed={picked.has(b.index)}
                        onClick={() => toggle(b.index)}
                        className="ml-auto rounded-sm font-medium text-accent-ink hover:underline pointer-coarse:py-3"
                      >
                        {picked.has(b.index) ? "Use yours here" : "Use theirs here"}
                      </button>
                    </div>
                    <Rows rows={b.rows} view={shownView} signs={SIGNS} />
                  </section>
                ),
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-col gap-2 border-t border-border bg-frame px-4 py-3 md:flex-row md:items-center md:px-5">
          <div className="flex min-w-0 items-center gap-3 md:flex-1">
            <button type="button" onClick={() => void copyMine()} className="conflict-ghost shrink-0">
              <Copy aria-hidden="true" className="size-4" />
              Copy my text
            </button>
            <p role="status" className="min-w-0 text-[12px] text-faint">
              {copied}
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => choose({ keep: "theirs" })} className="conflict-ghost flex-1 justify-center md:flex-none">
              Load theirs
            </button>
            <button
              type="button"
              data-autofocus
              onClick={() => choose(picked.size === hunks && hunks > 0 ? { keep: "theirs" } : some ? { keep: "combined", content: revertHunks(theirs, mine, [...picked]) } : { keep: "mine" })}
              className="h-9 flex-1 rounded-lg bg-accent px-3.5 text-[13px] font-medium text-navy transition-colors hover:brightness-95 md:flex-none pointer-coarse:h-11"
            >
              {some ? `Save with ${picked.size} of theirs` : picked.size === hunks && hunks > 0 ? "Use theirs" : "Keep mine"}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
