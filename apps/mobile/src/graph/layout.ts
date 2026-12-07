import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type ForceLink,
  type ForceManyBody,
  type ForceX,
  type ForceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import type { GraphViewModel, GroupColor, LabelMode } from "@nexus/core/graph";

/**
 * The graph's layout, without any drawing: the same d3-force simulation, warm start and node
 * placement as the web graph tab (apps/web/src/components/workspace/graph-view.tsx), so a vault
 * looks alike on both. The screen ticks it once per frame and records a picture of the result.
 */
export type GNode = SimulationNodeDatum & {
  id: string;
  name: string;
  ghost: boolean;
  degree: number;
  tagged: boolean;
  group: GroupColor | 0;
  x: number;
  y: number;
};
export type GLink = SimulationLinkDatum<GNode> & { source: GNode | string; target: GNode | string };
export type Display = { sizeByLinks: boolean; linkWidth: number; labels: LabelMode };
export type Forces = { centre: number; repel: number; linkDistance: number };

/** Above this many nodes the layout cools faster, collision is off and labels are rationed. */
export const BIG = 1500;

const structureKey = (v: GraphViewModel) =>
  `${v.nodes
    .map((n) => n.id)
    .sort()
    .join(",")}|${v.edges
    .map((e) => `${e.source}>${e.target}`)
    .sort()
    .join(",")}`;

export function radius(n: Pick<GNode, "degree">, sizeByLinks: boolean) {
  return sizeByLinks ? 3 + Math.sqrt(n.degree) * 1.5 : 4;
}

/** Starting zoom for a graph of this size, as on the web. */
export function startZoom(count: number) {
  return count < 15 ? 1.8 : count < 60 ? 1.3 : count > BIG ? 0.35 : 1;
}

export class GraphLayout {
  nodes: GNode[] = [];
  links: GLink[] = [];
  neighbors = new Map<string, Set<string>>();
  private structure = "";
  private readonly sim: Simulation<GNode, GLink>;
  display: Display;
  /** Positions kept across view changes (filters) and remounts. */
  private saved = new Map<string, { x: number; y: number; vx: number; vy: number }>();

  constructor(display: Display, forces: Forces, private readonly random: () => number = Math.random) {
    this.display = display;
    this.sim = forceSimulation<GNode, GLink>([])
      .force("link", forceLink<GNode, GLink>([]).id((d) => d.id).distance(forces.linkDistance).strength(0.6))
      .force("charge", forceManyBody<GNode>().strength(-forces.repel).theta(0.9))
      .force("center", forceCenter(0, 0))
      .force("x", forceX<GNode>(0).strength(forces.centre * 0.2))
      .force("y", forceY<GNode>(0).strength(forces.centre * 0.2))
      .stop();
  }

  /** True while the layout is still moving and wants another tick. */
  get moving() {
    return this.sim.alpha() > this.sim.alphaMin() || this.sim.alphaTarget() > 0;
  }

  /** One simulation step. */
  tick() {
    this.sim.tick();
  }

  /** Run the layout to rest at once (reduced motion, or a test). */
  settleNow() {
    const alpha = this.sim.alpha();
    if (alpha <= this.sim.alphaMin()) return;
    const ticks = Math.ceil(Math.log(this.sim.alphaMin() / alpha) / Math.log(1 - this.sim.alphaDecay()));
    this.sim.tick(Math.max(0, ticks));
    this.sim.alpha(0);
  }

  private settle(alpha: number) {
    const big = this.nodes.length > BIG;
    this.sim.alphaDecay(big ? 0.05 : 0.0228);
    // Collision is the costliest force and adds little when thousands of dots are a few pixels wide.
    this.sim.force("collide", big ? null : forceCollide<GNode>().radius((n) => radius(n, this.display.sizeByLinks) + 2));
    this.sim.alpha(alpha);
  }

  /** Take a new filtered view: keeps everyone who stays where they are; new nodes start by a neighbour. */
  setView(v: GraphViewModel): "same" | "moved" {
    const degree = new Map<string, number>();
    for (const e of v.edges) {
      degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
      degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
    }
    const key = structureKey(v);
    if (key === this.structure) {
      const byId = new Map(v.nodes.map((n) => [n.id, n]));
      for (const n of this.nodes) {
        const d = byId.get(n.id)!;
        n.name = d.name;
        n.ghost = d.ghost;
        n.tagged = v.tagged.has(n.id);
        n.group = v.colors.get(n.id) ?? 0;
      }
      return "same";
    }
    this.structure = key;
    for (const n of this.nodes) this.saved.set(n.id, { x: n.x, y: n.y, vx: n.vx ?? 0, vy: n.vy ?? 0 });
    const firstBuild = this.saved.size === 0;
    let placed = 0;
    const next = v.nodes.map((d) => {
      const p = this.saved.get(d.id);
      if (p) placed++;
      const n: GNode = {
        id: d.id,
        name: d.name,
        ghost: d.ghost,
        degree: degree.get(d.id) ?? 0,
        tagged: v.tagged.has(d.id),
        group: v.colors.get(d.id) ?? 0,
        x: p ? p.x : NaN,
        y: p ? p.y : NaN,
        vx: p?.vx,
        vy: p?.vy,
      };
      return n;
    });
    // A new node starts next to a neighbour that already has a place, not at the centre.
    const byId = new Map(next.map((n) => [n.id, n]));
    const at = new Map(next.filter((n) => !Number.isNaN(n.x)).map((n) => [n.id, n]));
    for (const e of v.edges) {
      const s = byId.get(e.source)!;
      const t = byId.get(e.target)!;
      const [lonely, anchor] = Number.isNaN(s.x) ? [s, at.get(t.id)] : Number.isNaN(t.x) ? [t, at.get(s.id)] : [null, undefined];
      if (lonely && anchor) {
        lonely.x = anchor.x + (this.random() - 0.5) * 40;
        lonely.y = anchor.y + (this.random() - 0.5) * 40;
        at.set(lonely.id, lonely);
      }
    }
    // d3 places nodes without a position on its phyllotaxis spiral: leave them undefined for it.
    for (const n of next)
      if (Number.isNaN(n.x)) {
        delete (n as Partial<GNode>).x;
        delete (n as Partial<GNode>).y;
      }
    this.nodes = next;
    this.links = v.edges.map((e) => ({ source: e.source, target: e.target }));
    this.neighbors = new Map();
    for (const e of v.edges) {
      if (!this.neighbors.has(e.source)) this.neighbors.set(e.source, new Set());
      if (!this.neighbors.has(e.target)) this.neighbors.set(e.target, new Set());
      this.neighbors.get(e.source)!.add(e.target);
      this.neighbors.get(e.target)!.add(e.source);
    }
    this.sim.nodes(this.nodes);
    this.sim.force<ForceLink<GNode, GLink>>("link")!.links(this.links);
    this.settle(firstBuild || placed === 0 ? 1 : placed === this.nodes.length ? 0.1 : 0.3);
    return "moved";
  }

  setDisplay(d: Display) {
    const resized = d.sizeByLinks !== this.display.sizeByLinks;
    this.display = d;
    if (resized) this.settle(0.2);
  }

  setForces(f: Forces) {
    this.sim.force<ForceLink<GNode, GLink>>("link")!.distance(f.linkDistance);
    this.sim.force<ForceManyBody<GNode>>("charge")!.strength(-f.repel);
    this.sim.force<ForceX<GNode>>("x")!.strength(f.centre * 0.2);
    this.sim.force<ForceY<GNode>>("y")!.strength(f.centre * 0.2);
    this.settle(0.4);
  }

  /** The node under a point in world units, within a finger's reach (`slop`, world units). */
  pick(x: number, y: number, slop: number): GNode | null {
    let best: GNode | null = null;
    let bestD = Infinity;
    for (const n of this.nodes) {
      const reach = radius(n, this.display.sizeByLinks) + slop;
      const dx = n.x - x;
      const dy = n.y - y;
      if (dx > reach || dx < -reach || dy > reach || dy < -reach) continue;
      const d = Math.hypot(dx, dy);
      if (d < reach && d < bestD) {
        best = n;
        bestD = d;
      }
    }
    return best;
  }

  /** Start dragging a node: it follows the finger and the layout around it stays warm. */
  grab(n: GNode, animate: boolean) {
    n.fx = n.x;
    n.fy = n.y;
    if (animate) this.sim.alphaTarget(0.3).alpha(Math.max(this.sim.alpha(), 0.3));
  }

  drag(n: GNode, x: number, y: number, animate: boolean) {
    n.fx = x;
    n.fy = y;
    if (!animate) {
      n.x = x;
      n.y = y;
    }
  }

  release(n: GNode) {
    n.fx = null;
    n.fy = null;
    this.sim.alphaTarget(0);
  }

  /** Bounds of every node, for "fit to screen". */
  bounds() {
    if (!this.nodes.length) return null;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const n of this.nodes) {
      if (n.x < x0) x0 = n.x;
      if (n.x > x1) x1 = n.x;
      if (n.y < y0) y0 = n.y;
      if (n.y > y1) y1 = n.y;
    }
    return { x0, y0, x1, y1 };
  }
}

/**
 * Which labels to draw at zoom `k`, the web's rules: all of them when the graph is small or zoomed
 * in, the hubs otherwise, and always the focused node and its neighbours.
 */
export function labelRule(count: number, k: number, labels: LabelMode) {
  const big = count > BIG;
  const all = labels === "always" ? (big ? k > 1.6 : count <= 60 || k > 1.2) : labels === "zoom" ? k > (big ? 2 : 1.4) : false;
  const hubs = labels === "always" && !big;
  return { all, hubs };
}

export const shortName = (name: string, full: boolean) => (full || name.length <= 28 ? name : `${name.slice(0, 26).trimEnd()}…`);
