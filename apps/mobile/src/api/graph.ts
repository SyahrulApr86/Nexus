import type { GraphEdgeData, GraphNodeData } from "@nexus/core/graph";
import type { Api } from "@/api/client";

/** GET /api/graph: every note, unresolved link targets as ghost nodes, and the resolved links. */
export type GraphData = {
  nodes: GraphNodeData[];
  edges: GraphEdgeData[];
  /** The server cut edges or tag rows off at its ceiling (very large vaults). */
  truncated?: boolean;
};

export const graphApi = {
  get: (api: Api) => api.request<GraphData>("/api/graph"),
};
