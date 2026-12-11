"use client";

import { useId, useState } from "react";
import { flushSync } from "react-dom";

type Vault = { id: string; name: string; notes: number };
type Access = "read" | "write";

const ACCESS: { value: Access; label: string; detail: string }[] = [
  { value: "read", label: "Read only", detail: "Search, list and read notes." },
  { value: "write", label: "Read and write", detail: "Also create, edit and move notes. Nothing can be deleted." },
];

const UNREACHABLE = "Nexus can’t be reached. Check your connection and try again.";
const numberFormat = new Intl.NumberFormat("en");

/**
 * The choice on the consent page: one vault and an access level, then Allow or Deny. The answer
 * goes to /api/oauth/consent, which hands back where the browser goes next: the app's redirect URI
 * with a code, or with access_denied. Navigation, not a form post, so the page's
 * `form-action 'self'` policy never blocks the hop to the app.
 */
export function ConsentForm({
  appName,
  host,
  email,
  oauthQuery,
  vaults,
}: {
  appName: string;
  host: string;
  email: string;
  oauthQuery: string;
  vaults: Vault[];
}) {
  const id = useId();
  const [vaultId, setVaultId] = useState(vaults[0]?.id ?? "");
  const [access, setAccess] = useState<Access>("read");
  const [busy, setBusy] = useState<null | "allow" | "deny">(null);
  const [error, setError] = useState<string | null>(null);

  async function answer(accept: boolean) {
    if (busy) return;
    flushSync(() => {
      setBusy(accept ? "allow" : "deny");
      setError(null);
    });
    let res: Response;
    try {
      res = await fetch("/api/oauth/consent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(accept ? { oauthQuery, accept, vaultId, scope: access } : { oauthQuery, accept }),
      });
    } catch {
      setBusy(null);
      setError(UNREACHABLE);
      return;
    }
    const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!res.ok || !data.url) {
      setBusy(null);
      setError(res.status === 429 ? "Too many attempts. Wait a minute, then try again." : data.error || "Something went wrong. Try again.");
      return;
    }
    // Stay busy until the app's page replaces this one.
    window.location.assign(data.url);
  }

  return (
    <main className="au-main oc-main">
      <div className="au-intro">
        <h1 id={`${id}-title`} className="oc-title">
          Connect <span className="oc-app">{appName}</span> to your vault?
        </h1>
        <p className="au-lead">It will reach the notes of the vault you choose through Nexus’s MCP server, for as long as you leave it connected.</p>
        <dl className="oc-facts">
          <div>
            <dt>Sends you back to</dt>
            <dd translate="no">{host}</dd>
          </div>
          <div>
            <dt>Signed in as</dt>
            <dd translate="no">{email}</dd>
          </div>
        </dl>
        <p className="oc-trust">
          Only allow apps you trust. Check that <strong translate="no">{host}</strong> is the app you meant to connect.
        </p>
      </div>
      <form
        className="au-panel oc-panel"
        aria-labelledby={`${id}-title`}
        onSubmit={(e) => {
          e.preventDefault();
          void answer(true);
        }}
      >
        <fieldset className="oc-group">
          <legend>Vault</legend>
          {vaults.map((v) => (
            <label key={v.id} className="oc-option">
              <input type="radio" name="vault" value={v.id} checked={vaultId === v.id} onChange={() => setVaultId(v.id)} />
              <span className="oc-option-text">
                <span className="oc-option-label">{v.name}</span>
                <span className="oc-option-detail">
                  {numberFormat.format(v.notes)} {v.notes === 1 ? "note" : "notes"}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        <fieldset className="oc-group">
          <legend>What it may do</legend>
          {ACCESS.map((a) => (
            <label key={a.value} className="oc-option">
              <input type="radio" name="access" value={a.value} checked={access === a.value} onChange={() => setAccess(a.value)} />
              <span className="oc-option-text">
                <span className="oc-option-label">{a.label}</span>
                <span className="oc-option-detail">{a.detail}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {error && (
          <p role="alert" className="au-error">
            {error}
          </p>
        )}
        <div className="oc-actions">
          <button className="lp-btn lp-btn-primary" aria-disabled={busy !== null || undefined}>
            {busy === "allow" ? "Connecting…" : "Allow access"}
          </button>
          <button type="button" className="lp-btn lp-btn-ghost" aria-disabled={busy !== null || undefined} onClick={() => void answer(false)}>
            {busy === "deny" ? "Cancelling…" : "Deny"}
          </button>
        </div>
        <p className="oc-note">You can disconnect it at any time in Settings, AI assistants.</p>
      </form>
    </main>
  );
}
