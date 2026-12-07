import { buildView, DEFAULT_SETTINGS, type GraphNodeData } from "@nexus/core/graph";
import { GraphLayout, labelRule, radius, startZoom } from "@/graph/layout";

const node = (id: string, path = `${id}.md`, ghost = false): GraphNodeData => ({ id, name: id, path, tags: [], ghost });
const data = {
  nodes: [node("a"), node("b"), node("c"), node("d")],
  edges: [
    { source: "a", target: "b" },
    { source: "b", target: "c" },
  ],
};
const display = { sizeByLinks: true, linkWidth: 1, labels: "always" as const };
const forces = { centre: 0.1, repel: 140, linkDistance: 56 };
let seed = 1;
const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

describe("GraphLayout", () => {
  it("lays the view out to rest, with links resolved to nodes", () => {
    const layout = new GraphLayout(display, forces, random);
    expect(layout.setView(buildView(data, DEFAULT_SETTINGS, null))).toBe("moved");
    expect(layout.moving).toBe(true);
    layout.settleNow();
    expect(layout.moving).toBe(false);
    for (const n of layout.nodes) {
      expect(Number.isFinite(n.x)).toBe(true);
      expect(Number.isFinite(n.y)).toBe(true);
    }
    expect(typeof layout.links[0].source).toBe("object");
    expect(layout.neighbors.get("b")).toEqual(new Set(["a", "c"]));
  });

  it("keeps everyone where they were when the same graph comes again, and only updates names", () => {
    const layout = new GraphLayout(display, forces, random);
    layout.setView(buildView(data, DEFAULT_SETTINGS, null));
    layout.settleNow();
    const before = layout.nodes.map((n) => [n.x, n.y]);
    const renamed = { ...data, nodes: data.nodes.map((n) => (n.id === "a" ? { ...n, name: "Alpha" } : n)) };
    expect(layout.setView(buildView(renamed, DEFAULT_SETTINGS, null))).toBe("same");
    expect(layout.nodes.find((n) => n.id === "a")!.name).toBe("Alpha");
    expect(layout.nodes.map((n) => [n.x, n.y])).toEqual(before);
    expect(layout.moving).toBe(false);
  });

  it("starts a new node next to the neighbour it links to", () => {
    const layout = new GraphLayout(display, forces, random);
    layout.setView(buildView(data, DEFAULT_SETTINGS, null));
    layout.settleNow();
    const c = layout.nodes.find((n) => n.id === "c")!;
    const grown = { nodes: [...data.nodes, node("e")], edges: [...data.edges, { source: "c", target: "e" }] };
    layout.setView(buildView(grown, DEFAULT_SETTINGS, null));
    const e = layout.nodes.find((n) => n.id === "e")!;
    expect(Math.abs(e.x - c.x)).toBeLessThanOrEqual(20);
    expect(Math.abs(e.y - c.y)).toBeLessThanOrEqual(20);
  });

  it("picks the dot under a finger within reach, the nearest one first", () => {
    const layout = new GraphLayout(display, forces, random);
    layout.setView(buildView(data, DEFAULT_SETTINGS, null));
    layout.settleNow();
    const b = layout.nodes.find((n) => n.id === "b")!;
    expect(layout.pick(b.x + 3, b.y - 2, 10)?.id).toBe("b");
    expect(layout.pick(b.x + 500, b.y, 10)).toBeNull();
  });

  it("drags a node: it follows the finger while held and is let go after", () => {
    const layout = new GraphLayout(display, forces, random);
    layout.setView(buildView(data, DEFAULT_SETTINGS, null));
    layout.settleNow();
    const d = layout.nodes.find((n) => n.id === "d")!;
    layout.grab(d, false);
    layout.drag(d, 300, 400, false);
    expect([d.x, d.y, d.fx, d.fy]).toEqual([300, 400, 300, 400]);
    layout.release(d);
    expect(d.fx).toBeNull();
  });

  it("frames the graph from its bounds", () => {
    const layout = new GraphLayout(display, forces, random);
    expect(layout.bounds()).toBeNull();
    layout.setView(buildView(data, DEFAULT_SETTINGS, null));
    layout.settleNow();
    const b = layout.bounds()!;
    expect(b.x1).toBeGreaterThan(b.x0);
  });
});

describe("graph display rules (as on the web)", () => {
  it("sizes dots by links", () => {
    expect(radius({ degree: 0 }, true)).toBe(3);
    expect(radius({ degree: 4 }, true)).toBe(6);
    expect(radius({ degree: 9 }, false)).toBe(4);
  });
  it("chooses the starting zoom from the graph's size", () => {
    expect(startZoom(10)).toBe(1.8);
    expect(startZoom(40)).toBe(1.3);
    expect(startZoom(500)).toBe(1);
    expect(startZoom(3000)).toBe(0.35);
  });
  it("rations labels on big graphs and when zoomed out", () => {
    expect(labelRule(40, 1, "always")).toEqual({ all: true, hubs: true });
    expect(labelRule(200, 1, "always")).toEqual({ all: false, hubs: true });
    expect(labelRule(2000, 1.7, "always")).toEqual({ all: true, hubs: false });
    expect(labelRule(200, 1.5, "zoom").all).toBe(true);
    expect(labelRule(200, 3, "hover")).toEqual({ all: false, hubs: false });
  });
});
