// @vitest-environment jsdom
import {
  act,
  render,
  renderHook,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type * as ReactType from "react";
import type * as XyflowReact from "@xyflow/react";
import type { Walkthrough } from "@bluelearn/schemas";
import type { GraphDirection } from "@/lib/graphDirection";
import type { Cell } from "@/lib/graph/placementGrid";
import type { GraphNodeData } from "@/lib/useGraphLayout";
import { ATLAS_SPACING } from "@/components/graph/GuideGraph";
import { GuideGraphNode } from "@/components/graph/GuideGraphNode";
import { LANE_GAP, routeGraphArrows } from "@/lib/graphArrowLanes";
import { clearLanes, makeRoom } from "@/lib/graph/placementGrid";
import { getTargetPrerequisiteWalkthrough } from "@/lib/graph/walkthroughArrows";
import { PORT_PITCH, useGraphLayout } from "@/lib/useGraphLayout";

vi.mock("@xyflow/react", async () => {
  const React = await vi.importActual<typeof ReactType>("react");
  const actual = await vi.importActual<typeof XyflowReact>("@xyflow/react");

  const useCollectionState = <TItem,>(initialValue: Array<TItem>) => {
    const [items, setItems] = React.useState(initialValue);
    return [items, setItems, vi.fn()] as const;
  };

  // Real change handling, so a drag reaches the hook the way xyflow sends it.
  const useNodesState = (initialValue: Array<XyflowReact.Node>) => {
    const [items, setItems] = React.useState(initialValue);
    const onChange = React.useCallback(
      (changes: Array<XyflowReact.NodeChange>) =>
        setItems((nodes) => actual.applyNodeChanges(changes, nodes)),
      []
    );
    return [items, setItems, onChange] as const;
  };

  return {
    ...actual,
    Handle: ({
      type,
      position,
      className,
    }: {
      type: string;
      position: string;
      className?: string;
    }) =>
      React.createElement("div", {
        "data-testid": `${type}-handle`,
        "data-position": position,
        className,
      }),
    MarkerType: { ArrowClosed: "arrow-closed" },
    Position: { Bottom: "bottom", Top: "top", Left: "left", Right: "right" },
    useEdgesState: useCollectionState,
    useNodesState,
  };
});

const walkthroughData: Walkthrough = {
  nodes: [
    {
      id: "prerequisite-id",
      slug: "prerequisite",
      title: "Prerequisite",
      level: 1,
      summary: null,
      duration_minutes: 10,
      tags: [],
    },
    {
      id: "target-id",
      slug: "target",
      title: "Target",
      level: 2,
      summary: null,
      duration_minutes: 10,
      tags: [],
    },
    {
      id: "follow-up-id",
      slug: "follow-up",
      title: "Follow-up",
      level: 3,
      summary: null,
      duration_minutes: 10,
      tags: [],
    },
  ],
  edges: [
    { from_id: "prerequisite-id", to_id: "target-id" },
    { from_id: "target-id", to_id: "follow-up-id" },
  ],
};

describe("walkthrough graph direction", () => {
  it("keeps objective curation on the target's prerequisite graph", () => {
    const prerequisiteWalkthrough = getTargetPrerequisiteWalkthrough(
      {
        ...walkthroughData,
        nodes: walkthroughData.nodes.map((node) =>
          node.slug === "follow-up" ? { ...node, level: 1 } : node
        ),
      },
      "target"
    );

    expect(prerequisiteWalkthrough.nodes.map((node) => node.slug)).toEqual([
      "prerequisite",
      "target",
    ]);
    expect(prerequisiteWalkthrough.edges).toEqual([
      { from_id: "prerequisite-id", to_id: "target-id" },
    ]);
    expect(
      getTargetPrerequisiteWalkthrough(walkthroughData, "missing")
    ).toEqual({ nodes: [], edges: [] });
  });

  const layoutOf = (direction: GraphDirection) =>
    renderHook(() =>
      useGraphLayout({
        walkthroughData,
        targetSlug: "target",
        hoveredGuide: null,
        nodeType: "walkthroughNode",
        direction,
        nodeWidth: 320,
        nodeSpacing: 240,
        levelSpacing: 560,
      })
    );

  it.each([
    ["horizontal", "x", "y"],
    ["vertical", "y", "x"],
  ] as const)(
    "goes %s: prerequisites come first on %s, and one card per level shares %s",
    async (direction, levelAxis, acrossAxis) => {
      const { result } = layoutOf(direction);

      await waitFor(() => expect(result.current.nodes).toHaveLength(3));

      const at = (slug: string) =>
        result.current.nodes.find((node) => node.id === slug)!.position;
      expect(at("prerequisite")[levelAxis]).toBeLessThan(
        at("target")[levelAxis]
      );
      expect(at("target")[levelAxis]).toBeLessThan(at("follow-up")[levelAxis]);
      expect(at("prerequisite")[acrossAxis]).toBe(at("follow-up")[acrossAxis]);
    }
  );

  it.each(["horizontal", "vertical"] as const)(
    "keeps a %s branch in place when disconnected guides join the atlas",
    (direction) => {
      const node = (slug: string, level: number) => ({
        ...walkthroughData.nodes[0],
        slug,
        id: slug,
        level,
      });
      const branch = [
        node("root", 0),
        node("a", 1),
        node("b", 1),
        node("tip", 2),
        node("upper-tip", 2),
      ];
      const edges = [
        { from_id: "root", to_id: "a" },
        { from_id: "root", to_id: "b" },
        { from_id: "root", to_id: "tip" },
        { from_id: "b", to_id: "tip" },
        { from_id: "root", to_id: "upper-tip" },
        { from_id: "a", to_id: "upper-tip" },
      ];
      const { result, rerender } = renderHook(
        ({ data }) =>
          useGraphLayout({
            walkthroughData: data,
            direction,
            targetSlug: "tip",
            hoveredGuide: null,
            nodeType: "walkthroughNode",
            nodeWidth: 160,
            levelSpacing: 380,
            nodeSpacing: 66,
            preserveDrawnEdges: true,
          }),
        { initialProps: { data: { nodes: branch, edges } } }
      );
      const centers = () =>
        new Map(
          result.current.nodes.map((n) => [
            n.id,
            (n.data as GraphNodeData).center,
          ])
        );
      const before = centers();
      rerender({
        data: { nodes: [node("loose", 0), ...branch, node("draft", 0)], edges },
      });
      const after = centers();
      const across = direction === "horizontal" ? "y" : "x";

      for (const [id, center] of before) expect(after.get(id)).toEqual(center);
      expect(after.get("b")![across]).not.toBe(after.get("a")![across]);
      expect(after.get("tip")![across]).toBe(after.get("b")![across]);
      expect(after.get("upper-tip")![across]).toBeLessThan(
        after.get("a")![across]
      );
      expect(after.get("loose")![across]).toBeGreaterThan(
        after.get("b")![across]
      );
    }
  );

  it("stands the cards of one level of a branch in the order the nodes arrive, not the order of the arrows", () => {
    const node = (slug: string, level: number) => ({
      ...walkthroughData.nodes[0],
      slug,
      id: slug,
      level,
    });
    const data = {
      nodes: [node("root", 0), node("second", 1), node("first", 1)],
      edges: [
        { from_id: "root", to_id: "first" },
        { from_id: "root", to_id: "second" },
      ],
    };
    const { result } = renderHook(() =>
      useGraphLayout({
        walkthroughData: data,
        direction: "horizontal",
        targetSlug: "root",
        hoveredGuide: null,
        nodeType: "walkthroughNode",
        nodeWidth: 160,
        levelSpacing: 380,
        nodeSpacing: 66,
        preserveDrawnEdges: true,
      })
    );
    const across = (slug: string) =>
      (result.current.nodes.find((n) => n.id === slug)!.data as GraphNodeData)
        .center.y;

    expect(across("second")).toBeLessThan(across("first"));
  });

  it.each(["horizontal", "vertical"] as const)(
    "draws every %s edge with square corners",
    async (direction) => {
      const { result } = layoutOf(direction);

      await waitFor(() => expect(result.current.edges).toHaveLength(2));

      expect(result.current.edges.map((edge) => edge.type)).toEqual([
        "step",
        "step",
      ]);
    }
  );

  it("centres a measured card on its slot along both axes, and only then calls the layout settled", async () => {
    const { result } = layoutOf("horizontal");
    await waitFor(() => expect(result.current.nodes).toHaveLength(3));
    expect(result.current.isLayoutSettled).toBe(false);

    const sizes: Record<string, { width: number; height: number }> = {
      prerequisite: { width: 300, height: 120 },
      target: { width: 420, height: 180 },
      "follow-up": { width: 260, height: 90 },
    };
    act(() =>
      result.current.setNodes((nodes) =>
        nodes.map((node) => ({ ...node, measured: sizes[node.id] }))
      )
    );

    await waitFor(() => expect(result.current.isLayoutSettled).toBe(true));
    const centres = result.current.nodes.map((node) => {
      const { width, height } = sizes[node.id];
      return {
        x: node.position.x + width / 2,
        y: node.position.y + height / 2,
      };
    });
    // Cards of different sizes on one row share a centre line.
    expect(new Set(centres.map((c) => c.y)).size).toBe(1);
    expect(new Set(centres.map((c) => c.x)).size).toBe(3);
  });

  it("gives distinct edge IDs to hyphen-colliding slug pairs", async () => {
    const collisionWalkthrough: Walkthrough = {
      nodes: ["a-b", "a", "c", "b-c"].map((slug, index) => ({
        id: slug,
        slug,
        title: slug,
        level: index < 2 ? 1 : 2,
        summary: null,
        duration_minutes: 10,
        tags: [],
      })),
      edges: [
        { from_id: "a-b", to_id: "c" },
        { from_id: "a", to_id: "b-c" },
      ],
    };
    const { result } = renderHook(() =>
      useGraphLayout({
        walkthroughData: collisionWalkthrough,
        targetSlug: "c",
        hoveredGuide: null,
        nodeType: "walkthroughNode",
        direction: "vertical",
        nodeWidth: 320,
        nodeSpacing: 560,
        levelSpacing: 350,
      })
    );

    await waitFor(() => expect(result.current.edges).toHaveLength(2));

    expect(
      result.current.edges.map(({ source, target }) => [source, target])
    ).toEqual([
      ["a-b", "c"],
      ["a", "b-c"],
    ]);
    expect(new Set(result.current.edges.map((edge) => edge.id)).size).toBe(2);
  });

  const nodeData = (direction: GraphDirection): GraphNodeData => ({
    title: "Target",
    level: 2,
    summary: null,
    duration_minutes: 10,
    tags: [],
    isTarget: true,
    isHovered: false,
    isDimmed: false,
    direction,
    center: { x: 0, y: 0 },
  });

  it.each([
    ["horizontal", "left", "right"],
    ["vertical", "top", "bottom"],
  ] as const)(
    "puts a %s card's way in on the %s and its way out on the %s, the pill offset toward that side",
    (direction, inSide, outSide) => {
      const { container } = render(
        <GuideGraphNode data={nodeData(direction)} isSelected={false} />
      );
      const target = within(container).getByTestId("target-handle");
      const source = within(container).getByTestId("source-handle");

      expect(target.dataset.position).toBe(inSide);
      expect(source.dataset.position).toBe(outSide);
      expect(target.classList).toContain(`-${inSide}-1`);
      expect(source.classList).toContain(`-${outSide}-1`);
      expect(target.classList).not.toContain(`-${outSide}-1`);
      expect(source.classList).not.toContain(`-${inSide}-1`);
    }
  );

  // Handles and Card are both positioned with no z-index. The later one in the
  // DOM paints on top and takes the click.
  it("paints both handles over the card, with the pill and with a replacement dot", () => {
    const paintsOverCard = (container: HTMLElement, handle: HTMLElement) =>
      Boolean(
        container
          .querySelector('[data-slot="card"]')!
          .compareDocumentPosition(handle) & Node.DOCUMENT_POSITION_FOLLOWING
      );

    const plain = render(
      <GuideGraphNode data={nodeData("horizontal")} isSelected={false} />
    );
    const dotted = render(
      <GuideGraphNode
        data={nodeData("horizontal")}
        isSelected={false}
        handleClassName="canvas-dot"
      />
    );

    for (const { container } of [plain, dotted]) {
      for (const id of ["target-handle", "source-handle"]) {
        expect(
          paintsOverCard(container, within(container).getByTestId(id))
        ).toBe(true);
      }
    }
    const dottedTarget = within(dotted.container).getByTestId("target-handle");
    expect(dottedTarget.className).toBe("canvas-dot");
    expect(dottedTarget.dataset.position).toBe("left");
    expect(
      within(plain.container).getByTestId("target-handle").className
    ).not.toBe("canvas-dot");
  });
});

// The new guide's card on a placement map. It may be dragged, and rests at
// its dock place whenever it is not in the hand.
describe("docked draft card", () => {
  const guide = (slug: string, level: number) => ({
    id: slug,
    slug,
    title: slug,
    level,
    summary: null,
    duration_minutes: 10,
    tags: [],
  });
  // Levels 1 and 2 hold two lanes each, so the dock place has neighbours.
  const atlas: Walkthrough = {
    nodes: [
      guide("root", 0),
      guide("a", 1),
      guide("b", 1),
      guide("tip", 2),
      guide("side", 2),
      guide("draft", 1),
    ],
    edges: [
      { from_id: "root", to_id: "a" },
      { from_id: "root", to_id: "b" },
      { from_id: "a", to_id: "tip" },
      { from_id: "b", to_id: "side" },
    ],
  };
  // A compact card is 160px wide; a two-line title makes it 54px tall.
  const card = { width: 160, height: 54 };

  type DockProps = {
    direction: GraphDirection;
    besideId: string;
    beforeId?: string;
  };

  const mapOf = (
    direction: GraphDirection,
    besideId: string,
    beforeId?: string
  ) => {
    const initialProps: DockProps = { direction, besideId, beforeId };

    return renderHook(
      (props: DockProps) =>
        useGraphLayout({
          walkthroughData: atlas,
          targetSlug: "draft",
          hoveredGuide: null,
          nodeType: "comparisonNode",
          direction: props.direction,
          nodeWidth: card.width,
          ...ATLAS_SPACING[props.direction],
          preserveDrawnEdges: true,
          dock: {
            nodeId: "draft",
            besideId: props.besideId,
            beforeId: props.beforeId,
          },
        }),
      { initialProps }
    );
  };

  type Layout = ReturnType<typeof mapOf>["result"];

  const measure = async (result: Layout) => {
    await waitFor(() => expect(result.current.nodes).toHaveLength(6));
    act(() =>
      result.current.setNodes((nodes) =>
        nodes.map((node) => ({ ...node, measured: card }))
      )
    );
    await waitFor(() => expect(result.current.isLayoutSettled).toBe(true));
  };

  const box = (result: Layout, id: string) => {
    const { position } = result.current.nodes.find((n) => n.id === id)!;
    return { ...position, ...card };
  };

  // A card's own cell, before anything made way for the draft.
  const home = (result: Layout, id: string) => {
    const { x, y } = (
      result.current.nodes.find((n) => n.id === id)!.data as GraphNodeData
    ).center;
    return { x: x - card.width / 2, y: y - card.height / 2 };
  };

  // `cells` levels and `rows` rows on from a card's own cell.
  const cellsOn = (
    result: Layout,
    direction: GraphDirection,
    id: string,
    cells: number,
    rows = 0
  ) => {
    const { x, y } = home(result, id);
    const { nodeSpacing, levelSpacing } = ATLAS_SPACING[direction];

    return direction === "horizontal"
      ? { x: x + cells * levelSpacing, y: y + rows * nodeSpacing }
      : { x: x + rows * nodeSpacing, y: y + cells * levelSpacing };
  };

  // Where the draft rests after the anchor: the next level, the anchor's row.
  const dockPlace = (
    result: Layout,
    direction: GraphDirection,
    besideId: string
  ) => cellsOn(result, direction, besideId, 1);

  const sharesACell = (result: Layout) => {
    const corners = result.current.nodes.map(({ position }) =>
      JSON.stringify([Math.round(position.x), Math.round(position.y)])
    );
    return new Set(corners).size !== corners.length;
  };

  const drag = (result: Layout, position: { x: number; y: number }) => {
    act(() =>
      result.current.onNodesChange([
        { type: "position", id: "draft", position, dragging: true },
      ])
    );
    expect(box(result, "draft")).toMatchObject(position);
  };
  const letGo = (result: Layout, position: { x: number; y: number }) =>
    result.current.onNodesChange([
      { type: "position", id: "draft", position, dragging: false },
    ]);

  it.each(["horizontal", "vertical"] as const)(
    "goes %s back to the dock place when let go anywhere",
    async (direction) => {
      const { result } = mapOf(direction, "root");
      await measure(result);
      const place = dockPlace(result, direction, "root");
      await waitFor(() => expect(box(result, "draft")).toMatchObject(place));

      const released = { x: 913, y: -417 };
      drag(result, released);
      act(() => letGo(result, released));

      await waitFor(() => expect(box(result, "draft")).toMatchObject(place));
    }
  );

  it.each(["horizontal", "vertical"] as const)(
    "goes %s to the new anchor when the dock moves with the drop or after it",
    async (direction) => {
      const { result, rerender } = mapOf(direction, "root");
      await measure(result);

      const released = { x: 913, y: -417 };
      drag(result, released);
      act(() => {
        letGo(result, released);
        rerender({ direction, besideId: "tip" });
      });
      await waitFor(() =>
        expect(box(result, "draft")).toMatchObject(
          dockPlace(result, direction, "tip")
        )
      );

      drag(result, released);
      act(() => letGo(result, released));
      rerender({ direction, besideId: "a" });
      await waitFor(() =>
        expect(box(result, "draft")).toMatchObject(
          dockPlace(result, direction, "a")
        )
      );
    }
  );

  it("follows the dock when the map turns after a drop", async () => {
    const { result, rerender } = mapOf("horizontal", "tip");
    await measure(result);

    const released = { x: 913, y: -417 };
    drag(result, released);
    act(() => letGo(result, released));
    rerender({ direction: "vertical", besideId: "tip" });
    // A turn lays the cards out afresh, and xyflow measures them again.
    await measure(result);

    await waitFor(() =>
      expect(box(result, "draft")).toMatchObject(
        dockPlace(result, "vertical", "tip")
      )
    );
  });

  it.each(["horizontal", "vertical"] as const)(
    "keeps the %s dock after root clear of every other card",
    async (direction) => {
      const { result } = mapOf(direction, "root");
      await measure(result);
      await waitFor(() =>
        expect(box(result, "draft")).toMatchObject(
          dockPlace(result, direction, "root")
        )
      );
      const draft = box(result, "draft");

      for (const node of result.current.nodes) {
        if (node.id === "draft") continue;
        const other = box(result, node.id);
        const overlaps =
          draft.x < other.x + other.width &&
          other.x < draft.x + draft.width &&
          draft.y < other.y + other.height &&
          other.y < draft.y + draft.height;

        expect(overlaps, `draft overlaps ${node.id}`).toBe(false);
      }
    }
  );

  it.each(["horizontal", "vertical"] as const)(
    "stands %s between a and the next-level tip, with tip one level on",
    async (direction) => {
      const { result } = mapOf(direction, "a", "tip");
      await measure(result);

      await waitFor(() =>
        expect(box(result, "draft")).toMatchObject(home(result, "tip"))
      );
      expect(box(result, "tip")).toMatchObject(
        cellsOn(result, direction, "tip", 1)
      );
      expect(sharesACell(result)).toBe(false);
    }
  );

  it("keeps every card that is not in the way exactly where it stood", async () => {
    const { result } = mapOf("horizontal", "a", "tip");
    await measure(result);
    await waitFor(() =>
      expect(box(result, "tip")).toMatchObject(
        cellsOn(result, "horizontal", "tip", 1)
      )
    );

    for (const id of ["root", "a", "b", "side"]) {
      expect(box(result, id), id).toEqual({ ...home(result, id), ...card });
    }
  });

  it("returns the pushed cards when the draft is picked up, and pushes them again when it rests", async () => {
    const { result } = mapOf("horizontal", "root");
    await measure(result);
    // One row up moves a alone; one row down would move b too.
    const pushed = { a: cellsOn(result, "horizontal", "a", 0, -1) };
    await waitFor(() => expect(box(result, "a")).toMatchObject(pushed.a));
    expect(box(result, "b")).toMatchObject(home(result, "b"));

    const released = { x: 913, y: -417 };
    drag(result, released);
    await waitFor(() =>
      expect(box(result, "a")).toMatchObject(home(result, "a"))
    );
    expect(box(result, "b")).toMatchObject(home(result, "b"));

    act(() => letGo(result, released));
    await waitFor(() => expect(box(result, "a")).toMatchObject(pushed.a));
    expect(box(result, "b")).toMatchObject(home(result, "b"));
  });

  describe("with the read-first card beside the draft", () => {
    const GROUP = "read-first";
    // One title per line on a horizontal map; wide and two lines on a
    // vertical one.
    const groupCard = (direction: GraphDirection, guides: number) =>
      direction === "horizontal"
        ? {
            width: 160,
            height: 46 + 20 * Math.min(guides, 5) + (guides > 5 ? 20 : 0),
          }
        : { width: 336, height: 86 };
    const withGroup: Walkthrough = {
      ...atlas,
      nodes: [...atlas.nodes, guide(GROUP, 1)],
    };

    const mapWith = (
      direction: GraphDirection,
      besideId: string,
      group: boolean
    ) =>
      renderHook(
        (props: { besideId: string; group: boolean }) =>
          useGraphLayout({
            walkthroughData: props.group ? withGroup : atlas,
            targetSlug: "draft",
            hoveredGuide: null,
            nodeType: "comparisonNode",
            direction,
            nodeWidth: card.width,
            ...ATLAS_SPACING[direction],
            preserveDrawnEdges: true,
            dock: { nodeId: "draft", besideId: props.besideId },
            dockCompanion: props.group ? GROUP : undefined,
          }),
        { initialProps: { besideId, group } }
      );

    type Board = ReturnType<typeof mapWith>["result"];

    const settle = async (
      result: Board,
      direction: GraphDirection,
      guides: number
    ) => {
      await waitFor(() =>
        expect(result.current.nodes).toHaveLength(guides ? 7 : 6)
      );
      act(() =>
        result.current.setNodes((nodes) =>
          nodes.map((node) => ({
            ...node,
            measured: node.id === GROUP ? groupCard(direction, guides) : card,
          }))
        )
      );
      await waitFor(() => expect(result.current.isLayoutSettled).toBe(true));
    };

    const boxOf = (result: Board, id: string) => {
      const node = result.current.nodes.find((n) => n.id === id)!;
      return {
        ...node.position,
        width: node.measured!.width!,
        height: node.measured!.height!,
      };
    };

    const objectiveCards = (result: Board) =>
      Object.fromEntries(
        result.current.nodes
          .filter((n) => n.id !== "draft" && n.id !== GROUP)
          .map((n) => [n.id, n.position])
      );

    it.each(
      (["horizontal", "vertical"] as const).flatMap((direction) =>
        [1, 2, 5, 7].map((guides) => [direction, guides] as const)
      )
    )(
      "keeps the %s read-first card past the draft after root, %i guides, 28px off it and clear of every card",
      async (direction, guides) => {
        const { result } = mapWith(direction, "root", true);
        await settle(result, direction, guides);
        const draft = dockPlace(result, direction, "root");
        await waitFor(() =>
          expect(boxOf(result, "draft")).toMatchObject(draft)
        );
        const group = boxOf(result, GROUP);

        if (direction === "horizontal") {
          expect(group.x).toBe(draft.x);
          expect(group.y - (draft.y + card.height)).toBe(28);
        } else {
          expect(group.x - (draft.x + card.width)).toBe(28);
          expect(group.y + group.height / 2).toBe(draft.y + card.height / 2);
        }

        for (const node of result.current.nodes) {
          if (node.id === GROUP) continue;
          const other = boxOf(result, node.id);
          const overlaps =
            group.x < other.x + other.width &&
            other.x < group.x + group.width &&
            group.y < other.y + other.height &&
            other.y < group.y + group.height;

          expect(overlaps, `read-first card overlaps ${node.id}`).toBe(false);
        }
      }
    );

    it("moves only cards on the draft's level for the read-first card, and returns them when it goes", async () => {
      const { result, rerender } = mapWith("horizontal", "root", false);
      await settle(result, "horizontal", 0);
      const before = objectiveCards(result);
      const draftX = boxOf(result, "draft").x;

      rerender({ besideId: "root", group: true });
      await settle(result, "horizontal", 2);
      await waitFor(() => expect(objectiveCards(result)).not.toEqual(before));
      for (const [id, position] of Object.entries(objectiveCards(result))) {
        if (position.x !== draftX) expect(position, id).toEqual(before[id]);
      }

      rerender({ besideId: "root", group: false });
      await settle(result, "horizontal", 0);
      expect(result.current.nodes.some((n) => n.id === GROUP)).toBe(false);
      await waitFor(() => expect(objectiveCards(result)).toEqual(before));
    });
  });
});

// Making room for the draft on a grid of cells.
describe("makeRoom", () => {
  const cellsOf = (entries: Record<string, [number, number]>) =>
    new Map<string, Cell>(
      Object.entries(entries).map(([id, [level, row]]) => [id, { level, row }])
    );

  it("pushes the card on a taken cell one row on, and nothing else", () => {
    const cells = cellsOf({ x: [0, 0], y: [1, 0], z: [1, 2], w: [2, 0] });
    const followers = new Map([
      ["x", ["y"]],
      ["y", ["w"]],
    ]);

    const moved = makeRoom(cells, { level: 1, row: 0, rows: 1 }, followers);

    expect([...moved]).toEqual([["y", { level: 1, row: 1 }]]);
  });

  it("steps the card it goes before one level on, with each follower it lands on, and leaves no shared cell", () => {
    const cells = cellsOf({
      a: [0, 0],
      b: [1, 0],
      c: [2, 0],
      other: [3, 0],
      far: [4, 0],
    });
    const followers = new Map([
      ["a", ["b"]],
      ["b", ["c"]],
      ["c", ["far"]],
    ]);

    const moved = makeRoom(
      cells,
      { level: 1, row: 0, rows: 1 },
      followers,
      "b"
    );

    expect(Object.fromEntries(moved)).toEqual({
      b: { level: 2, row: 0 },
      c: { level: 3, row: 0 },
      other: { level: 3, row: 1 },
    });
    const taken = [
      "1:0",
      ...[...cells.keys()].map((id) => {
        const { level, row } = moved.get(id) ?? cells.get(id)!;
        return `${level}:${row}`;
      }),
    ];
    expect(new Set(taken).size).toBe(taken.length);
  });

  it("makes room in a 300-card grid in under 5 ms", () => {
    const cells = new Map<string, Cell>();
    const followers = new Map<string, Array<string>>();
    for (let level = 0; level < 20; level++) {
      for (let row = 0; row < 15; row++) {
        cells.set(`${level}:${row}`, { level, row });
        if (level < 19)
          followers.set(`${level}:${row}`, [`${level + 1}:${row}`]);
      }
    }

    makeRoom(cells, { level: 1, row: 0, rows: 3 }, followers, "1:0");
    const start = performance.now();
    const moved = makeRoom(
      cells,
      { level: 1, row: 0, rows: 3 },
      followers,
      "1:0"
    );
    const elapsed = performance.now() - start;

    expect(moved.size).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(5);
  });

  it("pushes the card in the draft's cell to the free side, not into three cards on the other", () => {
    const cells = cellsOf({ o: [1, 0], c1: [1, 1], c2: [1, 2], c3: [1, 3] });

    const moved = makeRoom(cells, { level: 1, row: 0, rows: 1 }, new Map());

    expect([...moved]).toEqual([["o", { level: 1, row: -1 }]]);
  });

  it("takes the next rows when both sides move as many cards and cross as many arrows", () => {
    const cells = cellsOf({ o: [1, 0] });

    const moved = makeRoom(cells, { level: 1, row: 0, rows: 1 }, new Map());

    expect([...moved]).toEqual([["o", { level: 1, row: 1 }]]);
  });

  it("takes the side where the moved card's arrows cross fewer others", () => {
    // u -> v runs across the cell below o's; up, p -> o runs beside it.
    const cells = cellsOf({ p: [0, 0], o: [1, 0], u: [0, 1], v: [2, -1] });
    const followers = new Map([
      ["p", ["o"]],
      ["u", ["v"]],
    ]);

    const moved = makeRoom(cells, { level: 1, row: 0, rows: 1 }, followers);

    expect([...moved]).toEqual([["o", { level: 1, row: -1 }]]);
  });

  it("gives the same cells for the same input, and no two cards share a cell", () => {
    const cells = new Map<string, Cell>();
    for (let level = 0; level < 5; level++) {
      for (let row = -2; row < 5; row++) {
        if ((level + row) % 3 !== 0)
          cells.set(`${level}:${row}`, { level, row });
      }
    }
    const followers = new Map<string, Array<string>>();
    for (const [id, { level, row }] of cells) {
      const next = `${level + 1}:${row}`;
      if (cells.has(next)) followers.set(id, [next]);
    }
    const place = { level: 2, row: 1, rows: 2 };

    const first = makeRoom(cells, place, followers, "2:1");
    const second = makeRoom(cells, place, followers, "2:1");

    expect([...second]).toEqual([...first]);
    const taken = ["2:1", "2:2"];
    for (const [id, cell] of cells) {
      const { level, row } = first.get(id) ?? cell;
      taken.push(`${level}:${row}`);
    }
    expect(new Set(taken).size).toBe(taken.length);
  });
});

describe("clearLanes", () => {
  const cellsOf = (entries: Record<string, [number, number]>) =>
    new Map<string, Cell>(
      Object.entries(entries).map(([id, [level, row]]) => [id, { level, row }])
    );
  const movedIn = (
    before: ReadonlyMap<string, Cell>,
    after: ReadonlyMap<string, Cell>
  ) =>
    Object.fromEntries(
      [...after].filter(
        ([id, { level, row }]) =>
          before.get(id)!.level !== level || before.get(id)!.row !== row
      )
    );
  const laneCells = (
    cells: ReadonlyMap<string, Cell>,
    lanes: ReturnType<typeof clearLanes>["lanes"]
  ) =>
    lanes.flatMap(({ source, target, row }) => {
      const keys = [];
      for (
        let level = cells.get(source)!.level + 1;
        level < cells.get(target)!.level;
        level++
      )
        keys.push(`${level}:${row}`);
      return keys;
    });

  it("clears the row of a level-skipping arrow: the card in it steps aside", () => {
    const cells = cellsOf({ s: [0, 0], t: [2, 0], x: [1, 0], y: [1, -1] });

    const { cells: placed, lanes } = clearLanes(cells, new Map([["s", ["t"]]]));

    expect(lanes).toEqual([{ source: "s", target: "t", row: 0 }]);
    expect(movedIn(cells, placed)).toEqual({ x: { level: 1, row: 1 } });
  });

  it("takes a free row between the arrow's ends and moves no card", () => {
    const cells = cellsOf({
      s: [0, 0],
      t: [3, 2],
      a: [1, 0],
      b: [2, 0],
      c: [1, 2],
      d: [2, 2],
    });

    const { cells: placed, lanes } = clearLanes(cells, new Map([["s", ["t"]]]));

    expect(lanes).toEqual([{ source: "s", target: "t", row: 1 }]);
    expect(movedIn(cells, placed)).toEqual({});
  });

  it("gives an arrow that a longer path implies no lane, and moves no card", () => {
    const cells = cellsOf({ s: [0, 0], m: [1, 1], t: [2, 0], x: [1, 0] });

    const { cells: placed, lanes } = clearLanes(
      cells,
      new Map([
        ["s", ["t", "m"]],
        ["m", ["t"]],
      ])
    );

    expect(lanes).toEqual([]);
    expect(movedIn(cells, placed)).toEqual({});
  });

  it("lets a later lane pass beside an earlier one, never through its cell", () => {
    const cells = cellsOf({
      short: [0, 1],
      "short-end": [2, 1],
      long: [0, 0],
      "long-end": [3, 1],
    });

    const { lanes } = clearLanes(
      cells,
      new Map([
        ["long", ["long-end"]],
        ["short", ["short-end"]],
      ])
    );

    expect(lanes).toEqual([
      { source: "short", target: "short-end", row: 1 },
      { source: "long", target: "long-end", row: 0 },
    ]);
  });

  it("steps a pushed card over a lane, never into it", () => {
    const cells = cellsOf({
      a: [0, 2],
      "a-end": [2, 2],
      b: [0, 1],
      "b-end": [2, 1],
      x: [1, 1],
    });

    const { cells: placed, lanes } = clearLanes(
      cells,
      new Map([
        ["a", ["a-end"]],
        ["b", ["b-end"]],
      ])
    );

    expect(lanes.map(({ row }) => row)).toEqual([2, 1]);
    expect(movedIn(cells, placed)).toEqual({ x: { level: 1, row: 3 } });
  });

  it("gives the same cells for the same arrows in any order, and lanes and cards never share a cell", () => {
    const cells = new Map<string, Cell>();
    for (let level = 0; level < 5; level++) {
      for (let row = -2; row < 5; row++) {
        if ((level + row) % 3 !== 0)
          cells.set(`${level}:${row}`, { level, row });
      }
    }
    const arrows: Array<[string, string]> = [];
    for (const [id, { level, row }] of cells) {
      for (const [far, across] of [
        [2, 0],
        [3, 1],
      ]) {
        const target = `${level + far}:${row + across}`;
        if (cells.has(target)) arrows.push([id, target]);
      }
    }
    const followersOf = (list: Array<[string, string]>) => {
      const followers = new Map<string, Array<string>>();
      for (const [from, to] of list)
        followers.set(from, [...(followers.get(from) ?? []), to]);
      return followers;
    };

    const first = clearLanes(cells, followersOf(arrows));
    const second = clearLanes(cells, followersOf([...arrows].reverse()));

    expect(first.lanes.length).toBeGreaterThan(1);
    expect([...second.cells].sort()).toEqual([...first.cells].sort());
    expect(second.lanes).toEqual(first.lanes);
    const lanes = laneCells(first.cells, first.lanes);
    const cards = [...first.cells.values()].map(
      ({ level, row }) => `${level}:${row}`
    );
    expect(new Set(lanes).size).toBe(lanes.length);
    expect(new Set(cards).size).toBe(cards.length);
    expect(lanes.filter((key) => cards.includes(key))).toEqual([]);
  });

  const laneCases: Array<
    [string, Record<string, [number, number]>, Record<string, Array<string>>]
  > = [
    [
      "past cards with no arrow across it",
      {
        sound: [0, 1],
        level: [3, 0],
        a: [1, 0],
        b: [1, 1],
        c: [2, 0],
        d: [2, 1],
      },
      { sound: ["level"], a: ["c"], b: ["d"], c: ["level"] },
    ],
    [
      "across the arrows of the card that stepped out of it",
      {
        sound: [0, 1],
        level: [3, 0],
        sprites: [0, 0],
        movement: [1, 0],
        animation: [1, 1],
        collisions: [2, 0],
      },
      {
        sound: ["level"],
        sprites: ["movement", "animation"],
        movement: ["collisions"],
        animation: ["collisions"],
        collisions: ["level"],
      },
    ],
  ];

  it.each(laneCases)(
    "lets the router run a cleared lane with at most two bends, %s",
    (_case, places, arrows) => {
      const cells = cellsOf(places);
      const followers = new Map(Object.entries(arrows));
      const { nodeSpacing, levelSpacing } = ATLAS_SPACING.horizontal;
      const card = { width: 160, height: 54 };

      const { cells: placed } = clearLanes(cells, followers);
      const cards = [...placed].map(([id, { level, row }]) => ({
        id,
        x: level * levelSpacing - card.width / 2,
        y: row * nodeSpacing - card.height / 2,
        ...card,
      }));
      const edges = [...followers].flatMap(([source, targets]) =>
        targets.map((target) => ({ id: `${source}>${target}`, source, target }))
      );
      const path = routeGraphArrows(cards, edges, "horizontal")
        .get("sound>level")!
        .slice(2)
        .split(" L ")
        .map((pair) => pair.split(" ").map(Number));
      let bends = 0;
      for (let i = 2; i < path.length; i++) {
        const before = path[i - 1][1] === path[i - 2][1];
        const after = path[i][1] === path[i - 1][1];
        if (before !== after) bends++;
      }

      expect(bends).toBeLessThanOrEqual(2);
    }
  );
});

// The objective page: arrows are routed between the cards the layout places.
describe("read-only graph spacing", () => {
  const node = (slug: string, level: number) => ({
    ...walkthroughData.nodes[0],
    id: slug,
    slug,
    level,
  });
  type Size = { width: number; height: number };

  // Measures every card the way xyflow would, then waits for it to rest.
  async function settledCards(
    data: Walkthrough,
    direction: GraphDirection,
    spacing: { nodeSpacing: number; levelSpacing: number },
    sizeOf: (n: XyflowReact.Node) => Size
  ) {
    const { result } = renderHook(() =>
      useGraphLayout({
        walkthroughData: data,
        targetSlug: data.nodes[0].slug,
        hoveredGuide: null,
        nodeType: "walkthroughNode",
        direction,
        nodeWidth: 160,
        ...spacing,
      })
    );
    await waitFor(() =>
      expect(result.current.nodes).toHaveLength(data.nodes.length)
    );
    act(() =>
      result.current.setNodes((nodes) =>
        nodes.map((n) => ({ ...n, measured: sizeOf(n) }))
      )
    );
    await waitFor(() => expect(result.current.isLayoutSettled).toBe(true));

    return {
      cards: result.current.nodes.map((n) => ({
        id: n.id,
        ...n.position,
        ...sizeOf(n),
      })),
      edges: result.current.edges,
    };
  }

  // A card grows along its port side to the length the layout asks for.
  const grownCard =
    (direction: GraphDirection) =>
    (n: XyflowReact.Node): Size => {
      const face = (n.data as GraphNodeData).faceLength ?? 0;

      return direction === "horizontal"
        ? { width: 160, height: Math.max(80, face) }
        : { width: Math.max(160, face), height: 80 };
    };

  const overlaps = (a: Size & XyflowReact.XYPosition, b: typeof a) =>
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height;

  it.each([
    ["horizontal", { nodeSpacing: 66, levelSpacing: 216 }],
    ["vertical", { nodeSpacing: 188, levelSpacing: 100 }],
  ] as const)(
    "routes a %s fan of 15 arrows with a pitch between ports and a lane between parallel runs",
    async (direction, spacing) => {
      const leaves = Array.from({ length: 15 }, (_, i) => node(`leaf-${i}`, 1));
      const data = {
        nodes: [node("hub", 0), ...leaves],
        edges: leaves.map((leaf) => ({ from_id: "hub", to_id: leaf.id })),
      };
      const { cards, edges } = await settledCards(
        data,
        direction,
        spacing,
        grownCard(direction)
      );
      const paths = routeGraphArrows(cards, edges, direction);
      const points = [...paths.values()].map((d) =>
        d
          .slice(2)
          .split(" L ")
          .map((pair) => pair.split(" ").map(Number) as [number, number])
      );

      expect(paths.size).toBe(15);

      const across = direction === "horizontal" ? 1 : 0;
      const ports = points.map((path) => path[0][across]).sort((a, b) => a - b);
      for (let i = 1; i < ports.length; i++)
        expect(ports[i] - ports[i - 1]).toBeGreaterThanOrEqual(PORT_PITCH);

      const runs = points.flatMap((path, arrow) =>
        path.slice(1).map(([x, y], i) => {
          const [px, py] = path[i];
          const axis = py === y ? 0 : 1;
          const [lo, hi] =
            axis === 0
              ? [px, x].sort((m, n) => m - n)
              : [py, y].sort((m, n) => m - n);

          return { arrow, axis, at: axis === 0 ? y : x, lo, hi };
        })
      );
      for (const a of runs) {
        for (const b of runs) {
          if (a.arrow >= b.arrow || a.axis !== b.axis) continue;
          if (a.hi < b.lo || b.hi < a.lo) continue;

          expect(Math.abs(a.at - b.at)).toBeGreaterThanOrEqual(LANE_GAP);
        }
      }
    }
  );

  it.each(["horizontal", "vertical"] as const)(
    "keeps a %s grown card clear of every card of its level",
    async (direction) => {
      const data = {
        nodes: [node("root", 0), node("a", 1), node("tall", 1), node("c", 1)],
        edges: ["a", "tall", "c"].map((id) => ({ from_id: "root", to_id: id })),
      };
      const { cards } = await settledCards(
        data,
        direction,
        { nodeSpacing: 240, levelSpacing: 560 },
        (n) =>
          n.id !== "tall"
            ? { width: 160, height: 80 }
            : direction === "horizontal"
              ? { width: 160, height: 420 }
              : { width: 400, height: 80 }
      );
      const tall = cards.find((card) => card.id === "tall")!;

      for (const card of cards) {
        if (card !== tall) expect(overlaps(card, tall)).toBe(false);
      }
    }
  );

  it.each(["horizontal", "vertical"] as const)(
    "leaves a %s chain of single arrows on today's grid",
    async (direction) => {
      const { cards } = await settledCards(
        walkthroughData,
        direction,
        { nodeSpacing: 240, levelSpacing: 560 },
        grownCard(direction)
      );
      const level = direction === "horizontal" ? "x" : "y";
      const across = direction === "horizontal" ? "y" : "x";

      cards.forEach((card, i) => {
        const centre = {
          x: card.x + card.width / 2,
          y: card.y + card.height / 2,
        };
        expect(centre[level]).toBe(i * 560);
        expect(centre[across]).toBe(0);
      });
    }
  );
});

describe("read-only card order", () => {
  const node = (slug: string, level: number) => ({
    ...walkthroughData.nodes[0],
    id: slug,
    slug,
    level,
  });
  const arrow = (from: string, to: string) => ({ from_id: from, to_id: to });
  type Point = { x: number; y: number };

  async function centres(data: Walkthrough, direction: GraphDirection) {
    const { result } = renderHook(() =>
      useGraphLayout({
        walkthroughData: data,
        targetSlug: data.nodes[0].slug,
        hoveredGuide: null,
        nodeType: "walkthroughNode",
        direction,
        nodeWidth: 160,
        nodeSpacing: 240,
        levelSpacing: 560,
      })
    );
    await waitFor(() =>
      expect(result.current.nodes).toHaveLength(data.nodes.length)
    );

    return new Map(
      result.current.nodes.map((n) => [n.id, (n.data as GraphNodeData).center])
    );
  }

  // Cards of each level on a plain grid, in the order the nodes arrive.
  function arrivalCentres(data: Walkthrough) {
    const levels = [...new Set(data.nodes.map((n) => n.level))].sort(
      (a, b) => a - b
    );
    const points = new Map<string, Point>();
    levels.forEach((level, at) => {
      const slugs = data.nodes.filter((n) => n.level === level);
      slugs.forEach((n, i) =>
        points.set(n.slug, { x: at, y: i - (slugs.length - 1) / 2 })
      );
    });
    return points;
  }

  function crossings(data: Walkthrough, points: Map<string, Point>) {
    const turn = (p: Point, q: Point, r: Point) =>
      Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
    let count = 0;
    data.edges.forEach((a, i) => {
      for (const b of data.edges.slice(i + 1)) {
        const ends = [a.from_id, a.to_id, b.from_id, b.to_id];
        if (new Set(ends).size < 4) continue;

        const [p, q, r, s] = ends.map((slug) => points.get(slug)!);
        if (
          turn(p, q, r) * turn(p, q, s) < 0 &&
          turn(r, s, p) * turn(r, s, q) < 0
        )
          count++;
      }
    });
    return count;
  }

  const orderAcross = (
    points: Map<string, Point>,
    slugs: Array<string>,
    direction: GraphDirection
  ) => {
    const across = direction === "horizontal" ? "y" : "x";
    return [...slugs].sort(
      (a, b) => points.get(a)![across] - points.get(b)![across]
    );
  };

  it.each(["horizontal", "vertical"] as const)(
    "uncrosses two %s levels whose arrows cross in arrival order",
    async (direction) => {
      const data = {
        nodes: [node("a", 0), node("b", 0), node("to-b", 1), node("to-a", 1)],
        edges: [arrow("a", "to-a"), arrow("b", "to-b")],
      };
      const points = await centres(data, direction);

      expect(crossings(data, arrivalCentres(data))).toBe(1);
      expect(crossings(data, points)).toBe(0);
      expect(orderAcross(points, ["to-a", "to-b"], direction)).toEqual([
        "to-a",
        "to-b",
      ]);
    }
  );

  it("crosses fewer arrows in a tree than the arrival order does", async () => {
    const parents = ["p", "q", "r"];
    const children = [0, 1].flatMap((i) => parents.map((p) => `${p}${i}`));
    const leaves = [...children].reverse().map((c) => `${c}-leaf`);
    const data = {
      nodes: [
        node("root", 0),
        ...parents.map((p) => node(p, 1)),
        ...children.map((c) => node(c, 2)),
        ...leaves.map((l) => node(l, 3)),
        node("late", 3),
      ],
      edges: [
        ...parents.map((p) => arrow("root", p)),
        ...children.map((c) => arrow(c[0], c)),
        ...leaves.map((l) => arrow(l.slice(0, 2), l)),
        arrow("q", "late"),
      ],
    };
    const before = crossings(data, arrivalCentres(data));
    const after = crossings(data, await centres(data, "horizontal"));

    expect(before).toBeGreaterThan(0);
    expect(after).toBeLessThan(before);
  });

  it("keeps the slots of cards with no arrow while the joined cards swap", async () => {
    const data = {
      nodes: [
        node("x", 0),
        node("y", 0),
        node("loose-1", 1),
        node("from-y", 1),
        node("loose-2", 1),
        node("from-x", 1),
      ],
      edges: [arrow("x", "from-x"), arrow("y", "from-y")],
    };
    const points = await centres(data, "horizontal");

    expect(
      orderAcross(
        points,
        ["loose-1", "from-y", "loose-2", "from-x"],
        "horizontal"
      )
    ).toEqual(["loose-1", "from-x", "loose-2", "from-y"]);
  });

  it("keeps a fan in arrival order while the cards after it follow their arrows", async () => {
    const leaves = ["l0", "l1", "l2", "l3"];
    const data = {
      nodes: [
        node("hub", 0),
        ...leaves.map((l) => node(l, 1)),
        ...[...leaves].reverse().map((l) => node(`${l}-next`, 2)),
      ],
      edges: [
        ...leaves.map((l) => arrow("hub", l)),
        ...leaves.map((l) => arrow(l, `${l}-next`)),
      ],
    };
    const points = await centres(data, "vertical");

    expect(orderAcross(points, leaves, "vertical")).toEqual(leaves);
    expect(
      orderAcross(
        points,
        leaves.map((l) => `${l}-next`),
        "vertical"
      )
    ).toEqual(leaves.map((l) => `${l}-next`));
  });
});
