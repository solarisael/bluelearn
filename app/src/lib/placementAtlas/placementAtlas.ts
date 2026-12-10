import type { ObjectiveSnapshot, Walkthrough } from "@bluelearn/schemas";
import { defaultTargetId } from "@/lib/objectiveGraph";
import { buildSubObjectives, nodeLabel } from "@/lib/objectiveSnapshot";

export type AtlasObjective = {
  id: string;
  snapshot: Pick<ObjectiveSnapshot, "nodes" | "drawn_edges" | "orders">;
};

type AtlasEdge = {
  source: string;
  target: string;
  objectiveIds: Set<string>;
  walkthroughAnchors: Set<string>;
};

type AtlasWalkthrough = {
  anchorBaseId: string;
  walkthrough: Walkthrough;
};

type CanvasIds = ReadonlyMap<string, ReadonlyMap<string, string>>;

export type PlacementAtlas = {
  walkthrough: Walkthrough;
  localToCanvas: CanvasIds;
  canvasToLocal: CanvasIds;
  edges: ReadonlyArray<{
    source: string;
    target: string;
    objectiveIds: ReadonlySet<string>;
    walkthroughAnchors: ReadonlySet<string>;
  }>;
};

export const guideId = (baseId: string) => `guide:${baseId}`;
const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// The reading order of an objective: the sequence of the target its page
// opens on. A lone target gives no order.
export function readingOrder(
  snapshot: Pick<ObjectiveSnapshot, "nodes" | "orders">
) {
  const targetId = defaultTargetId(snapshot);
  const steps =
    buildSubObjectives(snapshot).find(({ target }) => target.id === targetId)
      ?.steps ?? [];

  return steps.length < 2 ? [] : steps.map((node) => node.id);
}

export function buildPlacementAtlas(
  objectives: ReadonlyArray<AtlasObjective>,
  contexts: ReadonlyArray<AtlasWalkthrough>
): PlacementAtlas {
  const nodes = new Map<string, Walkthrough["nodes"][number]>();
  const edgeByPair = new Map<string, AtlasEdge>();
  const localToCanvas = new Map<string, Map<string, string>>();
  // Where the first objective that orders a card puts it, so cards on one
  // level stand in reading order whichever objective is in view.
  const ranks = new Map<string, number>();
  const canvasToLocal = new Map<string, Map<string, string>>();

  function edgeFor(source: string, target: string) {
    const key = JSON.stringify([source, target]);
    let edge = edgeByPair.get(key);

    if (!edge) {
      edge = {
        source,
        target,
        objectiveIds: new Set(),
        walkthroughAnchors: new Set(),
      };
      edgeByPair.set(key, edge);
    }

    return edge;
  }

  for (const { id, snapshot } of [...objectives].sort((a, b) =>
    byId(a.id, b.id)
  )) {
    const localIds = new Map<string, string>();
    const canvasIds = new Map<string, string>();
    localToCanvas.set(id, localIds);
    canvasToLocal.set(id, canvasIds);

    for (const node of snapshot.nodes) {
      const canvasId =
        node.guide_base_id === null
          ? `request:${id}:${node.id}`
          : guideId(node.guide_base_id);
      localIds.set(node.id, canvasId);
      canvasIds.set(canvasId, node.id);

      if (!nodes.has(canvasId)) {
        nodes.set(canvasId, {
          id: canvasId,
          slug: canvasId,
          title: nodeLabel(node),
          summary: node.summary,
          level: 0,
          duration_minutes: 0,
          tags: [],
        });
      }
    }

    for (const edge of snapshot.drawn_edges) {
      const source = localIds.get(edge.from_node_id);
      const target = localIds.get(edge.to_node_id);

      if (source && target && source !== target) {
        edgeFor(source, target).objectiveIds.add(id);
      }
    }

    readingOrder(snapshot).forEach((nodeId, index) => {
      const canvasId = localIds.get(nodeId);
      if (canvasId && !ranks.has(canvasId)) ranks.set(canvasId, index);
    });
  }

  for (const { anchorBaseId, walkthrough } of [...contexts].sort((a, b) =>
    byId(a.anchorBaseId, b.anchorBaseId)
  )) {
    const visible = new Set<string>();
    for (const node of walkthrough.nodes) {
      // The RPC may return a base with no readable current revision.
      if (node.title == null) continue;
      const id = guideId(node.id);
      visible.add(id);

      if (!nodes.has(id)) nodes.set(id, { ...node, id, slug: id });
    }

    for (const edge of walkthrough.edges) {
      const source = guideId(edge.from_id);
      const target = guideId(edge.to_id);

      if (visible.has(source) && visible.has(target) && source !== target) {
        edgeFor(source, target).walkthroughAnchors.add(anchorBaseId);
      }
    }
  }

  const edges = [...edgeByPair.values()].sort(
    (a, b) => byId(a.source, b.source) || byId(a.target, b.target)
  );
  const rank = (id: string) => ranks.get(id) ?? Number.MAX_SAFE_INTEGER;
  const ids = [...nodes.keys()].sort((a, b) => rank(a) - rank(b) || byId(a, b));
  const levels = atlasLevels(ids, edges);

  return {
    localToCanvas,
    canvasToLocal,
    edges,
    walkthrough: {
      nodes: ids.map((id) => ({ ...nodes.get(id)!, level: levels.get(id)! })),
      edges: edges.map(({ source, target }) => ({
        from_id: source,
        to_id: target,
      })),
    },
  };
}

export function editableAtlasEdge(
  atlas: PlacementAtlas,
  objectiveId: string,
  source: string,
  target: string
) {
  return (
    source.startsWith("guide:") &&
    target.startsWith("guide:") &&
    atlas.edges.some(
      (edge) =>
        edge.source === source &&
        edge.target === target &&
        edge.objectiveIds.has(objectiveId)
    )
  );
}

// Context gets quieter with each hop in either direction; the rendered arrows
// keep their original direction. Unreachable nodes are omitted.
export function atlasDistances(atlas: PlacementAtlas, objectiveId: string) {
  const neighbours = new Map<string, Array<string>>();
  for (const node of atlas.walkthrough.nodes) neighbours.set(node.id, []);
  for (const { source, target } of atlas.edges) {
    neighbours.get(source)!.push(target);
    neighbours.get(target)!.push(source);
  }

  const queue = [...(atlas.canvasToLocal.get(objectiveId)?.keys() ?? [])];
  const distances = new Map(queue.map((id) => [id, 0]));
  for (const id of queue) {
    for (const next of neighbours.get(id)!) {
      if (distances.has(next)) continue;
      distances.set(next, distances.get(id)! + 1);
      queue.push(next);
    }
  }

  return distances;
}

function atlasLevels(ids: Array<string>, edges: Array<AtlasEdge>) {
  const levels = new Map(ids.map((id) => [id, 0]));
  const remaining = new Map(ids.map((id) => [id, 0]));
  const outgoing = new Map(ids.map((id) => [id, [] as Array<string>]));
  for (const { source, target } of edges) {
    outgoing.get(source)!.push(target);
    remaining.set(target, remaining.get(target)! + 1);
  }

  const ready = ids.filter((id) => remaining.get(id) === 0);
  for (const id of ready) {
    for (const next of outgoing.get(id)!) {
      const count = remaining.get(next)! - 1;
      remaining.set(next, count);
      levels.set(next, Math.max(levels.get(next)!, levels.get(id)! + 1));
      if (count === 0) ready.push(next);
    }
  }

  // Sources can disagree on order. Keep every arrow, even when the union is
  // cyclic; the blocked nodes retain their last level rather than dropping out.
  return levels;
}
