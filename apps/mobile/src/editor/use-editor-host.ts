import { collabUrl } from "@nexus/editor/collab/mode";
import { createAttachmentLookup } from "@nexus/editor/markdown/attachments";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Linking, Platform } from "react-native";
import { ApiError } from "@/api/client";
import { attachmentData, listAttachments, postQuery, remoteImageData, type EditorApiConfig } from "@/api/editor";
import { useAuth } from "@/auth/auth";
import type { NoteSession } from "@/data/note-session";
import { keys } from "@/data/keys";
import { useData } from "@/data/provider";
import { vaultStore } from "@/data/vault-store";
import { notify } from "@/lib/confirm";
import { base64ToBytes, bytesToBase64 } from "@/lib/base64";
import type { CollabStatus, EditorAttachment, EditorCollab, EditorHandle, SocketCommand, SocketEvent } from "./bridge";

/** Image bytes already sent to an editor, newest last, so reopening a note does not download its images again. */
const blobCache = new Map<string, string>();
const BLOB_CACHE_MAX = 40;

async function cachedData(key: string, load: () => Promise<string | null>) {
  const hit = blobCache.get(key);
  if (hit) {
    blobCache.delete(key);
    blobCache.set(key, hit);
    return hit;
  }
  const data = await load();
  if (data) {
    blobCache.set(key, data);
    if (blobCache.size > BLOB_CACHE_MAX) blobCache.delete(blobCache.keys().next().value!);
  }
  return data;
}
const NO_ATTACHMENTS: EditorAttachment[] = [];

/**
 * The native side of the editor bridge (editor/bridge.ts): what the WebView cannot do itself
 * because it has no session cookie, plus links and live collaboration. Spread the result onto
 * the DOM component.
 */
export function useEditorHost({
  noteId,
  session,
  editor,
  ready,
}: {
  noteId: string;
  session: NoteSession;
  editor: RefObject<EditorHandle | null>;
  ready: RefObject<boolean>;
}) {
  const { serverUrl, cookie, user } = useAuth();
  const { api, vault } = useData();
  const config = useMemo<EditorApiConfig>(() => ({ baseUrl: serverUrl, cookie, vault: vaultStore.get }), [serverUrl, cookie]);
  const [collabStatus, setCollabStatus] = useState<CollabStatus>({ state: "off", peers: 0, sync: "saved" });

  const attachmentsQuery = useQuery({
    queryKey: [...keys.vault(vault), "editor-attachments"],
    queryFn: () => listAttachments(config),
    staleTime: 60_000,
  });
  const attachments = attachmentsQuery.data ?? NO_ATTACHMENTS;

  const loadAttachment = useCallback(
    (path: string, sha256: string | null) =>
      cachedData(`${serverUrl}\u0000${vault ?? ""}\u0000${path}\u0000${sha256 ?? ""}`, () =>
        attachmentData(config, path, sha256 ?? undefined),
      ),
    [config, serverUrl, vault],
  );
  const loadRemoteImage = useCallback(
    (href: string) => cachedData(`${serverUrl}\u0000remote\u0000${href}`, () => remoteImageData(config, href)),
    [config, serverUrl],
  );

  const loadNote = useCallback(
    async (target: string) => {
      try {
        const r = await api.resolve(target);
        if (!r.id) return null;
        const n = await api.get(r.id);
        return { id: n.id, content: n.content };
      } catch {
        return null;
      }
    },
    [api],
  );

  const getNote = useCallback(async (id: string) => {
    const n = await api.get(id);
    return { content: n.content, updatedAt: n.updatedAt };
  }, [api]);
  const saveNote = useCallback(
    async (id: string, content: string, updatedAt: string) => {
      try {
        await api.save(id, content, updatedAt);
        return { status: 200 };
      } catch (e) {
        return { status: e instanceof ApiError ? e.status : 0 };
      }
    },
    [api],
  );
  const query = useCallback((body: { source: string; since?: string }) => postQuery(config, body), [config]);

  // Attachments open in the viewer sheet (image, PDF, audio, video, or "open in another app").
  const lookup = useMemo(() => createAttachmentLookup(attachments), [attachments]);
  const showAttachment = useCallback((path: string, mime: string) => {
    router.push({ pathname: "/attachment", params: { path, mime } });
  }, []);
  /** A link target that names an attachment opens it; false when it names none (then it is a note link). */
  const openAttachment = useCallback(
    (target: string): boolean => {
      const ref = lookup(target);
      if (!ref) return false;
      showAttachment(ref.path, ref.mime);
      return true;
    },
    [lookup, showAttachment],
  );
  const onOpenUrl = useCallback(
    async (href: string) => {
      if (/^https?:/i.test(href)) await WebBrowser.openBrowserAsync(href).catch(() => undefined);
      else if (/^mailto:/i.test(href)) await Linking.openURL(href).catch(() => undefined);
      // `[clip](clip.mp4)` or `![](doc.pdf)`: a relative link names a file in the vault, which the
      // viewer opens (a WebView has no page to send it to).
      else if (!/^[a-z][a-z\d+.-]*:/i.test(href)) openAttachment(decodeHref(href.split(/[?#]/)[0]));
    },
    [openAttachment],
  );
  const onOpenAttachment = useCallback(
    async (path: string) => {
      const ref = lookup(path);
      showAttachment(ref?.path ?? path, ref?.mime ?? "application/octet-stream");
    },
    [lookup, showAttachment],
  );
  const onOpenTag = useCallback(async (tag: string) => {
    router.navigate({ pathname: "/(tabs)/search", params: { q: `tag:${tag}` } });
  }, []);

  /* Live collaboration: the session runs in the editor, the socket here (it needs the cookie). */
  const collab = useMemo<EditorCollab | null>(() => {
    // The web build in development rides on the browser, which cannot send a cookie on a socket handshake.
    if (Platform.OS === "web" || !user) return null;
    const override = process.env.EXPO_PUBLIC_NEXUS_COLLAB_URL;
    let page: URL;
    try {
      page = new URL(serverUrl);
    } catch {
      return null;
    }
    const url = collabUrl(override, { protocol: page.protocol, host: page.host });
    return url ? { url, configured: !!override?.trim(), name: user.name } : null;
  }, [serverUrl, user]);

  const sockets = useRef(new Map<number, WebSocket>());
  const emit = useCallback(
    (e: SocketEvent) => {
      if (ready.current && typeof editor.current?.socketEvent === "function") quiet(editor.current.socketEvent(e));
    },
    [editor, ready],
  );
  const socket = useCallback(
    async (cmd: SocketCommand) => {
      if (cmd.op === "open") {
        let origin = serverUrl;
        try {
          origin = new URL(serverUrl).origin;
        } catch {}
        // React Native's WebSocket takes headers: the session cookie and the app's origin, which the
        // collab service checks like a browser's (apps/web/collab/src/server.ts).
        const RNWebSocket = WebSocket as unknown as new (url: string, protocols: string[] | undefined, options: { headers: Record<string, string> }) => WebSocket;
        const ws = new RNWebSocket(cmd.url, cmd.protocols, { headers: { Cookie: await cookie(), Origin: origin } });
        ws.binaryType = "arraybuffer";
        sockets.current.set(cmd.id, ws);
        ws.onopen = () => emit({ id: cmd.id, type: "open" });
        ws.onmessage = (m) => {
          const data = m.data as ArrayBuffer | string;
          const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
          emit({ id: cmd.id, type: "message", data: bytesToBase64(bytes) });
        };
        ws.onerror = () => emit({ id: cmd.id, type: "error" });
        ws.onclose = (c) => {
          sockets.current.delete(cmd.id);
          emit({ id: cmd.id, type: "close", code: c.code ?? 1006, reason: c.reason ?? "" });
        };
      } else if (cmd.op === "send") {
        const ws = sockets.current.get(cmd.id);
        if (ws?.readyState === WebSocket.OPEN) {
          const bytes = base64ToBytes(cmd.data);
          ws.send(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
        }
      } else {
        sockets.current.get(cmd.id)?.close(cmd.code, cmd.reason);
      }
    },
    [cookie, emit, serverUrl],
  );
  // The screen is closing: no socket outlives its editor.
  useEffect(() => {
    const open = sockets.current;
    return () => {
      // Detach first: a close event arriving after the editor is gone has nowhere to go.
      for (const ws of open.values()) {
        ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
        ws.close(1000);
      }
      open.clear();
    };
  }, []);

  const collabEnter = useCallback(() => session.enterLive(), [session]);
  const collabLeave = useCallback(
    async (text: string, reason: string, confirmed: string | null) => session.leaveLive(text, reason, confirmed ?? undefined),
    [session],
  );
  const onCollabStatus = useCallback(async (s: CollabStatus) => setCollabStatus(s), []);
  const onNotify = useCallback(async (message: string) => notify(message), []);

  return {
    collabStatus,
    openAttachment,
    props: {
      noteId,
      attachments,
      collab,
      loadAttachment,
      loadRemoteImage,
      loadNote,
      postQuery: query,
      getNote,
      saveNote,
      socket,
      collabEnter,
      collabLeave,
      collabStatus: onCollabStatus,
      notify: onNotify,
      onOpenUrl,
      onOpenTag,
      onOpenAttachment,
    },
  };
}

/**
 * Bridge calls return a promise that rejects when the WebView is gone (the screen is closing);
 * nothing is lost then.
 */
export function quiet(result: unknown) {
  if (result && typeof (result as Promise<unknown>).catch === "function") (result as Promise<unknown>).catch(() => undefined);
}

function decodeHref(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
