"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { Bar } from "@/components/workspace/ui";
import { TokensError, tokensApi, type ConnectedApp } from "./tokens-api";

/*
 * Settings, AI assistants: the apps connected by signing in (OAuth), such as Claude added as a
 * custom connector. Each row says which vault the app reaches and how, where its sign-in went (the
 * redirect host, since the app named itself), and when it was last used; Disconnect, confirmed in
 * place, cuts it off at once.
 */

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium" });
const formatDate = (iso: string) => dateFormat.format(new Date(iso));
const errorText = (e: unknown) => (e instanceof TokensError ? e.message : "That didn’t work. Try again.");
const appName = (a: ConnectedApp) => a.clientName?.trim() || "An app";

export function ConnectedApps() {
  const id = useId();
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const listId = `${id}-list`;

  const load = useCallback(async () => {
    try {
      setApps(await tokensApi.connectedApps());
      setListError(null);
    } catch (e) {
      setListError(errorText(e));
    }
  }, []);

  useEffect(() => {
    let live = true;
    tokensApi.connectedApps().then(
      (a) => live && setApps(a),
      (e: unknown) => live && setListError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, []);

  const disconnect = async (a: ConnectedApp) => {
    if (removing) return;
    setRemoving(a.id);
    try {
      await tokensApi.disconnect(a.id);
      setApps((list) => (list ?? []).filter((x) => x.id !== a.id));
      setConfirming(null);
      setStatus(`${appName(a)} disconnected. It can no longer reach your notes.`);
      requestAnimationFrame(() => document.getElementById(listId)?.focus());
    } catch (e) {
      setStatus(errorText(e));
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div>
      <h4 className="mt-5 text-[13px] font-medium text-muted">Connected apps</h4>
      <div id={listId} tabIndex={-1} className="mt-1 outline-none">
        {listError && !apps ? (
          <p className="py-2 text-[13px] text-negative">
            {listError}{" "}
            <button type="button" onClick={() => void load()} className="font-medium text-accent-ink underline underline-offset-4">
              Try again
            </button>
          </p>
        ) : !apps ? (
          <div aria-busy="true" className="py-1">
            <Bar w="60%" h={12} className="my-3" />
          </div>
        ) : apps.length === 0 ? (
          <p className="py-2 text-[13px] text-muted">No app is connected by sign-in.</p>
        ) : (
          <ul className="divide-y divide-[var(--rule)]">
            {apps.map((a) => (
              <li key={a.id} className="py-2.5">
                <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1 text-[13px] leading-5">
                    <p className="font-medium text-fg [overflow-wrap:anywhere]">
                      <span translate="no">{appName(a)}</span>
                      <span className="font-normal text-muted"> · {a.scope === "write" ? "Read and write" : "Read only"}</span>
                    </p>
                    <p className="text-muted [overflow-wrap:anywhere]">
                      {a.redirectHost ? (
                        <>
                          Signs in through <span translate="no">{a.redirectHost}</span> ·{" "}
                        </>
                      ) : null}
                      <span translate="no">{a.vaultName}</span>
                    </p>
                    <p className="text-muted">
                      Connected <time dateTime={a.grantedAt}>{formatDate(a.grantedAt)}</time>
                      {" · "}
                      {a.lastUsedAt ? (
                        <>
                          Last used <time dateTime={a.lastUsedAt}>{formatDate(a.lastUsedAt)}</time>
                        </>
                      ) : (
                        "Never used"
                      )}
                    </p>
                  </div>
                  {confirming !== a.id && (
                    <button
                      id={`${id}-disconnect-${a.id}`}
                      type="button"
                      aria-label={`Disconnect ${appName(a)}`}
                      onClick={() => {
                        setConfirming(a.id);
                        requestAnimationFrame(() => document.getElementById(`${id}-confirm-${a.id}`)?.focus());
                      }}
                      className="h-8 shrink-0 rounded-lg border border-control px-3 text-[13px] font-medium text-negative transition-colors hover:bg-sheet-hover pointer-coarse:h-11"
                    >
                      Disconnect
                    </button>
                  )}
                </div>
                {confirming === a.id && (
                  <div role="group" aria-labelledby={`${id}-confirm-text-${a.id}`} className="mt-2 rounded-lg border border-border p-3">
                    <p id={`${id}-confirm-text-${a.id}`} className="text-[13px] leading-5 text-fg">
                      Disconnect <span translate="no">{appName(a)}</span>? It stops reaching your notes at once. To use it again,
                      connect it again from the app.
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        id={`${id}-confirm-${a.id}`}
                        type="button"
                        aria-disabled={removing === a.id || undefined}
                        onClick={() => void disconnect(a)}
                        className="h-9 rounded-lg bg-negative px-3 text-[13px] font-medium text-[var(--on-negative)] transition-colors hover:bg-negative-hover pointer-coarse:h-11"
                      >
                        {removing === a.id ? "Disconnecting…" : "Disconnect"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirming(null);
                          requestAnimationFrame(() => document.getElementById(`${id}-disconnect-${a.id}`)?.focus());
                        }}
                        className="h-9 rounded-lg border border-control px-3 text-[13px] font-medium transition-colors hover:bg-sheet-hover pointer-coarse:h-11"
                      >
                        Keep it
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p role="status" className="mt-2 min-h-5 text-[13px] text-muted">
        {status}
      </p>
    </div>
  );
}
