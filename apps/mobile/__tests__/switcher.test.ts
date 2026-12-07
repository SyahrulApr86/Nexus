import { pushRecent } from "@/lib/recents";
import { matchScore, rankNotes } from "@/lib/switcher";

jest.mock("expo-sqlite/kv-store", () => ({ getItemSync: () => null, setItemSync: () => {}, removeItemSync: () => {} }));

const notes = [
  { id: "1", name: "Project plan", path: "Work/Project plan" },
  { id: "2", name: "Plan", path: "Plan" },
  { id: "3", name: "Weekly review", path: "Work/Reviews/Weekly review" },
  { id: "4", name: "Shopping", path: "Home/Shopping" },
];

describe("matchScore", () => {
  it("ranks exact, prefix, word start, substring, then subsequence", () => {
    const s = (t: string) => matchScore(t, "plan")!;
    expect(s("plan")).toBeGreaterThan(s("planning"));
    expect(s("planning")).toBeGreaterThan(s("project plan"));
    expect(s("project plan")).toBeGreaterThan(s("explanation"));
    expect(s("explanation")).toBeGreaterThan(matchScore("p-l-a-n", "plan")!);
    expect(matchScore("shopping", "plan")).toBeNull();
  });
});

describe("rankNotes", () => {
  it("puts name matches first and also finds notes by folder", () => {
    expect(rankNotes(notes, "plan").map((n) => n.id)).toEqual(["2", "1"]);
    expect(rankNotes(notes, "reviews").map((n) => n.id)).toEqual(["3"]);
    expect(rankNotes(notes, "wkrv").map((n) => n.id)).toEqual(["3"]);
    expect(rankNotes(notes, "  ")).toEqual([]);
  });
});

describe("pushRecent", () => {
  it("moves a note to the front without duplicates and caps the list", () => {
    expect(pushRecent(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    expect(pushRecent(["a", "b", "c"], "d", 3)).toEqual(["d", "a", "b"]);
  });
});
