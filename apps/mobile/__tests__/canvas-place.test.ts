import type { CanvasNode } from "@nexus/core/canvas";
import { fileFor, freeSpot, noteIdsByFile } from "@/canvas/place";

const card = (id: string, x: number, y: number, w = 200, h = 100): CanvasNode => ({ id, type: "text", text: "", x, y, width: w, height: h });

describe("new card placement", () => {
  it("centres a card on the point when the spot is clear", () => {
    expect(freeSpot([], { x: 0, y: 0 }, { width: 200, height: 100 })).toEqual({ x: -100, y: -50, width: 200, height: 100 });
  });
  it("moves to the nearest clear spot when the point is taken", () => {
    const r = freeSpot([card("a", -100, -50)], { x: 0, y: 0 }, { width: 200, height: 100 });
    const overlaps = r.x < 100 + 24 && r.x + r.width > -100 - 24 && r.y < 50 + 24 && r.y + r.height > -50 - 24;
    expect(overlaps).toBe(false);
  });
  it("lets a card land inside a group", () => {
    const group: CanvasNode = { id: "g", type: "group", x: -500, y: -500, width: 1000, height: 1000 };
    expect(freeSpot([group], { x: 0, y: 0 }, { width: 200, height: 100 }).x).toBe(-100);
  });
});

describe("note cards", () => {
  it("store notes with .md and canvases as they are", () => {
    expect(fileFor("Folder/Plan")).toBe("Folder/Plan.md");
    expect(fileFor("Boards/Map.canvas")).toBe("Boards/Map.canvas");
  });
  it("find the note behind a card's path, ignoring case", () => {
    const ids = noteIdsByFile([{ id: "n1", path: "Folder/Plan" }]);
    expect(ids.get("folder/plan.md")).toBe("n1");
  });
});
