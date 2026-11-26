import type { ObjectiveGraphData } from "@/types/contributions";
import type { GraphDirection } from "@/lib/graphDirection";
import { gridPoint } from "@/lib/graphDirection";
import { targetNodeIds } from "@/lib/objectiveGraphEdits";

type LayoutOptions = {
  direction: GraphDirection;
  nodeWidth: number;
  // Between neighbouring cards of one level, and between neighbouring levels.
  nodeSpacing: number;
  levelSpacing: number;
};

type NodePosition = {
  id: string;
  position: { x: number; y: number };
};

// In order along a level; a target of either type sorts last.
const KIND_ORDER = {
  guide: 0,
  guide_request: 1,
  target: 2,
};

// Prerequisites come first, on the left or on top. The last level of every
// island lines up at 0, so all targets end on one line. Islands stand side by
// side across the levels, the whole graph centred on 0 there. A card centres
// on its slot's x and hangs from its slot's y.
export function layoutObjectiveGraph(
  graph: ObjectiveGraphData,
  { direction, nodeWidth, nodeSpacing, levelSpacing }: LayoutOptions
): Array<NodePosition> {
  const levelById = longestPathLevels(graph);
  const islands = connectedIslands(graph);
  const inIsland = new Set(islands.flat());

  const levelSets = islands.map((ids) => {
    const levels = [...new Set(ids.map((id) => levelById.get(id)!))].sort(
      (a, b) => a - b
    );
    const indexByLevel = new Map(levels.map((level, rank) => [level, rank]));
    const levelIndexById = new Map(
      ids.map((id) => [id, indexByLevel.get(levelById.get(id)!)!])
    );
    return { ids, levelIndexById, levelCount: levels.length };
  });

  // A node with no edge is a target (see targetNodeIds), so it sits on the last level.
  const looseIds = graph.nodes
    .filter((n) => !inIsland.has(n.id))
    .map((n) => n.id);

  if (looseIds.length > 0) {
    const last = Math.max(1, ...levelSets.map((s) => s.levelCount)) - 1;
    const levelIndexById = new Map(looseIds.map((id) => [id, last]));
    levelSets.push({ ids: looseIds, levelIndexById, levelCount: last + 1 });
  }

  // sort is stable, so input order holds within a kind.
  const targets = targetNodeIds(graph);
  const kindOf = (n: ObjectiveGraphData["nodes"][number]) =>
    KIND_ORDER[targets.has(n.id) ? "target" : n.type];
  const byKind = [...graph.nodes].sort((a, b) => kindOf(a) - kindOf(b));

  const blocks = levelSets.map(({ ids, levelIndexById, levelCount }) => {
    const members = new Set(ids);
    const idsByLevel = new Map<number, Array<string>>();
    for (const node of byKind) {
      if (!members.has(node.id)) continue;
      const level = levelIndexById.get(node.id)!;
      idsByLevel.set(level, [...(idsByLevel.get(level) ?? []), node.id]);
    }
    const span =
      Math.max(...[...idsByLevel.values()].map((onLevel) => onLevel.length)) *
      nodeSpacing;
    return { idsByLevel, levelCount, span };
  });

  const totalSpan =
    blocks.reduce((sum, block) => sum + block.span, 0) +
    Math.max(0, blocks.length - 1) * nodeSpacing;
  let blockStart = -totalSpan / 2;

  return blocks.flatMap(({ idsByLevel, levelCount, span }) => {
    const blockCenter = blockStart + span / 2;
    blockStart += span + nodeSpacing;

    return [...idsByLevel].flatMap(([level, ids]) => {
      const start = blockCenter - (ids.length * nodeSpacing) / 2;

      return ids.map((id, index) => {
        const slot = gridPoint(direction, {
          level: (level - (levelCount - 1)) * levelSpacing,
          across: start + index * nodeSpacing + nodeSpacing / 2,
        });

        return { id, position: { x: slot.x - nodeWidth / 2, y: slot.y } };
      });
    });
  });
}

// Ordered by each island's earliest node, so an edge added inside one island
// never reorders the others.
function connectedIslands(graph: ObjectiveGraphData): Array<Array<string>> {
  const neighbours = new Map<string, Array<string>>(
    graph.nodes.map((n) => [n.id, []])
  );
  for (const edge of graph.edges) {
    const fromSource = neighbours.get(edge.source);
    const fromTarget = neighbours.get(edge.target);
    if (!fromSource || !fromTarget) continue;
    fromSource.push(edge.target);
    fromTarget.push(edge.source);
  }

  const seen = new Set<string>();
  const islands: Array<Array<string>> = [];
  for (const node of graph.nodes) {
    if (seen.has(node.id) || neighbours.get(node.id)!.length === 0) continue;
    const island: Array<string> = [];
    const queue = [node.id];
    seen.add(node.id);
    while (queue.length > 0) {
      const id = queue.pop()!;
      island.push(id);
      for (const next of neighbours.get(id)!) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    islands.push(island);
  }
  return islands;
}

function longestPathLevels(graph: ObjectiveGraphData) {
  const levelById = new Map(graph.nodes.map((n) => [n.id, 0]));

  // enough: a cycle lands on wrong levels, never errors. Once a cycle can reach
  // the canvas, detect it with a topological sort.
  for (let pass = 0; pass < graph.nodes.length; pass++) {
    let changed = false;

    for (const edge of graph.edges) {
      const sourceLevel = levelById.get(edge.source);
      const targetLevel = levelById.get(edge.target);
      if (sourceLevel === undefined || targetLevel === undefined) continue;

      if (targetLevel < sourceLevel + 1) {
        levelById.set(edge.target, sourceLevel + 1);
        changed = true;
      }
    }

    if (!changed) break;
  }

  return levelById;
}
