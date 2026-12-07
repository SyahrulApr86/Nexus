import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";
import { db } from "@/db";
import { user, vault } from "@/db/schema";
import { describeDb } from "./fixtures";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
const { getDefaultVaultId } = await import("@/lib/session");

describeDb("default vault on first use", () => {
  const id = `vitest-dv-${randomUUID()}`;

  afterAll(async () => {
    await db.delete(user).where(eq(user.id, id));
  });

  // A new account's first workspace load sends several requests at once; each used to create its own "My Vault".
  it("creates exactly one vault when many first requests arrive together", async () => {
    await db.insert(user).values({ id, name: id, email: `${id}@example.test` });
    const ids = await Promise.all(Array.from({ length: 8 }, () => getDefaultVaultId(id)));
    const rows = await db.select({ id: vault.id }).from(vault).where(eq(vault.ownerId, id));
    expect(rows).toHaveLength(1);
    expect(new Set(ids)).toEqual(new Set([rows[0].id]));
  });
});
