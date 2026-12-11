import type { Walkthrough } from "@bluelearn/schemas";

export type WalkthroughNode = Walkthrough["nodes"][number];

// Maps prerequisite -> dependent edges onto slugs, which is what xyflow keys
// nodes by. Returns both directions since hovering walks the DAG each way.
export function buildAdjacency(walkthroughData: Walkthrough) {
  const idToSlug = new Map(walkthroughData.nodes.map((n) => [n.id, n.slug]));

  const prereqs = new Map<string, Array<string>>();
  const dependents = new Map<string, Array<string>>();
  walkthroughData.nodes.forEach((n) => {
    prereqs.set(n.slug, []);
    dependents.set(n.slug, []);
  });

  walkthroughData.edges.forEach((edge) => {
    const from = idToSlug.get(edge.from_id);
    const to = idToSlug.get(edge.to_id);
    if (from && to) {
      prereqs.get(to)!.push(from);
      dependents.get(from)!.push(to);
    }
  });

  return { prereqs, dependents };
}

export function getTargetPrerequisiteWalkthrough(
  walkthroughData: Walkthrough,
  targetSlug: string
) {
  const target = walkthroughData.nodes.find((node) => node.slug === targetSlug);
  if (!target) return { nodes: [], edges: [] };

  const incoming = new Map<string, Array<string>>();
  for (const edge of walkthroughData.edges) {
    const prerequisites = incoming.get(edge.to_id);
    if (prerequisites) {
      prerequisites.push(edge.from_id);
    } else {
      incoming.set(edge.to_id, [edge.from_id]);
    }
  }

  const reachable = new Set([target.id]);
  const pending = [target.id];
  while (pending.length > 0) {
    const nodeId = pending.pop()!;
    for (const prerequisiteId of incoming.get(nodeId) ?? []) {
      if (!reachable.has(prerequisiteId)) {
        reachable.add(prerequisiteId);
        pending.push(prerequisiteId);
      }
    }
  }

  const nodes = walkthroughData.nodes.filter((node) => reachable.has(node.id));
  const nodeIds = new Set(nodes.map((node) => node.id));

  return {
    nodes,
    edges: walkthroughData.edges.filter(
      (edge) => nodeIds.has(edge.from_id) && nodeIds.has(edge.to_id)
    ),
  };
}

// Whether a longer path of arrows already leads from `source` to `target`.
export function isImplied(
  prereqs: ReadonlyMap<string, ReadonlyArray<string>>,
  source: string,
  target: string
) {
  const isAncestor = (ancestor: string, node: string): boolean => {
    const queue = [...(prereqs.get(node) ?? [])];
    const visited = new Set<string>(queue);

    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (curr === ancestor) return true;

      for (const p of prereqs.get(curr) ?? []) {
        if (!visited.has(p)) {
          visited.add(p);
          queue.push(p);
        }
      }
    }
    return false;
  };

  return (prereqs.get(target) ?? []).some(
    (other) => other !== source && isAncestor(source, other)
  );
}

// Prerequisite -> dependent arrows to draw. Unless every drawn arrow must
// stay, an arrow is dropped when another prerequisite of the same guide
// already leads back to its source, so only the closest dependency shows.
export function drawnArrows(
  walkthroughData: Walkthrough,
  preserveDrawnEdges: boolean
) {
  const { prereqs } = buildAdjacency(walkthroughData);

  const arrows: Array<{ source: string; target: string }> = [];
  for (const { slug } of walkthroughData.nodes) {
    for (const source of prereqs.get(slug) ?? []) {
      if (preserveDrawnEdges || !isImplied(prereqs, source, slug))
        arrows.push({ source, target: slug });
    }
  }

  return arrows;
}
