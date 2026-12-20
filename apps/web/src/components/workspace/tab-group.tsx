"use client";

import { ConflictBanner } from "./conflict/conflict-dialog"; // conflict-diff
import {
  ViewTransition,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { ArrowLeft, ArrowRight, BookOpen, ChevronRight, EllipsisVertical, GitFork, PanelRight, Pencil, Plus, StretchHorizontal, X } from "lucide-react";
import {
  currentView,
  sameItems,
  sameNoteMeta,
  shallowEqual,
  useWorkspaceActions,
  useWorkspaceSelector,
  type CachedNote,
  type View,
  type Tab,
  type WorkspaceValue,
} from "./store";
import { Editor } from "./editor";
/* collab-editor: who else is on the note */
import { Presence } from "./collab/presence";
/* end collab-editor */
import { Reader } from "./reader";
import { setFocusPrefs, useFocusPrefs } from "./focus/focus-prefs";
import { GraphView } from "./graph-view";
import { Bar, IconButton, Menu, Shortcut, nf, useMenu, type MenuItem } from "./ui";
import type { TreeNote } from "./api";
import { dirname, splitFrontmatter } from "@nexus/core/markdown";
import { openShare } from "./share-dialog"; // vaults-ui
import { openHistory } from "./history/history-dialog"; // graph-history
import { emptyCanvas, serializeCanvas } from "@/lib/canvas";
import { api } from "./api";
/* templates-properties */
import { Properties } from "./properties";
import { hideFrontmatter } from "./properties-extension";
import { useTemplatePrefs } from "./templates-settings";
/* end templates-properties */
// --- canvas track: .canvas notes open in the canvas view ---
import { isCanvasPath } from "@/lib/canvas";
import { CanvasView } from "./canvas/canvas-view";

/** True when the note `id` is a .canvas file (the tree knows the path before the note loads). */
function isCanvasNote(w: WorkspaceValue, id: string) {
  return isCanvasPath(w.notes[id]?.path ?? w.tree.notes.find((n) => n.id === id)?.path ?? "");
}
// --- end canvas track ---
/* attachments-ui */
import { AttachmentView } from "./attachments/attachment-view";
/* end attachments-ui */

const PHONE = "(max-width: 767px)";
const TAB_DRAG_MIME = "application/x-nexus-tab";
const subscribePhone = (cb: () => void) => {
  const m = window.matchMedia(PHONE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

/** Focus an element once it exists (checked each frame, for up to half a second). */
function focusWhenReady(find: () => HTMLElement | null | undefined, tries = 30) {
  requestAnimationFrame(() => {
    const el = find();
    if (el?.isConnected) el.focus();
    else if (tries > 0) focusWhenReady(find, tries - 1);
  });
}

/** A view's title. Reads names only, so selecting it does not follow note text. */
function viewTitle(w: WorkspaceValue, v: View) {
  /* attachments-ui */ if (v.type === "attachment") return v.path.slice(v.path.lastIndexOf("/") + 1);
  return v.type === "graph" ? "Graph view" : v.type === "empty" ? "New tab" : (w.notes[v.id]?.name ?? w.tree.notes.find((n) => n.id === v.id)?.name ?? "Loading…");
}

/* ------------------------------------------------------------------ */
/* Tab bar                                                             */
/* ------------------------------------------------------------------ */

function TabBar({ gi, panelId, last }: { gi: number; panelId: string; last: boolean }) {
  const actions = useWorkspaceActions();
  const { layout, drawer, rightOpen } = useWorkspaceSelector(
    (w) => ({ layout: w.layout, drawer: w.drawer, rightOpen: w.prefs.rightOpen }),
    shallowEqual,
  );
  const g = layout.groups[gi];
  const titles = useWorkspaceSelector((w) => (w.layout.groups[gi]?.tabs ?? []).map((t) => viewTitle(w, currentView(t))), sameItems);
  const listRef = useRef<HTMLDivElement>(null);
  const menu = useMenu();
  const [menuTab, setMenuTab] = useState(0);
  const [dragging, setDragging] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  // Wait until the tab is the selected one: view transitions can hold the commit for a few frames.
  const focusTab = (i: number, key = g.key) =>
    focusWhenReady(() => {
      const el = document.getElementById(`tab-${key}-${i}`);
      return el?.getAttribute("aria-selected") === "true" ? el : null;
    });

  /** Close a tab and keep keyboard focus on a tab that still exists. */
  const closeAndRefocus = (i: number) => {
    const remaining = g.tabs.length - 1;
    const other = layout.groups.find((_, k) => k !== gi);
    actions.closeTab(gi, i);
    // The next tab, else the previous one (APG); then the other pane; then the empty view.
    if (remaining > 0) focusTab(i < g.active ? g.active - 1 : Math.min(g.active, remaining - 1));
    else if (other) focusTab(other.active, other.key);
    else focusWhenReady(() => document.getElementById(panelId)?.querySelector<HTMLElement>("[data-empty-view] button"));
  };

  const onKeyDown = (e: KeyboardEvent, i: number) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const n = (i + (e.key === "ArrowRight" ? 1 : -1) + g.tabs.length) % g.tabs.length;
      actions.activate(gi, n);
      focusTab(n);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const n = e.key === "Home" ? 0 : g.tabs.length - 1;
      actions.activate(gi, n);
      focusTab(n);
    } else if (e.key === "Delete") {
      e.preventDefault();
      closeAndRefocus(i);
    } else if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
      e.preventDefault();
      setMenuTab(i);
      menu.openBelow(e.currentTarget);
    }
  };

  const items: MenuItem[] = [
    { label: "Close tab", shortcut: "Alt+W", onSelect: () => closeAndRefocus(menuTab) },
    { label: "Close other tabs", onSelect: () => actions.closeOthers(gi, menuTab), disabled: g.tabs.length < 2 },
    ...(g.tabs[menuTab]?.preview ? [{ label: "Keep tab open", onSelect: () => actions.keepTab(gi, menuTab) }] : []),
    "separator",
    { label: "Move tab left", onSelect: () => actions.moveTab(gi, menuTab, gi, menuTab - 1), disabled: menuTab === 0 },
    { label: "Move tab right", onSelect: () => actions.moveTab(gi, menuTab, gi, menuTab + 1), disabled: menuTab >= g.tabs.length - 1 },
    ...layout.groups.length > 1
      ? [
          {
            label: "Move to other pane",
            onSelect: () => actions.moveTab(gi, menuTab, gi === 0 ? 1 : 0, layout.groups[gi === 0 ? 1 : 0].tabs.length),
          },
        ]
      : [],
    "separator",
    { label: "Open to the right", onSelect: () => actions.splitTab(gi, menuTab) },
  ];

  const dropGap = (e: DragEvent<HTMLDivElement>) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-tab-index]");
    if (!el || !e.currentTarget.contains(el)) return g.tabs.length;
    const i = Number(el.dataset.tabIndex);
    const r = el.getBoundingClientRect();
    return e.clientX < r.left + r.width / 2 ? i : i + 1;
  };
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes(TAB_DRAG_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const gap = dropGap(e);
    setDropIndex((prev) => (prev === gap ? prev : gap));
  };
  const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropIndex(null);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    const raw = e.dataTransfer.getData(TAB_DRAG_MIME);
    if (!raw) return;
    e.preventDefault();
    setDragging(null);
    setDropIndex(null);
    let source: { group: number; tab: number };
    try {
      source = JSON.parse(raw) as { group: number; tab: number };
    } catch {
      return;
    }
    const gap = dropGap(e);
    const toIndex = source.group === gi ? (gap > source.tab ? gap - 1 : gap) : gap;
    actions.moveTab(source.group, source.tab, gi, toIndex);
  };
  const onTabDragStart = (e: DragEvent<HTMLButtonElement>, i: number) => {
    setDragging(i);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData(TAB_DRAG_MIME, JSON.stringify({ group: gi, tab: i }));
  };
  const onTabDragEnd = () => {
    setDragging(null);
    setDropIndex(null);
  };

  // An active tab past the edge of an overflowing strip scrolls into view (only the strip moves).
  const activeKey = g.tabs[g.active]?.key;
  useEffect(() => {
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>(`[data-tab-key="${CSS.escape(activeKey ?? "")}"]`);
    if (!list || !el || list.scrollWidth <= list.clientWidth) return;
    const box = list.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const delta = r.left < box.left ? r.left - box.left : r.right > box.right ? r.right - box.right : 0;
    if (!delta) return;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    list.scrollBy({ left: delta, behavior: smooth ? "smooth" : "auto" });
  }, [activeKey, g.tabs.length]);

  return (
    <div className="hidden h-10 shrink-0 items-stretch border-b border-border pr-1.5 md:flex pointer-coarse:h-12">
      {/* A ruled strip: tabs split by hairlines; the selected one is ink with the 1px accent line under its label. */}
      <div
        ref={listRef}
        role="tablist"
        aria-label={layout.groups.length > 1 ? `Tabs, group ${gi + 1}` : "Tabs"}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className="flex min-w-0 items-stretch overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {g.tabs.map((t: Tab, i) => {
          const selected = i === g.active;
          const v = currentView(t);
          return (
            <div
              key={t.key}
              data-tab-key={t.key}
              data-tab-index={i}
              className={`group relative flex shrink-0 items-stretch border-r border-border ${dragging === i ? "opacity-40" : ""}`}
            >
              {dropIndex === i && <span aria-hidden="true" className="pointer-events-none absolute -left-px bottom-0 top-0 z-30 w-0.5 bg-accent-line" />}
              <button
                id={`tab-${g.key}-${i}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={panelId}
                tabIndex={selected ? 0 : -1}
                draggable
                title={t.preview ? "Preview tab: opening another note replaces it. Double-click to keep it open." : undefined}
                onDragStart={(e) => onTabDragStart(e, i)}
                onDragEnd={onTabDragEnd}
                onDoubleClick={() => t.preview && actions.keepTab(gi, i)}
                onClick={() => actions.activate(gi, i)}
                onAuxClick={(e) => e.button === 1 && actions.closeTab(gi, i)}
                onKeyDown={(e) => onKeyDown(e, i)}
                onContextMenu={(e) => {
                  setMenuTab(i);
                  menu.openAt(e);
                }}
                className={`relative flex max-w-60 items-center gap-2 pl-4 pr-9 text-[13px] outline-offset-[-3px] transition-colors pointer-coarse:pr-11 ${
                  selected ? (layout.focus === gi ? "font-medium text-fg" : "text-fg") : "text-faint hover:bg-hover hover:text-muted"
                }`}
              >
                {v.type === "graph" && <GitFork aria-hidden="true" className="size-3.5 shrink-0 stroke-[1.5] text-faint" />}
                <span className={`relative min-w-0 truncate ${t.preview ? "italic" : ""}`} translate={v.type === "note" ? "no" : undefined}>
                  {titles[i]}
                </span>
                {/* The selection line sits on the strip's bottom hairline, as wide as the label. */}
                {selected && (
                  <span
                    aria-hidden="true"
                    className={`absolute bottom-[-1px] left-4 right-9 h-px pointer-coarse:right-11 ${layout.focus === gi ? "bg-accent-line" : "bg-control"}`}
                  />
                )}
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                title="Close tab"
                onClick={() => actions.closeTab(gi, i)}
                // 24px to see, 44px to touch: the ::after pad widens the hit area on coarse pointers.
                className={`absolute right-2 top-1/2 z-20 grid size-6 -translate-y-1/2 place-items-center rounded text-faint transition-opacity hover:bg-hover hover:text-fg pointer-coarse:right-2.5 pointer-coarse:opacity-100 pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 ${
                  selected ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                }`}
              >
                <X className="size-3.5 stroke-[1.5]" />
              </button>
            </div>
          );
        })}
        {dropIndex === g.tabs.length && g.tabs.length > 0 && (
          <span aria-hidden="true" className="pointer-events-none relative -ml-px w-0.5 shrink-0 bg-accent-line" />
        )}
      </div>
      <IconButton label="New tab" shortcut="Alt+T" className="mx-1 size-7 self-center pointer-coarse:size-11" onClick={() => actions.openView({ type: "empty" }, "tab")}>
        <Plus />
      </IconButton>
      <div className="flex-1" />
      {last && (
        <>
          {/* 768-1023px: the right sidebar is a drawer. */}
          <IconButton
            label={drawer === "right" ? "Hide right sidebar" : "Show right sidebar"}
            aria-expanded={drawer === "right"}
            aria-controls="right-sidebar"
            className="self-center lg:hidden"
            onClick={() => actions.showRight()}
          >
            <PanelRight />
          </IconButton>
          <IconButton
            label={rightOpen ? "Hide right sidebar" : "Show right sidebar"}
            className="hidden self-center lg:inline-flex"
            onClick={() => actions.showRight()}
          >
            <PanelRight />
          </IconButton>
        </>
      )}
      {menu.anchor && <Menu anchor={menu.anchor} label="Tab actions" items={items} onClose={menu.close} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* View header: back, forward, breadcrumb, mode, more options          */
/* ------------------------------------------------------------------ */

function ViewHeader({ gi, tab, view }: { gi: number; tab?: Tab; view: View }) {
  const actions = useWorkspaceActions();
  const w = useWorkspaceSelector((s) => ({ tree: s.tree, layout: s.layout, title: viewTitle(s, view) }), shallowEqual);
  const more = useMenu();
  const widthMenu = useMenu();
  const { noteWidth, fullWidth } = useFocusPrefs();
  const moreButton = useRef<HTMLButtonElement>(null);
  const [moving, setMoving] = useState(false);
  // Name and path only: the header does not follow the note's text.
  const note = useWorkspaceSelector((s) => (view.type === "note" ? s.notes[view.id] : undefined), sameNoteMeta);
  const canBack = !!tab && tab.index > 0;
  const canForward = !!tab && tab.index < tab.history.length - 1;
  // The tree has the path and name before the note body arrives, so the breadcrumb is final from the start.
  const known = view.type === "note" ? w.tree.notes.find((n) => n.id === view.id) : undefined;
  const path = note?.path ?? known?.path ?? (view.type === "attachment" ? view.path : undefined) /* attachments-ui */;
  const folders = path ? dirname(path).split("/").filter(Boolean) : [];
  const current = view.type !== "note" || note || known ? w.title : "";
  const canvas = !!path && isCanvasPath(path); // canvas track: no reading/editing toggle, path keeps its extension

  /** Destination folders for "Move to…": the vault root, then every folder. */
  const moveItems = (n: { id: string; path: string }): MenuItem[] => {
    const here = dirname(n.path);
    const all = [...w.tree.folders].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return [{ path: "", label: "Vault root" }, ...all.map((f) => ({ path: f, label: f }))].map((f) => ({
      label: f.label,
      checked: f.path === here,
      disabled: f.path === here,
      onSelect: () => actions.moveNote(n.id, f.path),
    }));
  };

  const go = (delta: -1 | 1) => {
    actions.focusGroup(gi);
    if (delta === -1) actions.back();
    else actions.forward();
  };

  const items: MenuItem[] = note
    ? [
        { label: "Open in new tab", onSelect: () => actions.open(note.id, "tab") },
        { label: "Open to the right", onSelect: () => actions.open(note.id, "split") },
        "separator",
        { label: "Rename…", onSelect: () => actions.renameNote(note) },
        {
          label: "Move to…",
          // A second menu at the same button: pick the destination folder.
          onSelect: () => {
            setMoving(true);
            if (moreButton.current) more.openBelow(moreButton.current);
          },
        },
        { label: "Reveal in file explorer", onSelect: () => actions.reveal(note.path) },
        { label: "Copy path", onSelect: () => navigator.clipboard?.writeText(canvas ? note.path : `${note.path}.md`).then(() => actions.notify("Path copied")) },
        { label: "Share…", onSelect: () => openShare(note) }, // vaults-ui
        ...(canvas ? [] : [{ label: "Version history…", onSelect: () => openHistory(note) }]), // graph-history
        "separator",
        { label: canvas ? "Delete canvas" : "Delete note", danger: true, onSelect: () => actions.deleteNote(note) },
      ]
    : [{ label: "Close tab", onSelect: () => actions.closeTab(gi, w.layout.groups[gi].active) }];

  return (
    <div className="hidden h-11 shrink-0 items-center gap-0.5 px-2 md:flex">
      <IconButton label="Navigate back" shortcut="Ctrl+Alt+←" disabled={!canBack} onClick={() => go(-1)}>
        <ArrowLeft />
      </IconButton>
      <IconButton label="Navigate forward" shortcut="Ctrl+Alt+→" disabled={!canForward} onClick={() => go(1)}>
        <ArrowRight />
      </IconButton>
      <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 px-2">
        <ol className="flex min-w-0 items-center gap-0.5 text-[13px]">
          {folders.map((f, i) => (
            <li key={i} className="flex min-w-0 items-center gap-1">
              <button
                type="button"
                onClick={() => actions.reveal(`${folders.slice(0, i + 1).join("/")}/x`)}
                translate="no"
                className="truncate rounded px-1.5 py-0.5 text-faint transition-colors hover:bg-hover hover:text-fg"
              >
                {f}
              </button>
              <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 stroke-[1.5] text-faint" />
            </li>
          ))}
          <li className="min-w-0 truncate px-1.5 font-medium text-fg" aria-current="page" translate={view.type === "note" ? "no" : undefined}>
            {current}
          </li>
        </ol>
      </nav>
      {/* collab-editor */}
      {view.type === "note" && !canvas && <Presence noteId={view.id} />}
      {/* end collab-editor */}
      {view.type === "note" && !canvas && (
        <>
          <IconButton label="Note width" aria-haspopup="menu" aria-expanded={!!widthMenu.anchor} onClick={(e) => widthMenu.openBelow(e.currentTarget)}>
            <StretchHorizontal />
          </IconButton>
          {widthMenu.anchor && (
            <Menu anchor={widthMenu.anchor} label="Note width" onClose={widthMenu.close} items={[
              ...[
                { label: "Standard", width: 46 },
                { label: "Wide", width: 64 },
                { label: "Extra wide", width: 80 },
              ].map(({ label, width }) => ({ label, checked: !fullWidth && noteWidth === width, onSelect: () => setFocusPrefs({ noteWidth: width, fullWidth: false }) })),
              { label: "Full width", checked: fullWidth, onSelect: () => setFocusPrefs({ fullWidth: true }) },
              ...(!fullWidth && ![46, 64, 80].includes(noteWidth) ? [{ label: `Custom (${noteWidth} rem)`, checked: true, onSelect: () => {} }] : []),
            ]} />
          )}
        </>
      )}
      {view.type === "note" && !canvas && (
        <IconButton
          label={view.mode === "edit" ? "Switch to reading view" : "Switch to editing view"}
          shortcut="Mod+E"
          onClick={() => {
            actions.focusGroup(gi);
            actions.setMode();
          }}
        >
          {view.mode === "edit" ? <BookOpen /> : <Pencil />}
        </IconButton>
      )}
      <IconButton
        ref={moreButton}
        label="More options"
        aria-haspopup="menu"
        aria-expanded={!!more.anchor}
        onClick={(e) => {
          setMoving(false);
          more.openBelow(e.currentTarget);
        }}
      >
        <EllipsisVertical />
      </IconButton>
      {more.anchor && (
        <Menu
          anchor={more.anchor}
          label={moving && note ? `Move ${note.name} to` : "More options"}
          items={moving && note ? moveItems(note) : items}
          onClose={more.close}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

const TITLE_CLASS =
  "display block w-full resize-none overflow-hidden rounded-md bg-transparent text-[30px] leading-[36px] text-fg [overflow-wrap:anywhere] [field-sizing:content] focus-visible:outline-2 focus-visible:outline-offset-4 md:text-[40px] md:leading-[46px]";

/**
 * The note's name as an editable title. Wraps instead of clipping; Enter or
 * blur renames (and rewrites links), Escape cancels.
 */
function InlineTitle({
  id,
  name,
  path,
  inputRef,
  onDone,
}: {
  id: string;
  name: string;
  path: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onDone: () => void;
}) {
  const actions = useWorkspaceActions();
  const [value, setValue] = useState(name);
  const cancelling = useRef(false);
  const folder = dirname(path);

  // Height fallback for browsers without field-sizing: grow with the wrapped text.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el || CSS.supports("field-sizing", "content")) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (el.parentElement) ro.observe(el.parentElement);
    return () => ro.disconnect();
  }, [value, inputRef]);

  const commit = () => {
    if (cancelling.current) return;
    const clean = value.trim().replace(/[\\/]/g, "-");
    if (!clean || clean === name) return setValue(name);
    void actions.renameNote({ id, path }, folder ? `${folder}/${clean}` : clean).then((ok) => {
      if (!ok) setValue(name);
    });
  };
  return (
    <h1 className="mb-3">
      <textarea
        ref={inputRef}
        rows={1}
        value={value}
        // A title is one line: pasted line breaks become spaces.
        onChange={(e) => setValue(e.target.value.replace(/\s*[\r\n]+\s*/g, " "))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
            onDone();
          } else if (e.key === "Escape") {
            // blur() fires focusout synchronously; the flag stops that commit.
            cancelling.current = true;
            setValue(name);
            e.currentTarget.blur();
            cancelling.current = false;
          }
        }}
        aria-label="Note title"
        spellCheck={false}
        className={TITLE_CLASS}
      />
    </h1>
  );
}

/* templates-properties */
const HIDE_FRONTMATTER = [hideFrontmatter];
/* end templates-properties */

/** In edit mode the editor owns the text, so the host ignores published text; the reader shows it. */
const sameForMode = (mode: "edit" | "read") => (a: CachedNote | undefined, b: CachedNote | undefined) =>
  a === b || (sameNoteMeta(a, b) && a!.rev === b!.rev && (mode === "edit" || a!.content === b!.content));

function NoteView({ id, mode, gi, focused, onClose }: { id: string; mode: "edit" | "read"; gi: number; focused: boolean; onClose: () => void }) {
  const { noteWidth, fullWidth } = useFocusPrefs();
  const actions = useWorkspaceActions();
  const note = useWorkspaceSelector((s) => s.notes[id], sameForMode(mode));
  const w = useWorkspaceSelector(
    (s) => ({
      error: s.noteErrors[id],
      known: s.tree.notes.find((n) => n.id === id)?.name,
      handle: s.editorFor(gi),
      exists: s.exists,
      noteNames: s.noteNames,
      tagNames: s.tagNames,
      liveContent: s.liveContent,
      focusTick: s.focusTick,
    }),
    shallowEqual,
  );
  const error = w.error;
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const handle = w.handle;
  const [creatingCanvas, setCreatingCanvas] = useState(false);
  const activeNote = useRef(true);
  const idRef = useRef(id);
  const modeRef = useRef(mode);
  useLayoutEffect(() => {
    idRef.current = id;
    modeRef.current = mode;
  }, [id, mode]);
  useEffect(() => {
    activeNote.current = true;
    return () => { activeNote.current = false; };
  }, [id]);

  const insertCanvas = async () => {
    if (!note || creatingCanvas) return;
    setCreatingCanvas(true);
    const originalEditor = handle.current;
    let created: Awaited<ReturnType<typeof api.create>> | null = null;
    try {
      const folder = dirname(note.path);
      const name = `${note.name.replace(/[\[\]|#]/g, "-")} - Diagram.canvas`;
      created = await api.create(folder ? `${folder}/${name}` : name, serializeCanvas(emptyCanvas()));
      await actions.refreshTree();
      if (!activeNote.current || idRef.current !== id || modeRef.current !== mode || (mode === "edit" && handle.current !== originalEditor)) {
        actions.notify(`Created “${created.name}”. Open it from the file explorer.`);
        return;
      }
      const current = w.liveContent(id);
      const editor = handle.current;
      // Metadata is only recognized at the start of a note. A hidden frontmatter block can
      // leave the editor's cursor at offset zero, so never insert the embed before or inside it.
      const at = mode === "edit" && editor ? Math.max(editor.cursor(), splitFrontmatter(current).offset) : current.length;
      const before = current.slice(0, at);
      const after = current.slice(at);
      const insert = `${before && !before.endsWith("\n\n") ? before.endsWith("\n") ? "\n" : "\n\n" : ""}![[${created.path}]]\n${after && !after.startsWith("\n") ? "\n" : ""}`;
      if (mode === "edit" && editor) editor.apply({ from: at, to: at, insert }, at + insert.length);
      else actions.onChange(id, before + insert + after);
      actions.notify(`Created “${created.name}”`);
    } catch {
      actions.notify(created ? `Created “${created.name}”, but couldn’t add it to the note. Find it in the file explorer.` : "Couldn’t create the diagram. Try again.", { tone: "error" });
    } finally {
      setCreatingCanvas(false);
    }
  };
  const ready = !!note;
  const { peekFocusRequest, clearFocusRequest } = actions;
  /* templates-properties */
  const showProperties = useTemplatePrefs().showProperties;
  const formFrontmatter = showProperties !== "source";
  /* end templates-properties */

  // Focus the note once it has mounted, when the open asked for it (quick switcher, new note, drawer).
  // Wait a frame: a freshly mounted editor can be recreated within the same commit.
  useEffect(() => {
    if (!ready || !focused || !peekFocusRequest(id)) return;
    const raf = requestAnimationFrame(() => {
      const target = peekFocusRequest(id);
      clearFocusRequest(id);
      if (target === "title" || (target && mode === "read")) {
        titleRef.current?.focus();
        if (target === "title") titleRef.current?.select();
      } else if (target) handle.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [id, mode, ready, focused, handle, peekFocusRequest, clearFocusRequest, note?.rev, w.focusTick]);

  if (error && !note) {
    const gone = error.status === 404;
    const offline = error.status === 0;
    const known = w.known;
    return (
      <div className="mx-auto max-w-[42rem] px-6 py-10 md:px-10">
        <h1 className="sr-only">{known ?? "Note"}</h1>
        <p className="text-muted">
          {gone
            ? "This note no longer exists. It was deleted or moved, maybe on another device."
            : offline
              ? error.message
              : "Couldn’t load this note. Try again in a moment."}
        </p>
        <button
          type="button"
          className="mt-3 font-medium text-accent-ink hover:underline"
          onClick={gone ? onClose : () => actions.loadNote(id)}
        >
          {gone ? "Close tab" : "Try again"}
        </button>
      </div>
    );
  }
  if (!note) return <NoteSkeleton />;
  return (
    <div className="mx-auto w-full px-5 pb-16 pt-6 md:px-12 md:pt-12" style={{ maxWidth: fullWidth ? "none" : `${noteWidth}rem` }}>
      <InlineTitle
        key={note.name}
        id={note.id}
        name={note.name}
        path={note.path}
        inputRef={titleRef}
        onDone={() => (mode === "edit" ? handle.current?.focus() : undefined)}
      />
      <NoteMeta path={note.path} createdAt={note.createdAt} />
      <ConflictBanner noteId={note.id} /> {/* conflict-diff */}
      {/* templates-properties */}
      {showProperties === "visible" && <Properties id={note.id} gi={gi} mode={mode} />}
      <button type="button" onClick={() => void insertCanvas()} disabled={creatingCanvas} className="mb-3 rounded-md px-2 py-1 text-[13px] text-muted hover:bg-hover hover:text-fg disabled:opacity-50">
        {creatingCanvas ? "Creating diagram…" : "+ Insert diagram"}
      </button>
      {/* end templates-properties */}
      {mode === "edit" ? (
        <Editor
          // A new rev means the server text replaced what this editor showed: remount with it.
          // templates-properties: switching how frontmatter shows remounts it too.
          key={`${note.id}:${note.rev}:${formFrontmatter ? "form" : "source"}`}
          extensions={formFrontmatter ? HIDE_FRONTMATTER : undefined}
          label={`${note.name}, note text`}
          initial={w.liveContent(note.id)}
          onChange={(c) => actions.onChange(note.id, c)}
          noteNames={w.noteNames}
          tagNames={w.tagNames}
          exists={w.exists}
          notePath={note.path} /* attachments-ui */
          noteId={note.id} /* collab-editor */
          onOpenLink={(t, nt) => actions.openLink(t, nt)}
          onOpenTag={actions.openTag}
          handleRef={handle}
        />
      ) : (
        <Reader
          noteId={note.id}
          content={note.content}
          exists={w.exists}
          onOpenLink={actions.openLink}
          onOpenTag={actions.openTag}
          onToggleTask={(c) => actions.onChange(note.id, c)}
          hideFrontmatter={formFrontmatter}
        />
      )}
    </div>
  );
}

const createdFmt = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" });

/** One quiet line under the title: where the note lives (phones have no breadcrumb) and when it began. */
function NoteMeta({ path, createdAt }: { path: string; createdAt: string }) {
  const folder = dirname(path);
  const date = new Date(createdAt);
  return (
    <p className="mb-8 flex flex-wrap items-center gap-x-2 text-[13px] leading-5 text-faint">
      <span className="md:hidden" translate="no">
        {folder || "Vault root"}
      </span>
      <span aria-hidden="true" className="h-3 w-px bg-border md:hidden" />
      {!Number.isNaN(+date) && (
        <span className="tabular">
          Created <time dateTime={createdAt}>{createdFmt.format(date)}</time>
        </span>
      )}
    </p>
  );
}

/** Placeholder laid out like NoteView: same padding, a title line and 28px text lines, so nothing moves when the note arrives. */
function NoteSkeleton({ label = "Loading note…" }: { label?: string }) {
  const { noteWidth, fullWidth } = useFocusPrefs();
  return (
    <div className="mx-auto w-full px-5 pb-16 pt-6 md:px-12 md:pt-12" style={{ maxWidth: fullWidth ? "none" : `${noteWidth}rem` }} role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="mb-3 flex h-9 items-center md:h-[46px]">
        <Bar w="45%" h={30} />
      </div>
      <div className="mb-8 flex h-5 items-center">
        <Bar w={120} h={10} />
      </div>
      {["100%", "92%", "96%", "76%"].map((width, i) => (
        <div key={i} className="flex h-7 items-center">
          <Bar w={width} h={12} />
        </div>
      ))}
    </div>
  );
}

const dayFmt = new Intl.DateTimeFormat("en", { day: "numeric", month: "short" });

/**
 * The vault drawn as a blueprint: one hairline bar per note, grouped by top-level folder, the bar's
 * height set by how recently the note changed (the newest is tallest). The most recently edited
 * note is the one blue data point. It is a picture of real data, so it carries a text equivalent.
 */
function VaultPlan({ notes }: { notes: TreeNote[] }) {
  const groups = useMemo(() => {
    const byFolder = new Map<string, TreeNote[]>();
    for (const n of notes) {
      const i = n.path.indexOf("/");
      const top = i < 0 ? "Vault root" : n.path.slice(0, i);
      byFolder.set(top, [...(byFolder.get(top) ?? []), n]);
    }
    return [...byFolder.entries()].sort(([a], [b]) => (a === "Vault root" ? 1 : b === "Vault root" ? -1 : a.localeCompare(b)));
  }, [notes]);
  const order = useMemo(() => {
    const ranked = [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return new Map(ranked.map((n, i) => [n.id, i]));
  }, [notes]);
  if (!notes.length) return null;
  const newest = [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const H = 88;
  const height = (n: TreeNote) => {
    const r = order.get(n.id) ?? 0;
    return Math.round(12 + (H - 20) * (1 - r / Math.max(1, notes.length - 1)));
  };
  const summary = groups.map(([name, list]) => `${name} ${list.length}`).join(", ");
  return (
    <figure>
      <h2 className="text-[13px] font-medium leading-5 text-faint">Vault plan</h2>
      <div role="img" aria-label={`Notes by folder: ${summary}. Latest edit: ${newest.name}.`} className="mt-4 flex flex-wrap gap-x-5 gap-y-6 border-t border-border pt-6">
        {groups.map(([name, list]) => (
          <div key={name} className="min-w-14 flex-1" style={{ flexGrow: list.length + 2 }}>
            <div className="flex items-end gap-[7px] border-b border-control" style={{ height: H }}>
              {list.map((n) => {
                const latest = n.id === newest.id;
                return (
                  <span key={n.id} className="relative block w-0.5" style={{ height: height(n) }}>
                    <span className={`absolute inset-0 ${latest ? "bg-accent" : "bg-control"}`} />
                    {latest && <span className="absolute -left-[3px] -top-[11px] size-2 rounded-full bg-accent" />}
                  </span>
                );
              })}
            </div>
            <p className="mt-2 truncate text-[12px] leading-4 text-faint" translate="no">
              {name} <span className="tabular">{nf.format(list.length)}</span>
            </p>
          </div>
        ))}
      </div>
      <figcaption className="mt-4 text-[12px] leading-4 text-faint">
        One line per note, taller when edited more recently. Latest edit:{" "}
        <span className="text-muted" translate="no">
          {newest.name}
        </span>
        , {dayFmt.format(new Date(newest.updatedAt))}.
      </figcaption>
    </figure>
  );
}

function EmptyView({ gi }: { gi: number }) {
  const actions = useWorkspaceActions();
  const w = useWorkspaceSelector(
    (s) => ({ g: s.layout.groups[gi], notes: s.tree.notes, folders: s.tree.folders.length, treeStatus: s.treeStatus }),
    shallowEqual,
  );
  const g = w.g;
  const noNotes = w.notes.length === 0;
  const today = new Date().toDateString();
  const editedToday = w.notes.filter((n) => new Date(n.updatedAt).toDateString() === today).length;
  const rows: [string, string, () => void][] = [
    ["Create new note", "Alt+N", () => actions.newNote("")],
    ["Go to file", "Mod+O", () => actions.setPalette("notes")],
    ["Open today’s daily note", "Mod+Shift+D", () => actions.dailyNote()],
    ["Open graph view", "Mod+G", () => actions.openView({ type: "graph" }, "tab")],
  ];
  const stats: [string, number][] = [
    ["Notes", w.notes.length],
    ["Folders", w.folders],
    ["Edited today", editedToday],
  ];
  const ready = w.treeStatus === "ready";
  return (
    <div className="@container px-5 py-8 md:px-12 md:py-12" data-empty-view>
      {/* Two-column header: the title on the left, what to do on the right. */}
      <div className="grid gap-3 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] @2xl:gap-12">
        <h1 className="display text-[30px] leading-[36px] md:text-[40px] md:leading-[46px]">No file is open</h1>
        <p className="text-[15px] leading-6 text-muted @2xl:pt-2">
          {noNotes && ready
            ? "This vault is empty. Write the first note, or import an Obsidian vault from Settings: your files stay plain markdown."
            : "Pick a note in the file explorer, jump to one by name, or start a new one."}
        </p>
      </div>

      {/* The vault in three figures, one container split by hairlines. */}
      <dl className="mt-10 grid grid-cols-3 rounded-lg border border-border">
        {stats.map(([label, value], i) => (
          <div key={label} className={`px-4 py-4 md:px-5 md:py-5 ${i ? "border-l border-border" : ""}`}>
            <dt className="text-[12px] font-medium leading-4 text-faint md:text-[13px]">{label}</dt>
            <dd className="display tabular mt-3 text-[28px] font-normal leading-8 md:text-[40px] md:leading-10">
              {ready ? nf.format(value) : <Bar w={48} h={28} className="my-1.5" />}
            </dd>
          </div>
        ))}
      </dl>

      <div className="mt-10 grid gap-10 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @2xl:gap-12">
        <section aria-labelledby="empty-start">
          <h2 id="empty-start" className="text-[13px] font-medium leading-5 text-faint">
            Start
          </h2>
          <ul className="mt-2 border-t border-border">
            {rows.map(([label, keys, run]) => (
              <li key={label} className="border-b border-rule">
                <button
                  type="button"
                  onClick={run}
                  className="group flex min-h-11 w-full items-center justify-between gap-4 rounded-md px-1 text-left text-[14px] text-fg outline-offset-[-2px] transition-colors hover:text-accent-ink"
                >
                  <span className="flex items-center gap-2.5">
                    <ChevronRight aria-hidden="true" className="size-4 stroke-[1.5] text-faint transition-[color,translate] group-hover:translate-x-0.5 group-hover:text-accent-ink" />
                    {label}
                  </span>
                  <span className="pointer-coarse:hidden">
                    <Shortcut keys={keys} />
                  </span>
                </button>
              </li>
            ))}
            {g?.tabs.length > 0 && (
              <li className="border-b border-rule">
                <button
                  type="button"
                  onClick={() => actions.closeTab(gi, g.active)}
                  className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-1 text-left text-[14px] text-muted outline-offset-[-2px] transition-colors hover:text-fg"
                >
                  <X aria-hidden="true" className="size-4 stroke-[1.5]" />
                  Close tab
                </button>
              </li>
            )}
          </ul>
        </section>
        <VaultPlan notes={w.notes} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Group                                                               */
/* ------------------------------------------------------------------ */

export function TabGroup({ gi }: { gi: number }) {
  const actions = useWorkspaceActions();
  const { layout, restoring } = useWorkspaceSelector((s) => ({ layout: s.layout, restoring: s.restoring }), shallowEqual);
  const g = layout.groups[gi];
  const tab = g?.tabs[g.active];
  const view: View = tab ? currentView(tab) : { type: "empty" };
  const title = useWorkspaceSelector((s) => viewTitle(s, view));
  const panelId = useId();
  const focused = layout.focus === gi;
  const last = gi === layout.groups.length - 1;
  // The pane is the transition boundary, so a note switch is clipped to the sheet.
  const viewKey = view.type === "note" ? `note:${view.id}` : view.type;
  const canvas = useWorkspaceSelector((s) => view.type === "note" && isCanvasNote(s, view.id)); // canvas track
  // Phones show one pane: the others are not rendered at all, so the screen has one title.
  const phone = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches, () => false);
  if (phone && layout.groups.length > 1 && !focused) return null;

  return (
    <section
      aria-label={layout.groups.length > 1 ? `Pane ${gi + 1}` : undefined}
      // Phones show one pane only.
      className={`${layout.groups.length > 1 && !focused ? "hidden md:flex" : "flex"} min-w-0 flex-1 flex-col`}
      onPointerDownCapture={() => !focused && actions.focusGroup(gi)}
      onFocusCapture={() => !focused && actions.focusGroup(gi)}
    >
      <TabBar gi={gi} panelId={panelId} last={last} />
      <div
        id={panelId}
        role="tabpanel"
        aria-label={title}
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-sheet"
      >
        <ViewHeader gi={gi} tab={tab} view={view} />
        <ViewTransition key={viewKey} enter="note-in" exit="note-out" default="none">
          <div className={`relative min-h-0 flex-1 overscroll-contain ${canvas ? "flex flex-col overflow-clip" : "overflow-y-auto"}`} data-scroll-root>
            {/* --- canvas track --- */}
            {view.type === "note" && canvas ? (
              <CanvasView id={view.id} focused={focused} onClose={() => actions.closeTab(gi, g.active)} />
            ) : /* --- end canvas track --- */ view.type === "note" ? (
              <NoteView
                id={view.id}
                mode={view.mode}
                gi={gi}
                focused={focused}
                onClose={() => actions.closeTab(gi, g.active)}
              />
            ) : view.type === "graph" ? (
              <GraphView />
            ) : view.type === "attachment" ? (
              /* attachments-ui */
              <AttachmentView path={view.path} onClose={() => actions.closeTab(gi, g.active)} />
            ) : restoring ? (
              <NoteSkeleton label="Opening your tabs…" />
            ) : (
              <EmptyView gi={gi} />
            )}
          </div>
        </ViewTransition>
      </div>
    </section>
  );
}
