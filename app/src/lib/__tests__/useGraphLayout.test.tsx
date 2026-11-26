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
import type { Walkthrough } from "@bluelearn/schemas";
import type { GraphDirection } from "@/lib/graphDirection";
import type { GraphNodeData } from "@/lib/useGraphLayout";
import { GuideGraphNode } from "@/components/graph/GuideGraphNode";
import {
  getTargetPrerequisiteWalkthrough,
  useGraphLayout,
} from "@/lib/useGraphLayout";

vi.mock("@xyflow/react", async () => {
  const React = await vi.importActual<typeof ReactType>("react");

  const useCollectionState = <TItem,>(initialValue: Array<TItem>) => {
    const [items, setItems] = React.useState(initialValue);
    return [items, setItems, vi.fn()] as const;
  };

  return {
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
    useNodesState: useCollectionState,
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
