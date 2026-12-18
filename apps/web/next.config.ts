import { existsSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import { ATTACHMENT_CSP } from "./src/lib/attachments/headers";

/** The monorepo root (pnpm-workspace.yaml); this app lives in apps/web. */
const repoRoot = path.join(__dirname, "../..");

/*
 * Next loads .env files from this app's folder (apps/web). The repository keeps one .env at its root,
 * shared with docker compose, so the root files are read too. Neither overrides a variable that is
 * already set: the real environment wins, then apps/web/.env*, then the root .env.local and .env.
 */
for (const file of [".env.local", ".env"]) {
  const full = path.join(repoRoot, file);
  if (!existsSync(full)) continue;
  const before = { ...process.env };
  process.loadEnvFile(full);
  for (const [k, v] of Object.entries(before)) process.env[k] = v;
}

const dev = process.env.NODE_ENV !== "production";

/**
 * Content-Security-Policy without nonces (pages are prerendered with Cache Components, so a
 * per-request nonce is not available). 'unsafe-inline' scripts cover Next's inline bootstrap and
 * the theme script in layout.tsx; dev adds 'unsafe-eval' and the HMR websocket. Everything else is
 * same-origin only: fonts are self-hosted by next/font, the API is same-origin, and no page may
 * frame this app.
 *
 * Images and media are same-origin too (attachments come from /api/attachments/file); `data:` and
 * `blob:` cover the app's own generated images. Remote images are deliberately not allowed: a note
 * could otherwise make every reader's browser call a third party (IP leaks). The workspace shows
 * `![](https://…)` through the server instead (/api/images/remote, src/lib/attachments/remote-images.ts);
 * share pages and the assistant chat render it as a link.
 */
/**
 * collab-editor: the live collaboration socket (collab/README.md). Behind the same origin (/collab
 * through the reverse proxy) 'self' already covers it, ws: on http and wss: on https. A separate
 * service origin in NEXT_PUBLIC_COLLAB_URL is added by origin only, and only as ws:// or wss://
 * (wss:// required in production, where the page is https).
 */
export function collabConnectSource(url = process.env.NEXT_PUBLIC_COLLAB_URL, isDev = dev): string {
  if (!url?.trim()) return "";
  try {
    const u = new URL(url.trim());
    if (u.protocol !== "wss:" && !(isDev && u.protocol === "ws:")) return "";
    return ` ${u.protocol}//${u.host}`;
  } catch {
    return "";
  }
}
/* end collab-editor */

export function contentSecurityPolicy(isDev = dev) {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self'",
    "font-src 'self'",
    `connect-src 'self'${isDev ? " ws: wss:" : collabConnectSource(undefined, false)}`, // collab-editor
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "manifest-src 'self'",
    "worker-src 'self' blob:",
  ].join("; ");
}

export function securityHeaders(isDev = dev) {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(isDev) },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    // No includeSubDomains: a self-hoster's sibling subdomains are not ours to force onto HTTPS.
    // Browsers ignore HSTS on plain-http localhost, so it is harmless in development.
    ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000" }]),
  ];
}

const nextConfig: NextConfig = {
  output: "standalone",
  // Trace from the monorepo root so workspace packages and the root node_modules reach the
  // standalone output: .next/standalone/apps/web/server.js (see Dockerfile).
  outputFileTracingRoot: repoRoot,
  cacheComponents: true,
  poweredByHeader: false,
  devIndicators: { position: "bottom-right" },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders() },
      // Vault data must never sit in a shared or back/forward cache. Attachment files (immutable per
      // content version) and remote images set their own private Cache-Control, so they are left out here.
      {
        source: "/api/:path((?!attachments/file$|images/remote$).*)",
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
      // Last match wins: the live event stream also needs no-transform, or Next's gzip (and a CDN)
      // buffers it and events arrive late or never (src/app/api/vault/events/route.ts).
      { source: "/api/vault/events", headers: [{ key: "Cache-Control", value: "private, no-cache, no-store, no-transform" }] },
      // Last match wins: attachment files get the sandbox policy instead of the page policy.
      { source: "/api/attachments/file", headers: [{ key: "Content-Security-Policy", value: ATTACHMENT_CSP }] },
      { source: "/api/images/remote", headers: [{ key: "Content-Security-Policy", value: ATTACHMENT_CSP }] },
      // Files served from a public share link: same sandbox, and never leak the share URL as a referrer.
      {
        source: "/s/:token/a/:hash",
        headers: [
          { key: "Content-Security-Policy", value: ATTACHMENT_CSP },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      // The service worker is checked for updates on every load, never served from an HTTP cache.
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
    ];
  },
};

export default nextConfig;
