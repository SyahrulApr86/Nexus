"use client";

import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { FileText, Plus, Send, Square, Trash2, X } from "lucide-react";
import { renderMarkdown } from "@/lib/markdown/render";
import { shallowEqual, useWorkspaceActions, useWorkspaceSelector } from "@/components/workspace/store";
import { AI_SETTINGS_EVENT, AiError, aiApi, streamChat, type ChatMessage, type ConversationSummary, type Proposal } from "./ai-api";
import { ProposalCard } from "./proposal-card";
import "./ai.css";

/*
 * The assistant panel (right sidebar). One conversation at a time, chosen from the vault's chats.
 * Replies stream in; tools the model used show as small lines; proposed changes show as diffs to
 * apply or discard. The open note is offered as context (removable chip). Bring your own key:
 * without one the panel only points to Settings → AI.
 */

type Live = { text: string; tools: { name: string; label: string }[]; proposals: Proposal[]; notices: string[]; error: string | null };
const EMPTY_LIVE: Live = { text: "", tools: [], proposals: [], notices: [], error: null };
const errorText = (e: unknown) => (e instanceof AiError ? e.message : "That didn’t work. Try again.");

export function AssistantPanel() {
  const id = useId();
  const actions = useWorkspaceActions();
  const { noteId, noteName, exists } = useWorkspaceSelector(
    (w) => ({ noteId: w.activeNote?.id ?? null, noteName: w.activeNote?.name ?? null, exists: w.exists }),
    shallowEqual,
  );
  const [ready, setReady] = useState<"loading" | "nokey" | "ok" | "error">("loading");
  const [setupError, setSetupError] = useState<string | null>(null);
  const [convos, setConvos] = useState<ConversationSummary[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  // The messages of one conversation; shown only while that conversation is the current one.
  const [thread, setThread] = useState<{ id: string; messages: ChatMessage[] } | null>(null);
  const messages = useMemo(() => (thread && thread.id === current ? thread.messages : []), [thread, current]);
  const setMessages = (fn: (ms: ChatMessage[]) => ChatMessage[]) => setThread((t) => (t ? { ...t, messages: fn(t.messages) } : t));
  const [input, setInput] = useState("");
  // The note the user took out of the context; the next note is offered again.
  const [excluded, setExcluded] = useState<string | null>(null);
  const withContext = excluded !== noteId;
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<Live | null>(null);
  const [pendingUser, setPendingUser] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  // A chat created by the turn now streaming: its messages come from the stream, then one reload.
  const streamingInto = useRef<string | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const { settings } = await aiApi.settings();
      setReady(settings?.hasKey && settings.model ? "ok" : "nokey");
    } catch (e) {
      setSetupError(errorText(e));
      setReady("error");
    }
  }, []);

  const loadConvos = useCallback(async () => {
    try {
      const list = await aiApi.conversations();
      setConvos(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    let live = true;
    aiApi.settings().then(
      ({ settings }) => live && setReady(settings?.hasKey && settings.model ? "ok" : "nokey"),
      (e: unknown) => {
        if (!live) return;
        setSetupError(errorText(e));
        setReady("error");
      },
    );
    aiApi.conversations().then(
      (list) => {
        if (!live) return;
        setConvos(list);
        if (list[0]) setCurrent((c) => c ?? list[0].id);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  // Settings may change while the panel is open (the dialog sits on top of it): recheck on focus.
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "visible") void loadSettings();
    };
    const changed = () => void loadSettings();
    window.addEventListener("focus", again);
    window.addEventListener(AI_SETTINGS_EVENT, changed);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener(AI_SETTINGS_EVENT, changed);
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [loadSettings]);

  useEffect(() => {
    if (!current || streamingInto.current === current) return;
    let liveReq = true;
    aiApi.conversation(current).then(
      (c) => {
        if (!liveReq) return;
        setThread({ id: c.id, messages: c.messages });
        setLoadError(null);
      },
      (e: unknown) => {
        if (!liveReq) return;
        if (e instanceof AiError && e.status === 404) {
          setCurrent(null);
          return;
        }
        setLoadError(errorText(e));
      },
    );
    return () => {
      liveReq = false;
    };
  }, [current]);

  // Keep the newest text in view while it streams, unless the user scrolled up.
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, live, pendingUser]);

  useEffect(() => () => abort.current?.abort(), []);

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    const ctl = new AbortController();
    abort.current = ctl;
    setBusy(true);
    setInput("");
    setPendingUser(text);
    setLive({ ...EMPTY_LIVE });
    setAnnounce("Sent. The assistant is replying.");
    stick.current = true;
    let convoId = current;
    try {
      await streamChat(
        { conversationId: current ?? undefined, message: text, contextNoteId: withContext && noteId ? noteId : undefined },
        {
          meta: (d) => {
            convoId = d.conversationId;
            if (!current) {
              streamingInto.current = d.conversationId;
              setCurrent(d.conversationId);
              setConvos((list) => [{ id: d.conversationId, title: d.title, updatedAt: new Date().toISOString() }, ...list.filter((c) => c.id !== d.conversationId)]);
            }
          },
          text: (delta) => setLive((l) => (l ? { ...l, text: l.text + delta } : l)),
          tool: (t) => setLive((l) => (l ? { ...l, tools: [...l.tools, t] } : l)),
          proposal: (p) => setLive((l) => (l ? { ...l, proposals: [...l.proposals, p] } : l)),
          notice: (m) => setLive((l) => (l ? { ...l, notices: [...l.notices, m] } : l)),
          error: (m) => setLive((l) => (l ? { ...l, error: m } : l)),
          done: () => {},
        },
        ctl.signal,
      );
      setAnnounce(ctl.signal.aborted ? "Stopped." : "The assistant replied.");
    } catch (e) {
      const msg = errorText(e);
      if (e instanceof AiError && e.code === "no_key") setReady("nokey");
      setLive((l) => ({ ...(l ?? EMPTY_LIVE), error: msg }));
      setAnnounce(msg);
      if (!convoId) setInput(text); // nothing was saved: give the text back
    } finally {
      setBusy(false);
      abort.current = null;
      streamingInto.current = null;
      if (convoId) {
        // The server has the turn now (also a stopped one): show its saved copy.
        try {
          const c = await aiApi.conversation(convoId);
          setThread({ id: c.id, messages: c.messages });
          setLive(null);
          setPendingUser(null);
        } catch {
          // keep the streamed copy on screen
        }
        void loadConvos();
      } else {
        setPendingUser(null);
      }
      textarea.current?.focus();
    }
  };

  const stop = () => abort.current?.abort();

  const newChat = () => {
    if (busy) return;
    setCurrent(null);
    setLive(null);
    setLoadError(null);
    textarea.current?.focus();
  };

  const remove = async () => {
    if (!current || busy) return;
    const was = current;
    try {
      await aiApi.deleteConversation(was);
      const list = convos.filter((c) => c.id !== was);
      setConvos(list);
      setCurrent(list[0]?.id ?? null);
      setAnnounce("Chat deleted.");
    } catch (e) {
      setAnnounce(errorText(e));
    }
  };

  const replaceProposal = (p: Proposal) => {
    setMessages((ms) => ms.map((m) => ({ ...m, proposals: m.proposals.map((x) => (x.id === p.id ? p : x)) })));
    setLive((l) => (l ? { ...l, proposals: l.proposals.map((x) => (x.id === p.id ? p : x)) } : l));
  };

  const apply = async (p: Proposal) => {
    try {
      // Like a rename: open edits are saved first, and open editors reload the changed note.
      const r = await actions.rewritingLinks(async () => ({ ...(await aiApi.proposal(p.id, "apply")), updatedLinks: 1 }));
      replaceProposal(r.proposal);
      setAnnounce(`Applied: ${p.path}`);
    } catch (e) {
      if (e instanceof AiError && e.code === "conflict") replaceProposal({ ...p, status: "conflict" });
      actions.notify(errorText(e), { tone: "error" });
    }
  };

  const discard = async (p: Proposal) => {
    try {
      const r = await aiApi.proposal(p.id, "discard");
      replaceProposal(r.proposal);
      setAnnounce("Discarded.");
    } catch (e) {
      actions.notify(errorText(e), { tone: "error" });
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  /** Links in replies: [[wikilinks]] open the note, #tags the tag, anything else a new tab. */
  const onReplyClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    const href = a.getAttribute("href") ?? "";
    e.preventDefault();
    const decode = (s: string) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    };
    if (href.startsWith("wikilink:")) {
      const target = decode(href.slice(9).split("#")[0]).trim();
      if (target) void actions.openLink(target, e.ctrlKey || e.metaKey);
    } else if (href.startsWith("tag:")) {
      actions.openTag(decode(href.slice(4)));
    } else {
      try {
        const url = new URL(href, window.location.href);
        if (url.protocol === "http:" || url.protocol === "https:") window.open(url.href, "_blank", "noopener,noreferrer");
      } catch {
        // not a link we open
      }
    }
  };

  if (ready === "loading")
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-[13px] text-muted" aria-busy="true">
        Loading…
      </div>
    );

  if (ready === "error")
    return <p className="p-4 text-[13px] text-negative">{setupError}</p>;

  if (ready === "nokey")
    return (
      <div className="ai-empty px-4 py-6">
        <h3 className="text-[14px] font-semibold text-fg">Bring your own key</h3>
        <p className="mt-1.5 text-[13px] leading-5 text-muted">
          The assistant runs on your own API key (Anthropic, OpenAI, Command Code or any compatible provider). Add it and pick a model to
          start chatting about your notes.
        </p>
        <button type="button" className="ai-btn-primary mt-4" onClick={() => actions.setSettingsOpen("ai")}>
          Open Settings → AI
        </button>
      </div>
    );

  const shownLive = live;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
        <label htmlFor={`${id}-convo`} className="sr-only">
          Chat
        </label>
        <select
          id={`${id}-convo`}
          className="ai-select min-w-0 flex-1"
          value={current ?? ""}
          disabled={busy}
          onChange={(e) => setCurrent(e.target.value || null)}
        >
          {!current && <option value="">New chat</option>}
          {convos.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
        <button type="button" className="ai-icon" aria-label="New chat" title="New chat" onClick={newChat} disabled={busy}>
          <Plus aria-hidden="true" />
        </button>
        <button type="button" className="ai-icon" aria-label="Delete this chat" title="Delete this chat" onClick={remove} disabled={busy || !current}>
          <Trash2 aria-hidden="true" />
        </button>
      </div>

      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {loadError && <p className="text-[13px] text-negative">{loadError}</p>}
        {!messages.length && !pendingUser && !loadError && (
          <p className="px-1 py-4 text-[13px] leading-5 text-muted">
            Ask about your notes: “Summarise what I wrote about the roadmap”, “Find notes tagged #meeting from last week”, or “Draft a note
            for tomorrow’s standup”. Changes are proposed first; you apply them.
          </p>
        )}
        <ol className="space-y-4" aria-label="Conversation">
          {messages.map((m) => (
            <MessageItem key={m.id} m={m} exists={exists} onClick={onReplyClick} onApply={apply} onDiscard={discard} onOpen={(p) => p.noteId && actions.open(p.noteId)} />
          ))}
          {pendingUser && (
            <li className="ai-msg-user">
              <p className="whitespace-pre-wrap">{pendingUser}</p>
            </li>
          )}
          {shownLive && (
            <MessageItem
              m={{ id: "live", role: "assistant", content: shownLive.text, tools: shownLive.tools, error: shownLive.error, createdAt: "", proposals: shownLive.proposals }}
              notices={shownLive.notices}
              streaming={busy}
              exists={exists}
              onClick={onReplyClick}
              onApply={apply}
              onDiscard={discard}
            />
          )}
        </ol>
      </div>

      <div className="shrink-0 border-t border-border p-2">
        {noteId && noteName && withContext && (
          <div className="mb-1.5 flex">
            <span className="ai-chip" title="The open note is sent along as context">
              <FileText aria-hidden="true" />
              <span className="truncate" translate="no">
                {noteName}
              </span>
              <button type="button" aria-label={`Don’t include ${noteName}`} onClick={() => setExcluded(noteId)}>
                <X aria-hidden="true" />
              </button>
            </span>
          </div>
        )}
        <div className="flex items-end gap-1.5">
          <label htmlFor={`${id}-input`} className="sr-only">
            Message the assistant
          </label>
          <textarea
            id={`${id}-input`}
            ref={textarea}
            className="ai-input"
            rows={2}
            maxLength={8000}
            value={input}
            placeholder="Ask about your notes…"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKey}
            aria-describedby={`${id}-hint`}
          />
          {busy ? (
            <button type="button" className="ai-send" aria-label="Stop" title="Stop" onClick={stop}>
              <Square aria-hidden="true" />
            </button>
          ) : (
            <button type="button" className="ai-send" aria-label="Send" title="Send" onClick={() => void send()} disabled={!input.trim()}>
              <Send aria-hidden="true" />
            </button>
          )}
        </div>
        <p id={`${id}-hint`} className="sr-only">
          Enter sends, Shift+Enter starts a new line.
        </p>
      </div>
      <p className="sr-only" aria-live="polite" role="status">
        {announce}
      </p>
    </div>
  );
}

function MessageItem({
  m,
  notices = [],
  streaming = false,
  exists,
  onClick,
  onApply,
  onDiscard,
  onOpen,
}: {
  m: ChatMessage;
  notices?: string[];
  streaming?: boolean;
  exists: (t: string) => boolean;
  onClick: (e: MouseEvent<HTMLDivElement>) => void;
  onApply: (p: Proposal) => Promise<void>;
  onDiscard: (p: Proposal) => Promise<void>;
  onOpen?: (p: Proposal) => void;
}) {
  if (m.role === "user")
    return (
      <li className="ai-msg-user">
        <p className="whitespace-pre-wrap">{m.content}</p>
      </li>
    );
  return (
    <li className="ai-msg-assistant" aria-busy={streaming || undefined}>
      {m.tools.length > 0 && (
        <ul className="ai-tools" aria-label="Tools used">
          {m.tools.map((t, i) => (
            <li key={i}>{t.label}</li>
          ))}
        </ul>
      )}
      {(m.content || streaming) && <Reply text={m.content} exists={exists} onClick={onClick} streaming={streaming} />}
      {m.proposals.map((p) => (
        <ProposalCard key={p.id} proposal={p} onApply={() => onApply(p)} onDiscard={() => onDiscard(p)} onOpen={onOpen ? () => onOpen(p) : undefined} />
      ))}
      {notices.map((n, i) => (
        <p key={i} className="text-[12px] text-muted">
          {n}
        </p>
      ))}
      {m.error && (
        <p className="text-[12px] text-negative" role="alert">
          {m.error}
        </p>
      )}
    </li>
  );
}

/** A reply as sanitized markdown (the app's own renderer: raw HTML is dropped, links are checked). */
function Reply({ text, exists, onClick, streaming }: { text: string; exists: (t: string) => boolean; onClick: (e: MouseEvent<HTMLDivElement>) => void; streaming: boolean }) {
  const deferred = useDeferredValue(text);
  const html = useMemo(() => {
    try {
      return renderMarkdown(deferred, exists);
    } catch {
      return null;
    }
  }, [deferred, exists]);
  if (!text && streaming) return <p className="ai-thinking">Thinking…</p>;
  if (html === null) return <p className="whitespace-pre-wrap text-[13px]">{text}</p>;
  // renderMarkdown sanitizes (rehype-sanitize; raw HTML is dropped), as in the reading view.
  return <div className="ai-reply reading" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}
