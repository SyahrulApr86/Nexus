import { planChanges } from "@/live/plan";
import type { VaultChange } from "@/api/types";

const v = "11111111-1111-4111-8111-111111111111";
const c = (p: Partial<VaultChange>): VaultChange => ({ vaultId: v, entity: "note", op: "update", id: "n1", ...p });

describe("planChanges", () => {
  it("refreshes only the changed note for a content update", () => {
    expect(planChanges([c({})])).toEqual({ tree: false, notes: ["n1"], removed: [], bookmarks: false, attachments: false });
  });
  it("refreshes the tree for inserts, moves, deletes and folder changes", () => {
    const none = { bookmarks: false, attachments: false };
    expect(planChanges([c({ op: "insert", id: "n2" })])).toEqual({ tree: true, notes: [], removed: [], ...none });
    expect(planChanges([c({ op: "move" })])).toEqual({ tree: true, notes: ["n1"], removed: [], ...none });
    expect(planChanges([c({ op: "delete" })])).toEqual({ tree: true, notes: [], removed: ["n1"], bookmarks: true, attachments: false });
    expect(planChanges([c({ entity: "folder", op: "insert", id: "f" })])).toEqual({ tree: true, notes: [], removed: [], ...none });
  });
  it("refetches bookmarks and attachments for their changes and dedupes notes", () => {
    expect(planChanges([c({}), c({}), c({ entity: "bookmark", op: "insert", id: "b" })])).toEqual({
      tree: false,
      notes: ["n1"],
      removed: [],
      bookmarks: true,
      attachments: false,
    });
    expect(planChanges([c({ entity: "attachment", op: "move", id: "a" })])).toMatchObject({ tree: false, attachments: true, bookmarks: false });
  });
});
