import { describe, expect, it } from "vitest";

import type {
  ObjectiveGraphData,
  ObjectiveGraphNode,
} from "@/types/contributions";
import type { GraphDirection } from "@/lib/graphDirection";
import { layoutObjectiveGraph } from "@/lib/objectiveGraphLayout";

const OPTIONS = { nodeWidth: 200, nodeSpacing: 300, levelSpacing: 150 };

const guide = (id: string): ObjectiveGraphNode => ({
  id,
  type: "guide",
  guideBaseId: id,
  guideSlug: id,
  title: id,
});

const request = (id: string): ObjectiveGraphNode => ({
  id,
  type: "guide_request",
  title: id,
  summary: id,
});

const edge = (source: string, target: string) => ({
  id: `${source}-${target}`,
  source,
  target,
});

function layout(graph: ObjectiveGraphData, direction: GraphDirection) {
  return new Map(
    layoutObjectiveGraph(graph, { ...OPTIONS, direction }).map((n) => [
      n.id,
      n.position,
    ])
  );
}

const CHAIN: ObjectiveGraphData = {
  nodes: [guide("goal"), request("middle"), guide("first")],
  edges: [edge("first", "middle"), edge("middle", "goal")],
};

describe("layoutObjectiveGraph direction", () => {
  it("reads left to right when horizontal: a prerequisite has the smaller x, every card the same y", () => {
    const at = layout(CHAIN, "horizontal");

    expect(at.get("first")!.x).toBeLessThan(at.get("middle")!.x);
    expect(at.get("middle")!.x).toBeLessThan(at.get("goal")!.x);
    expect(new Set(["first", "middle", "goal"].map((id) => at.get(id)!.y)))
      .toEqual(new Set([at.get("goal")!.y]));
  });

  it("reads top to bottom when vertical: a prerequisite has the smaller y, every card the same x", () => {
    const at = layout(CHAIN, "vertical");

    expect(at.get("first")!.y).toBeLessThan(at.get("middle")!.y);
    expect(at.get("middle")!.y).toBeLessThan(at.get("goal")!.y);
    expect(new Set(["first", "middle", "goal"].map((id) => at.get(id)!.x)))
      .toEqual(new Set([at.get("goal")!.x]));
  });

  it("lays the horizontal graph out as the vertical one turned on its diagonal", () => {
    const graphs: Array<ObjectiveGraphData> = [
      CHAIN,
      {
        nodes: ["t", "d", "a", "e", "b", "c", "x"].map(guide),
        edges: [edge("a", "b"), edge("b", "c"), edge("d", "e"), edge("a", "c")],
      },
    ];

    for (const graph of graphs) {
      const across = layout(graph, "horizontal");
      const down = layout(graph, "vertical");
      // Positions are top-left corners and only x is centred on the card.
      const half = OPTIONS.nodeWidth / 2;

      for (const node of graph.nodes) {
        expect(across.get(node.id)!.x + half).toBe(down.get(node.id)!.y);
        expect(across.get(node.id)!.y).toBe(down.get(node.id)!.x + half);
      }
    }
  });
});

describe.each(["horizontal", "vertical"] as const)(
  "layoutObjectiveGraph %s",
  (direction) => {
    const levelAxis = direction === "horizontal" ? "x" : "y";
    const acrossAxis = direction === "horizontal" ? "y" : "x";

    // level grows from prerequisite to goal; across spreads one level's cards.
    function positionsOf(graph: ObjectiveGraphData) {
      return new Map(
        [...layout(graph, direction)].map(([id, p]) => [
          id,
          { level: p[levelAxis], across: p[acrossAxis] },
        ])
      );
    }

    it("puts a request that a target needs before the target", () => {
      const positions = positionsOf({
        nodes: [guide("t"), request("r"), guide("g")],
        edges: [edge("r", "t")],
      });

      expect(positions.get("r")!.level).toBeLessThan(positions.get("t")!.level);
    });

    it("puts an existing guide that needs a request after the request", () => {
      const positions = positionsOf({
        nodes: [guide("g"), request("r")],
        edges: [edge("r", "g")],
      });

      expect(positions.get("g")!.level).toBeGreaterThan(
        positions.get("r")!.level
      );
    });

    it("puts every node without edges on one level: nothing leads out of it", () => {
      const positions = positionsOf({
        nodes: [guide("g"), request("r"), guide("t")],
        edges: [],
      });

      expect(new Set([...positions.values()].map((p) => p.level)).size).toBe(
        1
      );
      expect(new Set([...positions.values()].map((p) => p.across)).size).toBe(
        3
      );
    });

    it("moves a node off the last level once an edge leads out of it", () => {
      const nodes = [guide("g"), request("r"), guide("t")];
      const loose = positionsOf({ nodes, edges: [] });
      const linked = positionsOf({ nodes, edges: [edge("t", "g")] });

      expect(loose.get("t")!.level).toBe(loose.get("g")!.level);
      expect(linked.get("t")!.level).toBeLessThan(linked.get("g")!.level);
    });

    it("orders a level guide, request, target, then by input order", () => {
      const positions = positionsOf({
        nodes: [
          guide("x"),
          request("r"),
          guide("y2"),
          guide("y1"),
          guide("a"),
          guide("z"),
        ],
        edges: [
          edge("a", "x"),
          edge("a", "r"),
          edge("a", "y2"),
          edge("a", "y1"),
          edge("r", "z"),
          edge("y2", "z"),
          edge("y1", "z"),
        ],
      });

      const level = ["y2", "y1", "r", "x"].map((id) => positions.get(id)!);
      expect(new Set(level.map((p) => p.level)).size).toBe(1);
      expect(level.map((p) => p.across)).toEqual(
        [...level.map((p) => p.across)].sort((a, b) => a - b)
      );
    });

    it("puts a target on the last level even when nothing leads to it", () => {
      const positions = positionsOf({
        nodes: [guide("t"), guide("a"), guide("b"), guide("c")],
        edges: [edge("a", "b"), edge("b", "c")],
      });

      const targetLevel = positions.get("t")!.level;
      for (const id of ["a", "b", "c"]) {
        expect(targetLevel).toBeGreaterThanOrEqual(positions.get(id)!.level);
      }
      expect(targetLevel).toBeGreaterThan(positions.get("a")!.level);
    });

    it("gives two nodes on one level distinct places across it", () => {
      const positions = positionsOf({
        nodes: [guide("a"), guide("b"), guide("c")],
        edges: [edge("a", "b"), edge("a", "c")],
      });

      expect(positions.get("b")!.level).toBe(positions.get("c")!.level);
      expect(positions.get("b")!.across).not.toBe(positions.get("c")!.across);
    });

    it("uses the longest path, not the shortest, to place a node", () => {
      const positions = positionsOf({
        nodes: [guide("a"), guide("b"), guide("c")],
        edges: [edge("a", "c"), edge("a", "b"), edge("b", "c")],
      });

      expect(positions.get("c")!.level).toBeGreaterThan(
        positions.get("b")!.level
      );
    });

    it("lines loose nodes up with the deepest island's last level", () => {
      const positions = positionsOf({
        nodes: [guide("a"), guide("b"), guide("c"), guide("g"), request("r")],
        edges: [edge("a", "b"), edge("b", "c")],
      });

      expect(positions.get("g")!.level).toBe(positions.get("c")!.level);
      expect(positions.get("r")!.level).toBe(positions.get("c")!.level);
      expect(positions.get("g")!.across).toBeGreaterThan(
        positions.get("a")!.across
      );
    });
  }
);

describe("layoutObjectiveGraph islands", () => {
  it("stands two edge groups and a loose node side by side, last levels aligned, centred on x = 0", () => {
    const nodes = [
      guide("t"),
      guide("d"),
      guide("a"),
      guide("e"),
      guide("b"),
      guide("c"),
    ];
    const edges = [edge("a", "b"), edge("b", "c"), edge("d", "e")];
    const positions = layout({ nodes, edges }, "vertical");
    const at = (id: string) => positions.get(id)!;

    // Each block is one nodeSpacing (300) wide, with a 300 gap: centres -600, 0, 600.
    expect(at("d").x).toBe(-600 - 100);
    expect(at("a").x).toBe(-100);
    expect(at("t").x).toBe(600 - 100);

    expect([at("e").y, at("c").y, at("t").y]).toEqual([0, 0, 0]);
    expect(at("d").y).toBe(-150);
    expect(at("a").y).toBe(-300);

    const grown = layout(
      { nodes: [...nodes, guide("f")], edges: [...edges, edge("c", "f")] },
      "vertical"
    );
    expect(grown.get("d")!.x).toBe(at("d").x);
    expect(grown.get("a")!.x).toBe(at("a").x);
    expect(grown.get("t")!.x).toBe(at("t").x);
  });
});
