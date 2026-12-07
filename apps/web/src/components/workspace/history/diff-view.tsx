"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { sideBySide, type Row, type Segment, type SideRow } from "@nexus/core/diff";

/*
 * The diff rows shared by version history and the save-conflict comparison: side by side or
 * inline, line numbers, and word-level marks inside edited lines.
 */

export type ViewMode = "split" | "inline";

export type Block = { kind: "rows"; rows: Row[] } | { kind: "hunk"; index: number; rows: Row[] };

/** Rows grouped so each change can be one focusable block. */
export function blocksOf(rows: Row[]): Block[] {
  const out: Block[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (r.kind === "del" || r.kind === "add") {
      if (last?.kind === "hunk" && last.index === r.hunk) last.rows.push(r);
      else out.push({ kind: "hunk", index: r.hunk, rows: [r] });
    } else if (last?.kind === "rows") last.rows.push(r);
    else out.push({ kind: "rows", rows: [r] });
  }
  return out;
}


/** Two columns need the room: below 768px the diff is always inline. */
const WIDE = "(min-width: 768px)";
const subscribeWide = (fn: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener("change", fn);
  return () => m.removeEventListener("change", fn);
};
export const useWide = () => useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => true);

/* ------------------------------------------------------------------ */
/* Rows                                                                */
/* ------------------------------------------------------------------ */

/** What screen readers hear before a changed line. History reads old → now; a conflict reads theirs → yours. */
export type Signs = { del: string; add: string };
const HISTORY_SIGNS: Signs = { del: "Removed: ", add: "Added: " };

export function Rows({ rows, view, onExpand, signs = HISTORY_SIGNS }: { rows: Row[]; view: ViewMode; onExpand?: (from: number) => void; signs?: Signs }) {
  if (view === "split") {
    return (
      <div className="diff-split">
        {sideBySide(rows).map((r, i) => (
          <SplitRow key={i} row={r} onExpand={onExpand} signs={signs} />
        ))}
      </div>
    );
  }
  return (
    <div className="diff-inline">
      {rows.map((r, i) =>
        r.kind === "gap" ? (
          <Gap key={i} row={r} onExpand={onExpand} />
        ) : r.kind === "same" ? (
          <div key={i} className="diff-row">
            <Num n={r.oldNo} />
            <Num n={r.newNo} />
            <span className="diff-sign" aria-hidden="true" />
            <Text>{r.text}</Text>
          </div>
        ) : (
          <div key={i} className={`diff-row ${r.kind === "del" ? "diff-del" : "diff-add"}`}>
            <Num n={r.kind === "del" ? r.oldNo : null} />
            <Num n={r.kind === "add" ? r.newNo : null} />
            <Sign kind={r.kind} signs={signs} />
            <Text>
              <Segments kind={r.kind} segments={r.segments} />
            </Text>
          </div>
        ),
      )}
    </div>
  );
}

function SplitRow({ row, onExpand, signs }: { row: SideRow; onExpand?: (from: number) => void; signs: Signs }) {
  if (row.kind === "gap") return <Gap row={row} onExpand={onExpand} />;
  if (row.kind === "same")
    return (
      <div className="diff-pair">
        <div className="diff-row">
          <Num n={row.oldNo} />
          <span className="diff-sign" aria-hidden="true" />
          <Text>{row.text}</Text>
        </div>
        <div className="diff-row">
          <Num n={row.newNo} />
          <span className="diff-sign" aria-hidden="true" />
          <Text>{row.text}</Text>
        </div>
      </div>
    );
  return (
    <div className="diff-pair">
      {row.left ? (
        <div className="diff-row diff-del">
          <Num n={row.left.oldNo} />
          <Sign kind="del" signs={signs} />
          <Text>
            <Segments kind="del" segments={row.left.segments} />
          </Text>
        </div>
      ) : (
        <div className="diff-row diff-none" aria-hidden="true" />
      )}
      {row.right ? (
        <div className="diff-row diff-add">
          <Num n={row.right.newNo} />
          <Sign kind="add" signs={signs} />
          <Text>
            <Segments kind="add" segments={row.right.segments} />
          </Text>
        </div>
      ) : (
        <div className="diff-row diff-none" aria-hidden="true" />
      )}
    </div>
  );
}

function Gap({ row, onExpand }: { row: Extract<Row, { kind: "gap" }>; onExpand?: (from: number) => void }) {
  return (
    <div className="diff-gap">
      <button type="button" onClick={() => onExpand?.(row.from)} className="rounded-sm font-medium text-accent-ink hover:underline">
        Show {row.count} unchanged {row.count === 1 ? "line" : "lines"}
      </button>
    </div>
  );
}

const Num = ({ n }: { n: number | null }) => (
  <span className="diff-num tabular" aria-hidden="true">
    {n ?? ""}
  </span>
);

const Sign = ({ kind, signs }: { kind: "del" | "add"; signs: Signs }) => (
  <span className="diff-sign">
    <span aria-hidden="true">{kind === "del" ? "−" : "+"}</span>
    <span className="sr-only">{signs[kind]}</span>
  </span>
);

const Text = ({ children }: { children: ReactNode }) => (
  <span className="diff-text" translate="no">
    {children}
  </span>
);

function Segments({ kind, segments }: { kind: "del" | "add"; segments: Segment[] }) {
  // A wholly changed line needs no word marks: the row's own tone says it.
  if (segments.length === 1 && segments[0].changed) return <>{segments[0].text || "​"}</>;
  const Mark = kind === "del" ? "del" : "ins";
  return (
    <>
      {segments.map((s, i) =>
        s.changed ? (
          <Mark key={i} className="diff-word">
            {s.text}
          </Mark>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </>
  );
}
