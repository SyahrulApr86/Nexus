import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AiError, aiApi, streamChat, type ChatMessage, type Proposal } from "@/api/ai";
import { useAuth } from "@/auth/auth";
import { keys } from "@/data/keys";
import { useData } from "@/data/provider";

/* The chat the assistant screen shows, shared with the history sheet (which picks one). */
let selected: string | null | undefined;
const listeners = new Set<() => void>();
export const chatSelection = {
  get: () => selected,
  set: (id: string | null) => {
    selected = id;
    for (const l of listeners) l();
  },
  subscribe: (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
export const useSelectedChat = () => useSyncExternalStore(chatSelection.subscribe, chatSelection.get);

export const aiKeys = {
  settings: () => ["ai", "settings"] as const,
  conversations: (vault: string | null) => [...keys.vault(vault), "ai", "conversations"] as const,
  conversation: (vault: string | null, id: string) => [...keys.vault(vault), "ai", "conversation", id] as const,
};

export type Live = { text: string; tools: { name: string; label: string }[]; proposals: Proposal[]; notices: string[]; error: string | null };
const EMPTY_LIVE: Live = { text: "", tools: [], proposals: [], notices: [], error: null };

export const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

export function useAiSettings() {
  const { api } = useData();
  return useQuery({ queryKey: aiKeys.settings(), queryFn: () => aiApi.settings(api), staleTime: 0 });
}

export function useConversations() {
  const { api, vault } = useData();
  return useQuery({ queryKey: aiKeys.conversations(vault), queryFn: () => aiApi.conversations(api) });
}

/**
 * One assistant conversation, as the web's chat panel runs it: the saved thread, the reply
 * streaming in (text, tools, proposals, notices), stop, a new chat, delete, and applying or
 * discarding proposals. After a turn the saved copy replaces the streamed one.
 */
export function useChat(contextNoteId: string | null) {
  const { api, vault } = useData();
  const { serverUrl, cookie } = useAuth();
  const qc = useQueryClient();
  const convos = useConversations();
  const sel = useSelectedChat();
  // First visit: the newest chat, as on the web.
  const current = sel === undefined ? (convos.data?.[0]?.id ?? null) : sel;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [threadOf, setThreadOf] = useState<string | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [pendingUser, setPendingUser] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const streamingInto = useRef<string | null>(null);

  // Load the chosen thread (not the one a running turn is writing into: the stream fills that).
  useEffect(() => {
    if (!current) {
      setMessages([]);
      setThreadOf(null);
      return;
    }
    if (streamingInto.current === current) return;
    let alive = true;
    qc.fetchQuery({ queryKey: aiKeys.conversation(vault, current), queryFn: () => aiApi.conversation(api, current), staleTime: 0 }).then(
      (c) => {
        if (!alive) return;
        setMessages(c.messages);
        setThreadOf(c.id);
        setLoadError(null);
      },
      (e: unknown) => {
        if (!alive) return;
        if (e instanceof AiError && e.status === 404) return chatSelection.set(null);
        setLoadError(errorText(e));
      },
    );
    return () => {
      alive = false;
    };
  }, [current, api, vault, qc]);

  useEffect(() => () => abort.current?.abort(), []);

  const send = useCallback(
    async (text: string) => {
      const message = text.trim();
      if (!message || busy) return false;
      const ctl = new AbortController();
      abort.current = ctl;
      setBusy(true);
      setPendingUser(message);
      setLive({ ...EMPTY_LIVE });
      setLoadError(null);
      let convoId = current;
      try {
        const c = await cookie();
        await streamChat(
          { serverUrl, cookie: c, vault },
          { conversationId: current ?? undefined, message, contextNoteId: contextNoteId ?? undefined },
          {
            meta: (d) => {
              convoId = d.conversationId;
              if (!current) {
                streamingInto.current = d.conversationId;
                chatSelection.set(d.conversationId);
              }
            },
            text: (delta) => setLive((l) => (l ? { ...l, text: l.text + delta } : l)),
            tool: (t) => setLive((l) => (l ? { ...l, tools: [...l.tools, t] } : l)),
            proposal: (p) => setLive((l) => (l ? { ...l, proposals: [...l.proposals, p] } : l)),
            notice: (m) => setLive((l) => (l ? { ...l, notices: [...l.notices, m] } : l)),
            error: (m) => setLive((l) => (l ? { ...l, error: m } : l)),
            done: () => undefined,
          },
          ctl.signal,
        );
      } catch (e) {
        setLive((l) => ({ ...(l ?? EMPTY_LIVE), error: errorText(e) }));
        if (e instanceof AiError && (e.code === "no_key" || e.code === "no_model")) void qc.invalidateQueries({ queryKey: aiKeys.settings() });
      } finally {
        setBusy(false);
        abort.current = null;
        streamingInto.current = null;
        if (convoId) {
          // The server has the turn now (a stopped one too): show its saved copy.
          try {
            const saved = await qc.fetchQuery({ queryKey: aiKeys.conversation(vault, convoId), queryFn: () => aiApi.conversation(api, convoId!), staleTime: 0 });
            setMessages(saved.messages);
            setThreadOf(saved.id);
            setLive(null);
            setPendingUser(null);
          } catch {
            // Keep the streamed copy on screen.
          }
          void qc.invalidateQueries({ queryKey: aiKeys.conversations(vault) });
        } else setPendingUser(null);
      }
      return true;
    },
    [busy, current, cookie, serverUrl, vault, contextNoteId, api, qc],
  );

  const stop = useCallback(() => abort.current?.abort(), []);

  const newChat = useCallback(() => {
    if (busy) return;
    chatSelection.set(null);
    setLive(null);
    setLoadError(null);
  }, [busy]);

  const remove = useCallback(
    async (id: string) => {
      await aiApi.deleteConversation(api, id);
      const list = (convos.data ?? []).filter((c) => c.id !== id);
      qc.setQueryData(aiKeys.conversations(vault), list);
      if (id === current) chatSelection.set(list[0]?.id ?? null);
    },
    [api, convos.data, current, qc, vault],
  );

  const replace = (p: Proposal) => {
    setMessages((ms) => ms.map((m) => ({ ...m, proposals: m.proposals.map((x) => (x.id === p.id ? p : x)) })));
    setLive((l) => (l ? { ...l, proposals: l.proposals.map((x) => (x.id === p.id ? p : x)) } : l));
  };

  /** Apply a proposal. Open notes reload through live sync; a conflict marks the card. Throws for the caller to report. */
  const apply = useCallback(
    async (p: Proposal) => {
      try {
        const r = await aiApi.proposal(api, p.id, "apply");
        replace(r.proposal);
        void qc.invalidateQueries({ queryKey: keys.tree(vault) });
        if (r.note) void qc.invalidateQueries({ queryKey: keys.note(vault, r.note.id) });
      } catch (e) {
        if (e instanceof AiError && e.code === "conflict") replace({ ...p, status: "conflict" });
        throw e;
      }
    },
    [api, qc, vault],
  );

  const discard = useCallback(
    async (p: Proposal) => {
      const r = await aiApi.proposal(api, p.id, "discard");
      replace(r.proposal);
    },
    [api],
  );

  return {
    current,
    convos,
    messages: threadOf === current ? messages : [],
    live,
    pendingUser,
    busy,
    loadError,
    send,
    stop,
    newChat,
    remove,
    apply,
    discard,
  };
}
