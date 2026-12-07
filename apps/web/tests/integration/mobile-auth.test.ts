import { randomBytes, randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "@/db";
import { user } from "@/db/schema";
import { describeDb } from "./fixtures";

/*
 * The native app (apps/mobile) signs in with Better Auth's Expo client: no Origin header, but
 * `expo-origin: nexus://`, which the nativeAppOrigin() server plugin (src/lib/auth.ts) turns into the Origin Better Auth checks.
 * The session cookie it gets back is then sent by hand as a Cookie header on every API call.
 */
const ORIGIN = "http://localhost:3000";
const emails: string[] = [];

/**
 * The app's auth config with Better Auth's origin checks switched on. Better Auth turns them off
 * when NODE_ENV is "test" (they are on in production), which would let any origin through here.
 */
let strict: { handler: (r: Request) => Promise<Response> } | undefined;
async function auth() {
  if (strict) return strict;
  const { betterAuth } = await import("better-auth");
  const { drizzleAdapter } = await import("better-auth/adapters/drizzle");
  const { authOptions, nativeAppOrigin } = await import("@/lib/auth");
  const schema = await import("@/db/schema");
  const opts = authOptions();
  strict = betterAuth({
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
    }),
    ...opts,
    advanced: { ...opts.advanced, disableOriginCheck: false },
    plugins: [nativeAppOrigin()],
  });
  return strict;
}

async function call(path: string, headers: Record<string, string>, body: unknown) {
  const res = await (await auth()).handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, cookie: res.headers.get("set-cookie") };
}

/** The `name=value` pairs of a Set-Cookie header, as a Cookie request header. */
const cookieHeader = (setCookie: string) =>
  setCookie
    .split(/,(?=\s*[^;,=\s]+=)/)
    .map((c) => c.split(";")[0].trim())
    .join("; ");

describeDb("native app sign-in", () => {
  const email = `vitest-${randomUUID()}@example.test`;
  const password = "mobile password 1";

  beforeAll(async () => {
    process.env.NEXUS_ALLOW_SIGNUP = "true";
    process.env.BETTER_AUTH_URL = ORIGIN;
    process.env.BETTER_AUTH_SECRET ??= randomBytes(32).toString("base64");
    emails.push(email);
    const created = await call("/sign-up/email", { Origin: ORIGIN }, { email, password, name: "Vitest" });
    expect(created.status).toBe(200);
  });

  afterAll(async () => {
    if (emails.length) await db.delete(user).where(inArray(user.email, emails));
  });

  it("accepts the app's nexus:// origin and the cookie it returns opens a session", async () => {
    const res = await call("/sign-in/email", { "expo-origin": "nexus://" }, { email, password });
    expect(res.status).toBe(200);
    expect(res.cookie).toMatch(/session_token=/);

    const { getAuth } = await import("@/lib/auth");
    const session = await getAuth().api.getSession({ headers: new Headers({ Cookie: cookieHeader(res.cookie!) }) });
    expect(session?.user.email).toBe(email);
  });

  // Better Auth checks the origin once a request carries a cookie (sign-out, a second sign-in):
  // without nexus:// in trustedOrigins the app could never sign out.
  it("lets the signed-in app sign out with its nexus:// origin", async () => {
    const signedIn = await call("/sign-in/email", { "expo-origin": "nexus://" }, { email, password });
    const res = await call("/sign-out", { "expo-origin": "nexus://", Cookie: cookieHeader(signedIn.cookie!) }, {});
    expect(res.status).toBe(200);
  });

  it("refuses a cookie-carrying request from any other app scheme", async () => {
    const signedIn = await call("/sign-in/email", { "expo-origin": "nexus://" }, { email, password });
    const res = await call("/sign-in/email", { "expo-origin": "evil://", Cookie: cookieHeader(signedIn.cookie!) }, { email, password });
    expect(res.status).toBe(403);
  });

  it("still accepts the web app's own origin", async () => {
    const res = await call("/sign-in/email", { Origin: ORIGIN }, { email, password });
    expect(res.status).toBe(200);
  });
});
