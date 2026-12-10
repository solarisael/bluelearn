import { describe, expect, it } from "vitest";
import type { ObjectiveSnapshotNode, Walkthrough } from "@bluelearn/schemas";
import type { AtlasObjective } from "@/lib/placementAtlas/placementAtlas";
import {
  atlasDistances,
  buildPlacementAtlas,
  editableAtlasEdge,
} from "@/lib/placementAtlas/placementAtlas";

function node(id: string, base: string | null): ObjectiveSnapshotNode {
  return {
    id,
    guide_base_id: base,
    guide_id: base === null ? null : `${id}-variant`,
    slug: base === null ? null : `${id}-slug`,
    title: base ?? "Request",
    summary: null,
    request_id: base === null ? "shared-request" : null,
    is_target: false,
    is_included: true,
    is_featured: false,
    target_position: null,
    note: null,
  };
}

function walked(id: string): Walkthrough["nodes"][number] {
  return {
    id,
    slug: id,
    title: id,
    level: 1,
    summary: null,
    duration_minutes: 2,
    tags: [],
  };
}

function fixture() {
  const first = {
    id: "first",
    snapshot: {
      nodes: [node("a1", "a"), node("b1", "b"), node("r", null)],
      drawn_edges: [
        { from_node_id: "a1", to_node_id: "b1" },
        { from_node_id: "b1", to_node_id: "r" },
      ],
      orders: [
        { target_node_id: "b1", node_id: "b1", position: 0 },
        { target_node_id: "b1", node_id: "a1", position: 1 },
      ],
    },
  } satisfies AtlasObjective & { snapshot: { orders: unknown } };
  const second: AtlasObjective = {
    id: "second",
    snapshot: {
      nodes: [
        node("a2", "a"),
        node("b2", "b"),
        node("c2", "c"),
        node("r", null),
      ],
      drawn_edges: [{ from_node_id: "a2", to_node_id: "c2" }],
      orders: [],
    },
  };
  const context = {
    anchorBaseId: "a",
    walkthrough: {
      nodes: ["a", "b", "c", "prerequisite", "follow-up"].map(walked),
      edges: [
        { from_id: "prerequisite", to_id: "a" },
        { from_id: "a", to_id: "b" },
        { from_id: "b", to_id: "c" },
        { from_id: "c", to_id: "follow-up" },
      ],
    },
  };

  return { first, second, context };
}

describe("placement atlas", () => {
  it("shares guide bases without confusing objective-local nodes or requests", () => {
    const { first, second, context } = fixture();
    const atlas = buildPlacementAtlas([first, second], [context]);
    const one = atlas.localToCanvas.get(first.id)!;
    const two = atlas.localToCanvas.get(second.id)!;
    const a = one.get("a1")!;

    expect(a).toBe(two.get("a2"));
    expect(
      atlas.walkthrough.nodes.filter((item) => item.id === a)
    ).toHaveLength(1);
    expect(atlas.canvasToLocal.get(second.id)?.get(a)).toBe("a2");
    expect(one.get("r")).not.toBe(two.get("r"));
    expect(atlas.walkthrough.nodes.map((item) => item.title)).toContain(
      "follow-up"
    );
    expect([...atlas.canvasToLocal.get(second.id)!.values()]).toEqual([
      "a2",
      "b2",
      "c2",
      "r",
    ]);
  });

  it("admits only an exact directed guide edge drawn by the selected objective", () => {
    const { first, second, context } = fixture();
    const atlas = buildPlacementAtlas([first, second], [context]);
    const local = atlas.localToCanvas.get(first.id)!;
    const a = local.get("a1")!;
    const b = local.get("b1")!;
    const c = atlas.localToCanvas.get(second.id)!.get("c2")!;

    expect(
      atlas.edges.find((edge) => edge.source === a && edge.target === b)
    ).toEqual({
      source: a,
      target: b,
      objectiveIds: new Set([first.id]),
      walkthroughAnchors: new Set(["a"]),
    });
    expect(editableAtlasEdge(atlas, first.id, a, b)).toBe(true);
    expect(editableAtlasEdge(atlas, second.id, a, b)).toBe(false);
    expect(editableAtlasEdge(atlas, first.id, b, a)).toBe(false);
    expect(editableAtlasEdge(atlas, first.id, b, local.get("r")!)).toBe(false);
    expect(editableAtlasEdge(atlas, second.id, b, c)).toBe(false);
    expect(atlas.walkthrough.edges).not.toContainEqual({
      from_id: b,
      to_id: a,
    });
  });

  it("keeps world layout independent of source arrival order and measures distance in both directions", () => {
    const { first, second, context } = fixture();
    const atlas = buildPlacementAtlas([first, second], [context]);
    const reversed = buildPlacementAtlas([second, first], [context]);
    const firstDistances = atlasDistances(atlas, first.id);
    const secondDistances = atlasDistances(atlas, second.id);
    const id = (title: string) =>
      atlas.walkthrough.nodes.find((item) => item.title === title)!.id;

    expect(atlas.walkthrough).toEqual(reversed.walkthrough);
    expect(firstDistances.get(id("prerequisite"))).toBe(1);
    expect(firstDistances.get(id("follow-up"))).toBe(2);
    expect(secondDistances.get(id("follow-up"))).toBe(1);
    expect(
      firstDistances.has(atlas.localToCanvas.get(second.id)!.get("r")!)
    ).toBe(false);
  });

  it("stands the cards of one level in the reading order of the first objective that orders them", () => {
    // Base ids are chosen so that id order and reading order disagree.
    const ordered = (
      id: string,
      steps: Array<string>,
      drawn_edges: AtlasObjective["snapshot"]["drawn_edges"] = [],
      unordered: Array<ObjectiveSnapshotNode> = []
    ): AtlasObjective => {
      const nodes = steps.map((base, at) => ({
        ...node(`${id}-${base}`, base),
        is_target: at === steps.length - 1,
      }));
      return {
        id,
        snapshot: {
          nodes: [...nodes, ...unordered],
          drawn_edges,
          orders: nodes.slice(0, -1).map((step, position) => ({
            target_node_id: nodes.at(-1)!.id,
            node_id: step.id,
            position,
          })),
        },
      };
    };
    const game = ordered("game", ["e", "c", "a", "d", "b"]);
    // Orders "d" too, but "game" comes first in atlas order.
    const shape = ordered(
      "shape",
      ["x", "d"],
      [{ from_node_id: "shape-x", to_node_id: "shape-d" }],
      [node("shape-0", "0")]
    );
    const atlas = buildPlacementAtlas([shape, game], []);
    const levelOf = (base: string) =>
      atlas.walkthrough.nodes.find((item) => item.id === `guide:${base}`)!
        .level;
    const firstLevel = atlas.walkthrough.nodes
      .filter((item) => item.level === 0)
      .map((item) => item.id);

    expect(
      firstLevel.filter((id) => ["e", "c", "a", "b"].includes(id.slice(6)))
    ).toEqual(["guide:e", "guide:c", "guide:a", "guide:b"]);
    expect(firstLevel.at(-1)).toBe("guide:0");
    expect(levelOf("d")).toBe(1);
    expect(atlas.walkthrough.edges).toEqual([
      { from_id: "guide:x", to_id: "guide:d" },
    ]);
    expect(buildPlacementAtlas([game, shape], []).walkthrough).toEqual(
      atlas.walkthrough
    );
  });
});
