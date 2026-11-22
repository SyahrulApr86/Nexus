"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { CircleHelp, History, Search, X } from "lucide-react";
import { api, getActiveVault, type SearchResult, type SearchSort } from "./api";
import { shallowEqual, useWorkspaceActions, useWorkspaceSelector } from "./store";
import { Bar, CLEAR_BUTTON, nf, useShown } from "./ui";
import { markedWords, Snippet } from "./search/snippet";
import { clearHistory, pushHistory, readHistory, removeHistory } from "./search/history";
import { folderScope, inFolder, insertOperator, OPERATORS } from "./search/operators";
import { queueJump } from "./search/jump";
import { collect, PAGE } from "./search/paging";

/**
 * `tag` is set when the whole query is one #tag, for the empty-result copy. `folder`: the folder
 * the hits are limited to (folderScope). `fetched`: the engine offset reached, which can be more
 * than the hits shown when the folder filter dropped some.
 */
type Result = SearchResult & { query: string; tag: string | null; sort: SearchSort; folder: string | null; fetched: number };
const SORTS: { value: SearchSort; label: string }[] = [
  { value: "relevance", label: "Relevance" },
  { value: "modified", label: "Modified" },
  { value: "created", label: "Created" },
  { value: "name", label: "Name" },
];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Search across the vault. Every query goes to /api/search, which reads a bare #tag as tag:tag, so
 * a tag combines with words and operators (`#work line:todo`).
 */
export function SearchView() {
  const actions = useWorkspaceActions();
  // `version` moves on saves (not keystrokes): a saved edit can change the hits.
  const w = useWorkspaceSelector((s) => ({ searchQuery: s.searchQuery, version: s.version }), shallowEqual);
  const q = w.searchQuery;
  const [sort, setSort] = useState<SearchSort>("relevance");
  const [result, setResult] = useState<Result | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [more, setMore] = useState<"idle" | "loading" | "error">("idle");
  const [attempt, setAttempt] = useState(0);
  const [focused, setFocused] = useState(false);
  const [help, setHelp] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const inputId = useId();
  const hintId = useId();
  const helpId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const [rootRef, shown] = useShown<HTMLDivElement>();
  // The request last answered, so showing the view again does not search again for nothing.
  const done = useRef("");
  // How far the engine has been paged for this query and sort: a background refresh fetches as
  // many again, so "Load more" pages stay. A new query or sort starts over at one page.
  const loaded = useRef(0);
  const loadedFor = useRef("");
  const subject = `${q.trim()}\u0000${sort}`;
  const want = `${subject}\u0000${w.version}\u0000${attempt}`;

  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setResult(null); // eslint-disable-line react-hooks/set-state-in-effect -- clear when the query empties
      setStatus("idle");
      done.current = "";
      loaded.current = 0;
      loadedFor.current = "";
      return;
    }
    // Hidden (collapsed sidebar, closed drawer): search once the view is on screen again.
    if (!shown || done.current === want) return;
    if (loadedFor.current !== subject) {
      loadedFor.current = subject;
      loaded.current = 0;
    }
    let live = true;
    const t = setTimeout(async () => {
      setStatus("loading");
      try {
        const tag = /^#[^\s#]+$/.test(query) ? query.slice(1) : null;
        const folder = folderScope(query);
        const c = await collect(api.search, query, {
          sort,
          count: Math.max(PAGE, loaded.current),
          keep: folder === null ? undefined : (h) => inFolder(h.path, folder),
        });
        const r: Result = { ...c.first, hits: c.hits, hasMore: c.hasMore, query, tag, sort, folder, fetched: c.next };
        if (live) {
          done.current = want;
          loaded.current = r.fetched;
          // A background refresh after an autosave usually returns the same hits: keep the old object.
          setResult((prev) => (same(prev, r) ? prev : r));
          setStatus("idle");
          setMore("idle");
        }
      } catch {
        if (live) {
          setResult(null);
          setStatus("error");
        }
      }
    }, 180);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // `want` covers q, the sort, the version and the retry count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, shown]);

  const loadMore = async () => {
    if (!result || more === "loading") return;
    const base = result;
    setMore("loading");
    try {
      const { folder } = base;
      const page = await collect(api.search, base.query, {
        sort: base.sort,
        offset: base.fetched,
        count: PAGE,
        keep: folder === null ? undefined : (h) => inFolder(h.path, folder),
        seen: new Set(base.hits.map((h) => h.id)),
      });
      setResult((prev) => {
        if (prev !== base) return prev; // the query changed meanwhile
        loaded.current = page.next;
        return { ...prev, hits: [...prev.hits, ...page.hits], hasMore: page.hasMore, fetched: page.next };
      });
      setMore("idle");
    } catch {
      setMore("error");
    }
  };

  const vault = getActiveVault();
  const remember = () => setHistory(pushHistory(vault, q));
  const showHistory = focused && !q.trim() && history.length > 0;
  const focusInput = () => document.getElementById(inputId)?.focus();
  const setQuery = (v: string) => {
    actions.setSearchQuery(v);
    focusInput();
  };

  const count = result?.hits.length ?? 0;
  const suggestion = result?.suggestion ?? null;
  const counted = `${nf.format(count)}${result?.hasMore ? "+" : ""}`;
  const summary = result
    ? count === 0
      ? result.tag !== null
        ? `No notes tagged #${result.tag}`
        : "No matches"
      : `${counted} ${count === 1 && !result.hasMore ? "note" : "notes"}`
    : "";
  // One short, always-mounted announcement instead of a live results list.
  const announcement =
    status === "error"
      ? "Search failed."
      : result
        ? [
            count === 0 ? summary : `${summary} for “${result.query}”`,
            result.fuzzy && count > 0 ? "Showing close matches." : "",
            result.suggestion ? `Did you mean ${result.suggestion}?` : "",
          ]
            .filter(Boolean)
            .join(" ")
        : "";

  /** Arrow keys walk the hits; ArrowUp on the first returns to the field. */
  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const buttons = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("button[data-hit]") ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (i === -1) return;
    e.preventDefault();
    if (e.key === "ArrowUp" && i === 0) focusInput();
    else buttons[Math.max(0, Math.min(buttons.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  return (
    <div ref={rootRef} className="flex h-full flex-col">
      <div
        className="relative px-3 pb-2 pt-3"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setFocused(false);
            setHelp(false);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && (help || showHistory)) {
            e.stopPropagation();
            setHelp(false);
            setFocused(false);
            focusInput();
          }
        }}
      >
        <label htmlFor={inputId} className="sr-only">
          Search notes
        </label>
        <div className="flex h-8 items-center gap-1 rounded-md border border-control bg-sheet pl-2.5 pr-1 pointer-coarse:h-11 focus-within:outline focus-within:outline-2 focus-within:outline-[var(--focus)]">
          <Search aria-hidden="true" className="mr-1 size-4 shrink-0 stroke-[1.5] text-faint" />
          <input
            id={inputId}
            type="search"
            value={q}
            autoFocus
            onChange={(e) => actions.setSearchQuery(e.target.value)}
            onFocus={() => {
              setFocused(true);
              setHistory(readHistory(vault));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && q.trim()) remember();
              else if (e.key === "ArrowDown" && result?.hits.length) {
                e.preventDefault();
                listRef.current?.querySelector<HTMLButtonElement>("button[data-hit]")?.focus();
              }
            }}
            placeholder="Search…"
            aria-describedby={hintId}
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-faint md:text-[14px] [&::-webkit-search-cancel-button]:hidden"
          />
          {q && (
            <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className={CLEAR_BUTTON}>
              <X aria-hidden="true" className="size-4 stroke-[1.5]" />
            </button>
          )}
          <button
            type="button"
            aria-label="Search operators"
            aria-expanded={help}
            aria-controls={help ? helpId : undefined}
            onClick={() => setHelp((v) => !v)}
            className={`${CLEAR_BUTTON} ${help ? "bg-active text-fg" : ""}`}
          >
            <CircleHelp aria-hidden="true" className="size-4 stroke-[1.5]" />
          </button>
        </div>
        <p id={hintId} className="mt-2 text-[12px] leading-5 text-faint">
          Narrow results with <Code>#tag</Code>, <Code>path:folder</Code> or <Code>line:word</Code>.
        </p>

        {help && (
          <div
            id={helpId}
            role="group"
            aria-label="Search operators"
            className="float-panel absolute inset-x-3 top-[calc(100%-4px)] z-30 max-h-[min(60vh,420px)] overflow-y-auto p-1.5"
          >
            <p className="px-2 pb-1 pt-1 text-[12px] font-medium text-faint">Click to add to the search</p>
            <ul>
              {OPERATORS.map((o) => (
                <li key={o.example}>
                  <button
                    type="button"
                    onClick={() => {
                      setHelp(false);
                      setQuery(insertOperator(q, o.example));
                    }}
                    className="flex w-full items-baseline gap-3 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-hover pointer-coarse:py-2.5"
                  >
                    <code className="shrink-0 font-mono text-[12px] text-accent-ink" translate="no">
                      {o.example}
                    </code>
                    <span className="min-w-0 truncate text-[12px] text-muted">{o.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {showHistory && !help && (
          <div
            // Keep focus in the field while a pointer picks an entry (Safari does not focus buttons).
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest("button")) e.preventDefault();
            }}
            className="mt-2 rounded-md border border-border bg-raised p-1"
          >
            <div className="flex items-center justify-between px-2 pb-0.5 pt-0.5">
              <span className="text-[12px] font-medium text-faint" id={`${hintId}-recent`}>
                Recent searches
              </span>
              <button
                type="button"
                onClick={() => {
                  setHistory(clearHistory(vault));
                  focusInput();
                }}
                className="rounded px-1.5 py-0.5 text-[12px] text-faint transition-colors hover:bg-hover hover:text-fg pointer-coarse:py-2"
              >
                Clear
              </button>
            </div>
            <ul aria-labelledby={`${hintId}-recent`}>
              {history.map((h) => (
                <li key={h} className="group flex items-center">
                  <button
                    type="button"
                    onClick={() => setQuery(h)}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-muted transition-colors hover:bg-hover hover:text-fg pointer-coarse:py-2.5"
                  >
                    <History aria-hidden="true" className="size-3.5 shrink-0 stroke-[1.5] text-faint" />
                    <span className="truncate" translate="no">
                      {h}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove “${h}” from recent searches`}
                    onClick={() => {
                      setHistory(removeHistory(vault, h));
                      focusInput();
                    }}
                    className={CLEAR_BUTTON}
                  >
                    <X aria-hidden="true" className="size-3.5 stroke-[1.5]" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <p role="status" className="sr-only">
        {announcement}
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-6">
        {status === "loading" && !result && (
          <div className="space-y-4 px-2 py-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="space-y-2">
                <Bar w="40%" h={12} />
                <Bar w="92%" h={10} />
              </div>
            ))}
          </div>
        )}
        {status === "error" && (
          <div className="px-2 py-2 text-[13px] text-muted">
            <p>Search failed. Check your connection.</p>
            <button
              type="button"
              className="mt-2 font-medium text-accent-ink hover:underline"
              onClick={() => {
                setStatus("loading");
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </button>
          </div>
        )}
        {q.trim() && (result || status === "loading") && (
          <div className="flex items-center justify-between gap-2 px-2 pb-2">
            <p className="min-w-0 truncate text-[12px] text-faint tabular">{summary}</p>
            <label className="flex shrink-0 items-center gap-1.5 text-[12px] text-faint">
              <span>Sort</span>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as SearchSort)}
                className="h-7 rounded-md border border-border bg-sheet px-1.5 text-[12px] text-fg outline-none transition-colors hover:border-control focus-visible:outline-2 focus-visible:outline-[var(--focus)] pointer-coarse:h-10 pointer-coarse:text-[16px]"
              >
                {SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {suggestion && (
          <p className="px-2 pb-2 text-[13px] text-muted">
            Did you mean{" "}
            <button
              type="button"
              onClick={() => setQuery(suggestion)}
              className="font-medium text-accent-ink underline decoration-accent-line/40 underline-offset-2 hover:decoration-accent-line"
              translate="no"
            >
              {suggestion}
            </button>
            ?
          </p>
        )}
        {result?.fuzzy && count > 0 && <p className="px-2 pb-2 text-[12px] italic text-faint">Showing close matches</p>}
        <ul ref={listRef} onKeyDown={onListKey}>
          {result?.hits.map((h) => (
            <li key={h.id} className="border-b border-rule last:border-b-0">
              <button
                type="button"
                data-hit
                onClick={(e) => {
                  remember();
                  // The engine's own marks too: a stemmed or typo-tolerant hit has no literal query word.
                  queueJump(h.id, [...result.terms, ...markedWords(h.snippets)]);
                  actions.open(h.id, e.ctrlKey || e.metaKey ? "tab" : "current");
                }}
                className="block w-full rounded-md px-2 py-2.5 text-left transition-colors hover:bg-hover"
              >
                <span className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-fg" translate="no">
                    {h.name}
                  </span>
                  {h.matchCount > 0 && (
                    <span className="tabular shrink-0 rounded-sm bg-mark-soft px-1 text-[11px] font-medium leading-4 text-mark-ink">
                      {nf.format(h.matchCount)}
                      <span className="sr-only"> {h.matchCount === 1 ? "match" : "matches"}</span>
                    </span>
                  )}
                </span>
                {h.path.includes("/") && (
                  <span className="block truncate text-[12px] text-faint" translate="no">
                    {h.path.slice(0, h.path.lastIndexOf("/"))}
                  </span>
                )}
                {/* Tag and other operator-only queries come back without a snippet. */}
                {h.snippets.map((s, i) => (
                  <Snippet key={i} text={s} />
                ))}
              </button>
            </li>
          ))}
        </ul>
        {result?.hasMore && (
          <div className="px-2 pt-3">
            <button
              type="button"
              onClick={() => void loadMore()}
              disabled={more === "loading"}
              className="h-8 w-full rounded-md border border-border text-[13px] font-medium text-muted transition-colors hover:border-control hover:text-fg disabled:opacity-60 pointer-coarse:h-11"
            >
              {more === "loading" ? "Loading…" : more === "error" ? "Couldn’t load more. Try again" : "Load more"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function Code({ children }: { children: string }) {
  return (
    <kbd className="kbd" translate="no">
      {children}
    </kbd>
  );
}
