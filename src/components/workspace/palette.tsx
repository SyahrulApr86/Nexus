"use client";

import { useId, useMemo, useState } from "react";
import { CornerDownLeft, FileText, Plus, Search, SquareTerminal } from "lucide-react";
import type { TreeNote } from "./api";
import { Modal, Shortcut } from "./ui";
import { findFirstMatch } from "./search/fold";
import { prepare, prepareNotes, rankNotes, score, tokenize } from "./search/fuzzy";
import { readRecentNotes } from "./search/recent-notes";

export type Command = { id: string; label: string; shortcut?: string; run: () => void };

/** The query's first occurrence in the name (accents and case ignored), set in the search-hit colour. */
function Hit({ text, q }: { text: string; q: string }) {
  const m = findFirstMatch(text, [q.trim(), ...q.trim().split(/\s+/)]);
  if (!m) return <>{text}</>;
  return (
    <>
      {text.slice(0, m.from)}
      <span className="text-mark-ink">{text.slice(m.from, m.to)}</span>
      {text.slice(m.to)}
    </>
  );
}

const ago = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
/** "Today", "Yesterday", "3 days ago", then the date. */
function when(iso: string) {
  const d = new Date(iso);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  if (Number.isNaN(days)) return "";
  if (days < 7) return ago.format(-days, "day").replace(/^./, (c) => c.toUpperCase());
  return new Intl.DateTimeFormat("en", { day: "numeric", month: "short" }).format(d);
}

type Item =
  | { kind: "note"; id: string; note: TreeNote; score: number }
  | { kind: "create"; id: string; name: string }
  | { kind: "cmd"; id: string; cmd: Command; score: number };

export function Palette({
  mode,
  notes,
  commands,
  onOpen,
  onCreate,
  onClose,
}: {
  mode: "notes" | "commands";
  notes: TreeNote[];
  commands: Command[];
  onOpen: (id: string, newTab: boolean) => void;
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const listId = useId();

  // Folded once per palette: ranking then costs a few string scans per note and keystroke.
  const prepared = useMemo(() => (mode === "notes" ? prepareNotes(notes) : []), [mode, notes]);
  const [recent] = useState(readRecentNotes);

  const items: Item[] = useMemo(() => {
    if (mode === "commands") {
      const tokens = tokenize(q);
      return commands
        .map((cmd) => ({ kind: "cmd" as const, id: `c-${cmd.id}`, cmd, score: score(tokens, prepare(cmd.label)) }))
        .filter((x): x is Extract<Item, { kind: "cmd" }> => x.score !== null)
        .sort((a, b) => b.score - a.score);
    }
    const scored = rankNotes(prepared, q, recent, 50).map((r) => ({
      kind: "note" as const,
      id: `n-${r.note.id}`,
      note: r.note,
      score: r.score,
    }));
    const t = q.trim();
    const exact = notes.some((n) => n.name.toLowerCase() === t.toLowerCase() || n.path.toLowerCase() === t.toLowerCase());
    return t && !exact ? [...scored, { kind: "create" as const, id: "create", name: t }] : scored;
  }, [mode, q, notes, prepared, recent, commands]);

  const choose = (item: Item | undefined, newTab = false) => {
    if (!item) return;
    onClose();
    if (item.kind === "note") onOpen(item.note.id, newTab);
    else if (item.kind === "create") onCreate(item.name);
    else item.cmd.run();
  };

  const active = items[Math.min(sel, items.length - 1)];

  const notesShown = items.filter((x) => x.kind === "note").length;
  const caption =
    mode === "commands"
      ? `${items.length} ${items.length === 1 ? "command" : "commands"}`
      : q.trim()
        ? `${notesShown} ${notesShown === 1 ? "match" : "matches"}`
        : recent.length
          ? "Recent notes"
          : "Recently edited";

  return (
    <Modal label={mode === "notes" ? "Quick switcher" : "Command palette"} onClose={onClose} className="max-w-[640px]" placement="top">
      <div className="float-panel overflow-hidden">
        <div className="flex h-14 items-center gap-3 border-b border-border px-4">
          {mode === "notes" ? (
            <Search aria-hidden="true" className="size-[18px] shrink-0 stroke-[1.5] text-faint" />
          ) : (
            <SquareTerminal aria-hidden="true" className="size-[18px] shrink-0 stroke-[1.5] text-faint" />
          )}
          <input
            data-autofocus
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={active?.id}
            aria-autocomplete="list"
            aria-label={mode === "notes" ? "Find or create a note" : "Search commands"}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(s + 1, items.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(active, e.ctrlKey || e.metaKey);
              }
            }}
            placeholder={mode === "notes" ? "Find or create a note…" : "Type a command…"}
            autoComplete="off"
            spellCheck={false}
            className="h-full min-w-0 flex-1 bg-transparent text-[17px] tracking-[-0.01em] text-fg outline-none placeholder:text-faint"
          />
          <span className="shrink-0 text-[12px] font-medium text-faint">{mode === "notes" ? "Notes" : "Commands"}</span>
        </div>
        {items.length > 0 && (
          <p aria-hidden="true" className="flex h-8 items-end px-4 pb-1 text-[12px] font-medium text-faint">
            {caption}
          </p>
        )}
        <ul id={listId} role="listbox" aria-label="Results" className="max-h-[min(52vh,440px)] overflow-y-auto px-1.5 pb-1.5">
          {items.map((item, i) => (
            <li
              key={item.id}
              id={item.id}
              role="option"
              aria-selected={item === active}
              onPointerMove={() => setSel(i)}
              onClick={(e) => choose(item, e.ctrlKey || e.metaKey)}
              className={`flex h-10 cursor-pointer items-center gap-3 rounded-md px-3 text-[14px] pointer-coarse:h-12 ${
                item === active ? "bg-active text-fg shadow-[inset_1px_0_0_var(--accent-line)]" : "text-muted"
              }`}
            >
              {item.kind === "note" && (
                <>
                  <FileText aria-hidden="true" className={`size-4 shrink-0 stroke-[1.5] ${item === active ? "text-accent-ink" : "text-faint"}`} />
                  <span className={`truncate ${item === active ? "font-medium" : "text-fg"}`}>
                    <Hit text={item.note.name} q={q} />
                  </span>
                  {item.note.path !== item.note.name && (
                    <span className="min-w-0 max-w-[40%] truncate text-[12px] text-faint">{item.note.path.slice(0, item.note.path.lastIndexOf("/"))}</span>
                  )}
                  <span className="tabular ml-auto shrink-0 pl-2 text-[12px] text-faint">{when(item.note.updatedAt)}</span>
                </>
              )}
              {item.kind === "create" && (
                <>
                  <Plus aria-hidden="true" className="size-4 shrink-0 stroke-[1.5] text-accent-ink" />
                  <span className="truncate text-fg">
                    Create “<span className="font-medium">{item.name}</span>”
                  </span>
                  <CornerDownLeft aria-hidden="true" className="ml-auto size-3.5 stroke-[1.5] text-faint" />
                </>
              )}
              {item.kind === "cmd" && (
                <>
                  <SquareTerminal aria-hidden="true" className={`size-4 shrink-0 stroke-[1.5] ${item === active ? "text-accent-ink" : "text-faint"}`} />
                  <span className={`truncate ${item === active ? "font-medium" : "text-fg"}`}>
                    <Hit text={item.cmd.label} q={q} />
                  </span>
                  {item.cmd.shortcut && (
                    <span className="ml-auto">
                      <Shortcut keys={item.cmd.shortcut} />
                    </span>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
        {items.length === 0 && (
          <p role="status" className="px-4 py-5 text-[14px] text-muted">
            {mode === "commands"
              ? "No matching commands"
              : notes.length === 0
                ? "No notes yet. Type a name, then press Enter to create your first note."
                : "No matching notes"}
          </p>
        )}
        <div className="flex h-10 items-center gap-5 border-t border-border bg-frame px-4 text-[12px] text-faint">
          <span className="inline-flex items-center gap-1.5">
            <Shortcut keys="↑" /> <Shortcut keys="↓" /> to move
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Shortcut keys="↵" /> to open
          </span>
          {mode === "notes" && (
            <span className="hidden items-center gap-1.5 sm:inline-flex">
              <Shortcut keys="Mod+↵" /> in a new tab
            </span>
          )}
          <span className="ml-auto inline-flex items-center gap-1.5">
            <Shortcut keys="Esc" /> to close
          </span>
        </div>
      </div>
    </Modal>
  );
}
