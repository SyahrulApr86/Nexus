import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { DEFAULT_DAILY_PREFS, DEFAULT_TEMPLATE_PREFS } from "@nexus/core/preferences";
import { db } from "@/db";
import { user, userPreference } from "@/db/schema";
import { getPreferences, patchPreferences } from "@/lib/preferences";
import { describeDb } from "./fixtures";

describeDb("synced preferences", () => {
  const ids = { a: `vitest-${randomUUID()}`, b: `vitest-${randomUUID()}` };

  beforeAll(async () => {
    await db.insert(user).values([
      { id: ids.a, name: "A", email: `${ids.a}@example.test` },
      { id: ids.b, name: "B", email: `${ids.b}@example.test` },
    ]);
  });
  afterAll(async () => {
    await db.delete(user).where(eq(user.id, ids.a));
    await db.delete(user).where(eq(user.id, ids.b));
  });

  it("starts as the defaults with no saved version", async () => {
    const p = await getPreferences(ids.a);
    expect(p.updatedAt).toBeNull();
    expect(p.preferences.daily).toEqual(DEFAULT_DAILY_PREFS);
    expect(p.preferences.templates).toEqual(DEFAULT_TEMPLATE_PREFS);
  });

  it("merges patches per section, cleans values, and keeps users apart", async () => {
    const first = await patchPreferences(ids.a, { daily: { folder: "Journal", weekStart: "nope" } });
    expect(first.updatedAt).not.toBeNull();
    expect(first.preferences.daily).toEqual({ ...DEFAULT_DAILY_PREFS, folder: "Journal" });

    await patchPreferences(ids.a, { attachments: { linkFormat: "markdown" }, templates: { dailyTemplate: "Templates/Day" } });
    const after = await getPreferences(ids.a);
    expect(after.preferences.daily.folder).toBe("Journal");
    expect(after.preferences.attachments.linkFormat).toBe("markdown");
    expect(after.preferences.templates.dailyTemplate).toBe("Templates/Day");

    expect((await getPreferences(ids.b)).updatedAt).toBeNull();
  });

  it("keeps both of two concurrent patches to different sections", async () => {
    await Promise.all([
      patchPreferences(ids.b, { daily: { format: "DD-MM-YYYY" } }),
      patchPreferences(ids.b, { templates: { folder: "Tpl" } }),
      patchPreferences(ids.b, { attachments: { folder: "Files" } }),
    ]);
    const p = (await getPreferences(ids.b)).preferences;
    expect(p.daily.format).toBe("DD-MM-YYYY");
    expect(p.templates.folder).toBe("Tpl");
    expect(p.attachments.folder).toBe("Files");
  });

  it("is deleted with its user", async () => {
    const id = `vitest-${randomUUID()}`;
    await db.insert(user).values({ id, name: "C", email: `${id}@example.test` });
    await patchPreferences(id, { daily: { folder: "X" } });
    await db.delete(user).where(eq(user.id, id));
    expect(await db.select().from(userPreference).where(eq(userPreference.userId, id))).toEqual([]);
  });
});
