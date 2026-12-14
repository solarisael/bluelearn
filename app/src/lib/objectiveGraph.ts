import type {
  GuideListItem,
  ObjectiveSnapshot,
  Walkthrough,
} from "@bluelearn/schemas";
import { nodeLabel } from "@/lib/objectiveSnapshot";

type GraphEdge = Walkthrough["edges"][number];

// What the reader needs beyond what the shared walkthrough renderer draws.
// guideSlug stays null for a request, and for a guide whose base has no slug,
// so neither ever gets an Open Guide link.
type ReaderNode = {
  guideSlug: string | null;
  isRequest: boolean;
  isTarget: boolean;
};

// Unlike the linear view, the graph includes skipped nodes. Publishing
// stores projected edges in drawn_edges alongside the curator's own edges.
export function buildObjectiveGraph(
  snapshot: Pick<ObjectiveSnapshot, "nodes" | "drawn_edges">,
  guides: Array<GuideListItem>
) {
  const edges: Array<GraphEdge> = [];
  const seenEdges = new Set<string>();

  for (const { from_node_id, to_node_id } of snapshot.drawn_edges) {
    const key = `${from_node_id}->${to_node_id}`;

    if (seenEdges.has(key)) continue;

    seenEdges.add(key);
    edges.push({ from_id: from_node_id, to_id: to_node_id });
  }

  const levels = prerequisiteDepths(
    snapshot.nodes.map((node) => node.id),
    edges
  );

  const guideBySlug = new Map(guides.map((guide) => [guide.slug, guide]));
  const nodes = new Map<string, ReaderNode>();

  const walkthroughNodes = snapshot.nodes.map((node) => {
    const isRequest = node.guide_base_id === null;
    const guide = node.slug ? guideBySlug.get(node.slug) : undefined;

    nodes.set(node.id, {
      guideSlug: isRequest ? null : node.slug,
      isRequest,
      isTarget: node.is_target,
    });

    return {
      id: node.id,
      // The walkthrough renderer keys nodes by slug, which requests lack.
      slug: node.id,
      title: nodeLabel(node),
      summary: isRequest ? node.summary : (guide?.summary ?? null),
      level: levels.get(node.id)!,
      duration_minutes: guide?.duration_minutes ?? 0,
      tags: guide?.tags ?? [],
    };
  });

  return {
    walkthrough: { nodes: walkthroughNodes, edges },
    nodes,
    defaultId: defaultTargetId(snapshot) ?? snapshot.nodes.at(0)?.id ?? null,
  };
}

// The reader opens where the curator pointed: the featured target, otherwise
// the first target in the curator's order, the same order the linear view uses.
export function defaultTargetId(snapshot: Pick<ObjectiveSnapshot, "nodes">) {
  const position = (node: ObjectiveSnapshot["nodes"][number]) =>
    node.target_position ?? Number.POSITIVE_INFINITY;

  return (
    snapshot.nodes
      .filter((node) => node.is_included && node.is_target)
      .sort(
        (a, b) =>
          Number(b.is_featured) - Number(a.is_featured) ||
          position(a) - position(b)
      )
      .at(0)?.id ?? null
  );
}

// Longest prerequisite path keeps every parent below its dependents, even when
// several targets share prerequisites or a node has several parents.
function prerequisiteDepths(ids: Array<string>, edges: Array<GraphEdge>) {
  const levels = new Map(ids.map((id) => [id, 0]));
  const remaining = new Map(ids.map((id) => [id, 0]));
  const dependents = new Map<string, Array<string>>();

  for (const edge of edges) {
    remaining.set(edge.to_id, remaining.get(edge.to_id)! + 1);

    const list = dependents.get(edge.from_id) ?? [];
    list.push(edge.to_id);
    dependents.set(edge.from_id, list);
  }

  const ready = ids.filter((id) => remaining.get(id) === 0);

  for (const id of ready) {
    for (const dependent of dependents.get(id) ?? []) {
      levels.set(
        dependent,
        Math.max(levels.get(dependent)!, levels.get(id)! + 1)
      );

      const count = remaining.get(dependent)! - 1;
      remaining.set(dependent, count);

      if (count === 0) ready.push(dependent);
    }
  }

  return levels;
}
