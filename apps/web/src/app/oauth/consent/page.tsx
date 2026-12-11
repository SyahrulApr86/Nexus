import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { oauthClient } from "@/db/schema";
import { verifiedAuthorizationQuery } from "@/lib/oauth/consent";
import { redirectHost } from "@/lib/oauth/grants";
import { getSessionUser } from "@/lib/session";
import { listVaults } from "@/lib/vaults";
import { ConsentForm } from "./consent-form";
import "@/components/landing/tokens.css";
import "@/components/landing/auth.css";
import "./consent.css";

/*
 * The consent page of the OAuth flow (src/lib/oauth/consent.ts): an app such as Claude asks for a
 * vault. Everything shown about the request comes from the signed query Better Auth sent the browser
 * here with; the app's name is the registrant's own choice, so the host its answer goes to is shown
 * next to it. Never indexed, never sends this URL on as a Referer, never framed (next.config.ts).
 */

export const metadata: Metadata = {
  title: "Connect an app",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default function ConsentPage({ searchParams }: PageProps<"/oauth/consent">) {
  return (
    <div className="lp-dark au">
      <header className="au-top">
        <Link href="/" className="au-wordmark" translate="no" aria-label="Nexus home">
          <span aria-hidden="true">[[</span>
          Nexus
          <span aria-hidden="true">]]</span>
        </Link>
      </header>
      <Suspense fallback={<Waiting />}>
        <Consent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

type SearchParams = PageProps<"/oauth/consent">["searchParams"];

async function Consent({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) for (const v of [value ?? []].flat()) params.append(key, v);
  const query = await verifiedAuthorizationQuery(params);
  if (!query) return <Problem title="This request has expired">Go back to the app and connect again. A request is good for ten minutes.</Problem>;

  const user = await getSessionUser();
  if (!user)
    return <Problem title="You are signed out">Go back to the app and connect again. Nexus will ask you to sign in first.</Problem>;

  const clientId = query.get("client_id") ?? "";
  const [client] = await db
    .select({ name: oauthClient.name, disabled: oauthClient.disabled })
    .from(oauthClient)
    .where(eq(oauthClient.clientId, clientId))
    .limit(1);
  const host = redirectHost(query.get("redirect_uri"));
  if (!client || client.disabled || !host) return <Problem title="This app is not known">Go back to the app and connect again.</Problem>;

  const vaults = await listVaults(user.id);
  return (
    <ConsentForm
      appName={client.name?.trim() || "An app"}
      host={host}
      email={user.email}
      oauthQuery={query.toString()}
      vaults={vaults.map((v) => ({ id: v.id, name: v.name, notes: v.notes }))}
    />
  );
}

function Problem({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="au-main oc-main">
      <div className="au-intro">
        <h1 className="oc-title">{title}</h1>
        <p className="au-lead">{children}</p>
      </div>
    </main>
  );
}

function Waiting() {
  return (
    <main className="au-main oc-main" aria-busy="true">
      <p role="status" className="au-lead">
        Checking the request…
      </p>
    </main>
  );
}
