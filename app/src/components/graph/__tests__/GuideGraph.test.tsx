// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as XyflowReact from "@xyflow/react";
import type { Walkthrough } from "@bluelearn/schemas";
import type { GraphHit } from "@/components/graph/graphHit";
import { PLACE_REACH } from "@/components/graph/graphHit";
import { GuideGraph, layoutSignature } from "@/components/graph/GuideGraph";
import { LABEL_BOX } from "@/lib/graph/arrowPath";
import { WalkthroughGraph } from "@/components/graph/WalkthroughGraph";
import * as graphLayout from "@/lib/useGraphLayout";

// Mock @xyflow/react to inspect the props passed to Controls and avoid DOM layout measurements in jsdom
const mockControls = vi.fn();
const mockFitView = vi.fn();
let mockFlowNodes: Array<XyflowReact.Node> = [];
// Screen pixels per flow unit.
let mockZoom = 1;
vi.mock("@xyflow/react", async () => {
  const actual = await vi.importActual<typeof XyflowReact>("@xyflow/react");
  return {
    ...actual,
    ReactFlowProvider: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
    ReactFlow: ({
      children,
      nodes,
      edges,
      edgeTypes,
      onEdgeClick,
      onNodeDrag,
      onNodeDragStop,
    }: {
      children: React.ReactNode;
      nodes: Array<XyflowReact.Node>;
      edges: Array<XyflowReact.Edge>;
      edgeTypes?: XyflowReact.EdgeTypes;
      onEdgeClick?: XyflowReact.EdgeMouseHandler;
      onNodeDrag?: XyflowReact.OnNodeDrag;
      onNodeDragStop?: XyflowReact.OnNodeDrag;
    }) => (
      <div data-testid="react-flow">
        {nodes.map((node) => (
          <div
            key={node.id}
            data-testid={`node-${node.id}`}
            data-position={`${node.position.x},${node.position.y}`}
          />
        ))}
        <svg>
          {edges.map((edge) => {
            const Arrow =
              edge.type === "step"
                ? actual.StepEdge
                : edge.type && edgeTypes?.[edge.type];

            if (!Arrow) return null;

            const source = nodes.find((node) => node.id === edge.source)!;
            const target = nodes.find((node) => node.id === edge.target)!;

            return (
              <g
                key={edge.id}
                className="react-flow__edge"
                data-id={edge.id}
                aria-label={edge.ariaLabel}
                onClick={(event) => onEdgeClick?.(event, edge)}
              >
                <Arrow
                  id={edge.id}
                  type={edge.type}
                  source={edge.source}
                  target={edge.target}
                  sourceX={source.position.x + (source.measured?.width ?? 0)}
                  sourceY={
                    source.position.y + (source.measured?.height ?? 0) / 2
                  }
                  targetX={target.position.x}
                  targetY={
                    target.position.y + (target.measured?.height ?? 0) / 2
                  }
                  sourcePosition={actual.Position.Right}
                  targetPosition={actual.Position.Left}
                  data={edge.data}
                  style={edge.style}
                  interactionWidth={edge.interactionWidth}
                  label={edge.label}
                />
              </g>
            );
          })}
        </svg>
        {onNodeDragStop &&
          nodes.map((node) => (
            <button
              key={`release-${node.id}`}
              type="button"
              aria-label={`Let go of ${node.id}`}
              onMouseMove={(event) =>
                onNodeDrag?.(event.nativeEvent, node, [node])
              }
              onMouseUp={(event) =>
                onNodeDragStop(event.nativeEvent, node, [node])
              }
            />
          ))}
        {children}
      </div>
    ),
    Panel: ({
      children,
      position,
    }: {
      children: React.ReactNode;
      position: string;
    }) => <div data-testid={`panel-${position}`}>{children}</div>,
    Controls: (props: Record<string, unknown>) => {
      mockControls(props);
      return <div data-testid="react-flow-controls" />;
    },
    useReactFlow: () => ({
      fitView: mockFitView,
      getNodesBounds: (ids: Array<string>) =>
        actual.getNodesBounds(
          mockFlowNodes.filter((node) => ids.includes(node.id))
        ),
      screenToFlowPosition: ({ x, y }: XyflowReact.XYPosition) => ({
        x: x / mockZoom,
        y: y / mockZoom,
      }),
    }),
  };
});

vi.mock("@/lib/themeProvider", () => ({
  useTheme: () => ({ theme: "light" }),
}));

// jsdom has no matchMedia; GuideGraph asks it whether the screen is wide.
function showScreen(wide: boolean) {
  window.matchMedia = () =>
    ({
      matches: wide,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
}
showScreen(true);

const mockWalkthroughData: Walkthrough = {
  nodes: [
    {
      id: "node-1",
      slug: "calc-intro",
      title: "Calculus Introduction",
      level: 0,
      summary: null,
      duration_minutes: 10,
      tags: [],
    },
  ],
  edges: [],
};

describe("GuideGraph Controls & Fullscreen", () => {
  afterEach(() => {
    cleanup();
  });
  it("hides the Fit View control when showFitView is false", () => {
    mockControls.mockClear();

    render(
      <GuideGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="calc-intro"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        nodeType="walkthroughNode"
        nodeTypes={{}}
        showFitView={false}
      />
    );

    expect(mockControls).toHaveBeenCalledWith(
      expect.objectContaining({
        showFitView: false,
        showInteractive: false,
        position: "bottom-right",
      })
    );
  });

  it("preserves the Fit View control by default", () => {
    mockControls.mockClear();

    render(
      <GuideGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="calc-intro"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        nodeType="walkthroughNode"
        nodeTypes={{}}
      />
    );

    expect(mockControls).toHaveBeenCalledWith(
      expect.objectContaining({
        showFitView: true,
        showInteractive: false,
        position: "bottom-right",
      })
    );
  });

  it("configures WalkthroughGraph to hide the Fit View control", () => {
    mockControls.mockClear();

    render(
      <WalkthroughGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="calc-intro"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        selectedGuide="calc-intro"
        onSelectGuide={vi.fn()}
      />
    );

    expect(mockControls).toHaveBeenCalledWith(
      expect.objectContaining({
        showFitView: false,
      })
    );
  });

  it("renders the top-right fullscreen button with 'Enter Fullscreen' title when not in fullscreen", () => {
    const onToggleFullscreen = vi.fn();

    render(
      <GuideGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="calc-intro"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        nodeType="walkthroughNode"
        nodeTypes={{}}
        isFullscreen={false}
        onToggleFullscreen={onToggleFullscreen}
      />
    );

    const button = screen.getByRole("button", { name: /enter fullscreen/i });
    expect(button).toBeDefined();

    fireEvent.click(button);
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
  });

  it("renders the top-right fullscreen button with 'Exit Fullscreen' title when in fullscreen", () => {
    const onToggleFullscreen = vi.fn();

    render(
      <GuideGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="calc-intro"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        nodeType="walkthroughNode"
        nodeTypes={{}}
        isFullscreen={true}
        onToggleFullscreen={onToggleFullscreen}
      />
    );

    const button = screen.getByRole("button", { name: /exit fullscreen/i });
    expect(button).toBeDefined();

    fireEvent.click(button);
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
  });

  it("does not render the top-right fullscreen button if onToggleFullscreen is not provided", () => {
    render(
      <GuideGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="calc-intro"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        nodeType="walkthroughNode"
        nodeTypes={{}}
        isFullscreen={false}
      />
    );

    expect(screen.queryByRole("button", { name: /fullscreen/i })).toBeNull();
  });
});

describe("GuideGraph direction", () => {
  afterEach(() => {
    cleanup();
    showScreen(true);
  });

  const prerequisiteAndGuide: Walkthrough = {
    nodes: [
      ...mockWalkthroughData.nodes,
      {
        id: "node-2",
        slug: "calc-limits",
        title: "Limits",
        level: 1,
        summary: null,
        duration_minutes: 10,
        tags: [],
      },
    ],
    edges: [{ from_id: "node-1", to_id: "node-2" }],
  };

  const positionOf = (slug: string) => {
    const [x, y] = screen
      .getByTestId(`node-${slug}`)
      .dataset.position!.split(",")
      .map(Number);
    return { x, y };
  };

  it.each([
    [true, "x", "y"],
    [false, "y", "x"],
  ] as const)(
    "lays a prerequisite before the guide that needs it in the screen's reading direction (wide screen: %s, first on %s)",
    async (wide, levelAxis, acrossAxis) => {
      showScreen(wide);
      render(
        <GuideGraph
          walkthroughData={prerequisiteAndGuide}
          targetSlug="calc-limits"
          hoveredGuide={null}
          onHoverGuide={vi.fn()}
          nodeType="walkthroughNode"
          nodeTypes={{}}
        />
      );

      await screen.findByTestId("node-calc-limits");
      expect(positionOf("calc-intro")[levelAxis]).toBeLessThan(
        positionOf("calc-limits")[levelAxis]
      );
      expect(positionOf("calc-intro")[acrossAxis]).toBe(
        positionOf("calc-limits")[acrossAxis]
      );
    }
  );
});

describe("GuideGraph read-only arrows", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("routes each arrow of a fork from its own point on the card", () => {
    const nodes: Array<XyflowReact.Node> = [
      { id: "source", position: { x: 0, y: 0 }, data: {} },
      { id: "top", position: { x: 400, y: -150 }, data: {} },
      { id: "middle", position: { x: 400, y: 0 }, data: {} },
      { id: "bottom", position: { x: 400, y: 150 }, data: {} },
    ].map((node) => ({ ...node, measured: { width: 160, height: 80 } }));
    vi.spyOn(graphLayout, "useGraphLayout").mockReturnValue({
      nodes,
      edges: ["top", "middle", "bottom"].map((target) => ({
        id: target,
        source: "source",
        target,
        type: "step",
      })),
      onNodesChange: vi.fn(),
      onEdgesChange: vi.fn(),
      setNodes: vi.fn(),
      isLayoutSettled: true,
      slides: new Map(),
    });

    const { container } = render(
      <GuideGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="middle"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        nodeType="walkthroughNode"
        nodeTypes={{}}
      />
    );
    const starts = Array.from(
      container.querySelectorAll(".react-flow__edge-path"),
      (path) => path.getAttribute("d")!.split(" ").slice(1, 3).join(" ")
    );

    expect(starts).toHaveLength(3);
    expect(new Set(starts).size).toBe(3);
  });
});

describe("GuideGraph atlas arrows", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, "elementsFromPoint");
  });

  it("keeps real ink fixed during a proposal drag and picks the nearest lane, not the top hit band", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );

    const nodes: Array<XyflowReact.Node> = [
      { id: "source", position: { x: 0, y: 0 }, data: {} },
      { id: "top", position: { x: 240, y: -90 }, data: {} },
      { id: "bottom", position: { x: 240, y: 90 }, data: {} },
      { id: "draft", position: { x: 480, y: 0 }, data: {} },
    ].map((node) => ({ ...node, measured: { width: 100, height: 60 } }));
    const top = { id: "top-arrow", source: "source", target: "top" };
    const bottom = { id: "bottom-arrow", source: "source", target: "bottom" };
    const preview = {
      id: "preview",
      source: "source",
      target: "draft",
      ariaLabel: "Proposed arrow",
      interactionWidth: 0,
    };
    const layout = {
      nodes,
      edges: [top, bottom],
      onNodesChange: vi.fn(),
      onEdgesChange: vi.fn(),
      setNodes: vi.fn(),
      isLayoutSettled: false,
      slides: new Map(),
    };
    const useLayout = vi
      .spyOn(graphLayout, "useGraphLayout")
      .mockReturnValue(layout);
    const destinations: Array<string> = [];
    const graph = (previewEdges: Array<XyflowReact.Edge>) => (
      <GuideGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="draft"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        nodeType="walkthroughNode"
        nodeTypes={{}}
        edgeLabel={(_, target) => `Arrow to ${target}`}
        interaction={{
          focusNodeIds: [],
          previewEdges,
          onDragOver: vi.fn(),
          onDrop: vi.fn(),
          canPlace: () => false,
          onEdgeClick: ({ target }) => destinations.push(target),
        }}
      />
    );
    const result = render(graph([]));
    const arrow = (target: string) =>
      screen.getByLabelText(`Arrow to ${target}`);
    const ink = (target: string) =>
      arrow(target).querySelector(".react-flow__edge-path")!;
    const hitBand = (target: string) =>
      arrow(target).querySelector(".react-flow__edge-interaction")!;
    const originalTop = ink("top").getAttribute("d");
    const originalBottom = ink("bottom").getAttribute("d");

    expect(originalTop).toMatch(/^M /);
    expect(originalBottom).not.toBe(originalTop);
    expect(hitBand("top").getAttribute("d")).toBe(originalTop);
    expect(hitBand("bottom").getAttribute("d")).toBe(originalBottom);

    result.rerender(graph([preview]));
    const proposal = () => screen.getByLabelText("Proposed arrow");
    const proposalInk = () =>
      proposal().querySelector(".react-flow__edge-path")!;
    const originalProposal = proposalInk().getAttribute("d");

    expect(originalProposal).toMatch(/^M /);
    expect(
      proposal().querySelector(".react-flow__edge-interaction")
    ).toBeNull();

    useLayout.mockReturnValue({
      ...layout,
      edges: [bottom, top],
      nodes: nodes.map((node) =>
        node.id === "draft"
          ? { ...node, position: { x: 540, y: 60 }, dragging: true }
          : node
      ),
    });
    result.rerender(graph([preview]));
    expect(proposalInk().getAttribute("d")).toMatch(/^M /);
    expect(proposalInk().getAttribute("d")).not.toBe(originalProposal);
    expect(ink("top").getAttribute("d")).toBe(originalTop);
    expect(ink("bottom").getAttribute("d")).toBe(originalBottom);

    result.rerender(graph([]));
    expect(screen.queryByLabelText("Proposed arrow")).toBeNull();
    expect(ink("top").getAttribute("d")).toBe(originalTop);
    expect(ink("bottom").getAttribute("d")).toBe(originalBottom);

    const [topX, topY] = originalTop!.split(" ").slice(1, 3).map(Number);
    const [bottomX, bottomY] = originalBottom!
      .split(" ")
      .slice(1, 3)
      .map(Number);
    const topBand = hitBand("top");
    const bottomBand = hitBand("bottom");
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [bottomBand, topBand],
    });
    fireEvent.click(bottomBand, { clientX: topX + 1, clientY: topY });
    fireEvent.click(bottomBand, { clientX: bottomX + 1, clientY: bottomY });
    arrow("top").style.opacity = "0";
    fireEvent.click(bottomBand, { clientX: topX + 1, clientY: topY });

    expect(destinations).toEqual(["top", "bottom", "bottom"]);

    useLayout.mockReturnValue({
      ...layout,
      nodes: nodes.map((node) =>
        node.id === "top" ? { ...node, position: { x: 80, y: 0 } } : node
      ),
    });
    result.rerender(graph([]));
    const overlapPath = ink("top").getAttribute("d");

    expect(overlapPath).toMatch(/^M/);
    expect(overlapPath).not.toBe(originalTop);
    expect(hitBand("top").getAttribute("d")).toBe(overlapPath);
  });

  it("writes a routed arrow's label halfway along its path", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );
    // jsdom lays out no SVG text; xyflow hides a label it measures as empty.
    Object.defineProperty(SVGElement.prototype, "getBBox", {
      configurable: true,
      value: () => ({ x: 0, y: 0, width: 40, height: 10 }),
    });
    const nodes = [
      { id: "guide", position: { x: 0, y: 0 }, data: {} },
      { id: "draft", position: { x: 300, y: 0 }, data: {} },
    ].map((node) => ({ ...node, measured: { width: 100, height: 60 } }));
    vi.spyOn(graphLayout, "useGraphLayout").mockReturnValue({
      nodes,
      edges: [],
      onNodesChange: vi.fn(),
      onEdgesChange: vi.fn(),
      setNodes: vi.fn(),
      isLayoutSettled: false,
      slides: new Map(),
    });

    render(
      <GuideGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="draft"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        nodeType="walkthroughNode"
        nodeTypes={{}}
        interaction={{
          focusNodeIds: [],
          previewEdges: [
            {
              id: "read-first",
              source: "guide",
              target: "draft",
              label: "read first",
              ariaLabel: "Read first arrow",
              interactionWidth: 0,
            },
          ],
          onDragOver: vi.fn(),
          onDrop: vi.fn(),
          canPlace: () => false,
          onEdgeClick: vi.fn(),
        }}
      />
    );
    const arrow = screen.getByLabelText("Read first arrow");
    const path = arrow.querySelector(".react-flow__edge-path")!;
    const points = path
      .getAttribute("d")!
      .match(/-?\d+(\.\d+)?/g)!
      .map(Number);
    const [startX, startY] = points.slice(0, 2);
    const [endX, endY] = points.slice(-2);
    const label = arrow.querySelector(".react-flow__edge-text")!;

    expect(points).toHaveLength(4);
    expect(label.textContent).toBe("read first");
    expect(label.parentElement!.getAttribute("transform")).toBe(
      `translate(${(startX + endX) / 2 - 20} ${(startY + endY) / 2 - 5})`
    );
    Reflect.deleteProperty(SVGElement.prototype, "getBBox");
  });

  const atlasGraph = (
    nodes: Array<XyflowReact.Node>,
    previewEdges: Array<XyflowReact.Edge>,
    onDrop = vi.fn()
  ) => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );
    // jsdom lays out no SVG text; xyflow hides a label it measures as empty.
    Object.defineProperty(SVGElement.prototype, "getBBox", {
      configurable: true,
      value: () => ({ x: 0, y: 0, width: 40, height: 10 }),
    });
    vi.spyOn(graphLayout, "useGraphLayout").mockReturnValue({
      nodes,
      edges: [],
      onNodesChange: vi.fn(),
      onEdgesChange: vi.fn(),
      setNodes: vi.fn(),
      isLayoutSettled: false,
      slides: new Map(),
    });

    render(
      <GuideGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="draft"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        nodeType="walkthroughNode"
        nodeTypes={{}}
        draggableSlug="draft"
        interaction={{
          focusNodeIds: [],
          previewEdges,
          onDragOver: vi.fn(),
          onDrop,
          canPlace: () => false,
          onEdgeClick: vi.fn(),
        }}
      />
    );
  };
  const sized = (id: string, x: number, y: number, width = 100) => ({
    id,
    position: { x, y },
    data: {},
    measured: { width, height: 60 },
  });
  const numbersOf = (path: Element) =>
    path
      .getAttribute("d")!
      .match(/-?\d+(\.\d+)?/g)!
      .map(Number);

  it("draws a straight read-first arrow as one segment between the facing sides of its cards, and takes no drop on it", () => {
    const onDrop = vi.fn();
    atlasGraph(
      [sized("group", 0, 0), sized("draft", 200, 20)],
      [
        {
          id: "read-first",
          source: "group",
          target: "draft",
          type: "step",
          ariaLabel: "Read first arrow",
          interactionWidth: 0,
          data: { straight: true },
        },
      ],
      onDrop
    );
    const arrow = screen.getByLabelText("Read first arrow");

    // The cards share the rows 20 to 60; the segment runs through their middle.
    expect(numbersOf(arrow.querySelector(".react-flow__edge-path")!)).toEqual([
      100, 40, 200, 40,
    ]);

    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [...arrow.querySelectorAll("path")],
    });
    fireEvent.mouseUp(screen.getByLabelText("Let go of draft"), {
      clientX: 150,
      clientY: 40,
    });

    expect(onDrop).toHaveBeenCalledExactlyOnceWith(null);
    Reflect.deleteProperty(SVGElement.prototype, "getBBox");
  });

  it("draws the two proposal arrows straight in place of the arrow the resting draft splits, and that arrow again once the draft is in the hand", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );
    const split = { id: "split", source: "a", target: "b" };
    const layout = (draftInHand: boolean) => ({
      nodes: [
        sized("a", 0, 0),
        { ...sized("draft", 240, 0), dragging: draftInHand },
        sized("b", 480, 0),
      ],
      edges: [split],
      onNodesChange: vi.fn(),
      onEdgesChange: vi.fn(),
      setNodes: vi.fn(),
      isLayoutSettled: false,
      slides: new Map(),
    });
    const proposal = (source: string, target: string) => ({
      id: `${source}-${target}`,
      source,
      target,
      ariaLabel: `Proposed ${source} to ${target}`,
      interactionWidth: 0,
    });
    const graph = () => (
      <GuideGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="draft"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        nodeType="walkthroughNode"
        nodeTypes={{}}
        edgeLabel={(source, target) => `${source} to ${target}`}
        interaction={{
          focusNodeIds: [],
          dock: { nodeId: "draft", besideId: "a", beforeId: "b" },
          previewEdges: [proposal("a", "draft"), proposal("draft", "b")],
          onDragOver: vi.fn(),
          onDrop: vi.fn(),
          canPlace: () => false,
          onEdgeClick: vi.fn(),
        }}
      />
    );
    const ink = (label: string) =>
      screen.getByLabelText(label).querySelector(".react-flow__edge-path")!;
    // One row and no bend: every point at the height of the cards' middles.
    const rows = (path: Element) => [
      ...new Set(numbersOf(path).filter((_, at) => at % 2 === 1)),
    ];

    const useLayout = vi
      .spyOn(graphLayout, "useGraphLayout")
      .mockReturnValue(layout(false));
    const result = render(graph());

    expect(screen.queryByLabelText("a to b")).toBeNull();
    expect(rows(ink("Proposed a to draft"))).toEqual([30]);
    expect(rows(ink("Proposed draft to b"))).toEqual([30]);

    useLayout.mockReturnValue(layout(true));
    result.rerender(graph());

    expect(screen.getByLabelText("a to b")).toBeTruthy();
  });

  it("takes an arrow around the draft that rests on its row, and straight along the row once the draft is in the hand", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );
    const layout = (draftInHand: boolean) => ({
      nodes: [
        sized("a", 0, 0),
        { ...sized("draft", 240, 0), dragging: draftInHand },
        sized("b", 480, 0),
      ],
      edges: [{ id: "past", source: "a", target: "b" }],
      onNodesChange: vi.fn(),
      onEdgesChange: vi.fn(),
      setNodes: vi.fn(),
      isLayoutSettled: false,
      slides: new Map(),
    });
    const graph = () => (
      <GuideGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="draft"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        nodeType="walkthroughNode"
        nodeTypes={{}}
        edgeLabel={(source, target) => `${source} to ${target}`}
        interaction={{
          focusNodeIds: [],
          dock: { nodeId: "draft", besideId: "a" },
          previewEdges: [],
          onDragOver: vi.fn(),
          onDrop: vi.fn(),
          canPlace: () => false,
          onEdgeClick: vi.fn(),
        }}
      />
    );
    const corners = () => {
      const numbers = numbersOf(
        screen.getByLabelText("a to b").querySelector(".react-flow__edge-path")!
      );
      return numbers.length / 2;
    };

    const useLayout = vi
      .spyOn(graphLayout, "useGraphLayout")
      .mockReturnValue(layout(false));
    const result = render(graph());

    expect(corners()).toBeGreaterThan(2);

    useLayout.mockReturnValue(layout(true));
    result.rerender(graph());

    expect(corners()).toBe(2);
  });

  it("stands the label of a routed arrow where its box covers no card", () => {
    const cards = [
      sized("guide", 0, 0),
      sized("draft", 300, 0),
      // Under the middle of the arrow, close enough to touch a label there.
      sized("below", 170, 36, 60),
    ];
    atlasGraph(cards, [
      {
        id: "read-first",
        source: "guide",
        target: "draft",
        type: "step",
        label: "read first",
        ariaLabel: "Read first arrow",
        interactionWidth: 0,
      },
    ]);
    const label = screen
      .getByLabelText("Read first arrow")
      .querySelector(".react-flow__edge-text")!;
    const [left, top] = label
      .parentElement!.getAttribute("transform")!
      .match(/-?\d+(\.\d+)?/g)!
      .map(Number);
    // The label is drawn centred on its place; the bounding box is 40 by 10.
    const centre = { x: left + 20, y: top + 5 };
    const box = {
      left: centre.x - LABEL_BOX.width / 2,
      right: centre.x + LABEL_BOX.width / 2,
      top: centre.y - LABEL_BOX.height / 2,
      bottom: centre.y + LABEL_BOX.height / 2,
    };

    for (const { position, measured } of cards) {
      const apart =
        box.right <= position.x ||
        position.x + measured.width <= box.left ||
        box.bottom <= position.y ||
        position.y + measured.height <= box.top;

      expect(apart).toBe(true);
    }
    Reflect.deleteProperty(SVGElement.prototype, "getBBox");
  });
});

describe("layoutSignature", () => {
  const card = {
    id: "calc-intro",
    position: { x: 0, y: 0 },
    measured: { width: 320, height: 120 },
    data: { isHovered: false },
  };

  it("changes when only a card's y or only its measured height changes, and not when only its data does", () => {
    const before = layoutSignature([card]);

    expect(layoutSignature([{ ...card, position: { x: 0, y: 40 } }])).not.toBe(
      before
    );
    expect(
      layoutSignature([{ ...card, measured: { width: 320, height: 160 } }])
    ).not.toBe(before);
    expect(layoutSignature([{ ...card, data: { isHovered: true } }])).toBe(
      before
    );
  });
});

describe("GuideGraph placement framing", () => {
  afterEach(() => {
    cleanup();
    mockFlowNodes = [];
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const card = (id: string, x: number, y: number) => ({
    id,
    position: { x, y },
    data: {},
    measured: { width: 160, height: 54 },
  });
  // One column of cards 92px apart, with the draft card docked beside one.
  const column = (count: number, besideIndex: number) => [
    ...Array.from({ length: count }, (_, index) =>
      card(`card-${index + 1}`, 0, index * 92)
    ),
    card("draft", 170, besideIndex * 92),
  ];

  const placementMap = (
    nodes: Array<XyflowReact.Node>,
    focusNodeIds: Array<string>,
    besideId: string
  ) => {
    mockFlowNodes = nodes;
    vi.spyOn(graphLayout, "useGraphLayout").mockReturnValue({
      nodes,
      edges: [],
      onNodesChange: vi.fn(),
      onEdgesChange: vi.fn(),
      setNodes: vi.fn(),
      isLayoutSettled: true,
      slides: new Map(),
    });

    return (
      <GuideGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="draft"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        nodeType="walkthroughNode"
        nodeTypes={{}}
        interaction={{
          focusNodeIds,
          dock: { nodeId: "draft", besideId },
          previewEdges: [],
          onDragOver: vi.fn(),
          onDrop: vi.fn(),
          canPlace: () => false,
          onEdgeClick: vi.fn(),
        }}
      />
    );
  };

  const framedIds = () => {
    const options = mockFitView.mock.lastCall![0] as {
      nodes: Array<{ id: string }>;
    };
    return options.nodes.map(({ id }) => id).sort();
  };

  const setUpCanvas = () => {
    mockFitView.mockClear();
    showScreen(true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(384);
  };

  it("frames a small objective whole even when a focus card sits in a far tree", () => {
    setUpCanvas();
    const nodes = [...column(5, 2), card("far", 2000, 0)];
    const focus = nodes.map((node) => node.id);

    render(placementMap(nodes, focus, "card-3"));

    expect(framedIds()).toEqual([
      "card-1",
      "card-2",
      "card-3",
      "card-4",
      "card-5",
      "draft",
    ]);
  });

  it("frames the cards around the draft when the whole objective would be unreadable", () => {
    setUpCanvas();
    const nodes = column(12, 5);

    render(
      placementMap(
        nodes,
        nodes.map((node) => node.id),
        "card-6"
      )
    );

    expect(framedIds()).toEqual([
      "card-4",
      "card-5",
      "card-6",
      "card-7",
      "card-8",
      "draft",
    ]);
    expect(mockFitView).toHaveBeenLastCalledWith(
      expect.objectContaining({ minZoom: 0.7 })
    );
  });

  it("never opens closer than zoom 1, even on two small cards", () => {
    setUpCanvas();
    const nodes = column(1, 0);

    render(placementMap(nodes, ["draft", "card-1"], "card-1"));

    expect(mockFitView).toHaveBeenCalled();
    for (const [options] of mockFitView.mock.calls) {
      expect((options as { maxZoom: number }).maxZoom).toBeLessThanOrEqual(1);
    }
  });

  it("holds the camera while the draft is in the hand and when it returns to its dock, and reframes for a new dock", () => {
    setUpCanvas();
    const docked = column(5, 2);
    const focus = docked.map((node) => node.id);
    const result = render(placementMap(docked, focus, "card-3"));
    expect(mockFitView).toHaveBeenCalledTimes(1);

    const inHand = docked.map((node) =>
      node.id === "draft"
        ? { ...node, position: { x: 600, y: 300 }, dragging: true }
        : node
    );
    result.rerender(placementMap(inHand, focus, "card-3"));
    result.rerender(placementMap(docked, focus, "card-3"));
    expect(mockFitView).toHaveBeenCalledTimes(1);

    result.rerender(placementMap(column(5, 4), focus, "card-5"));
    expect(mockFitView).toHaveBeenCalledTimes(2);
  });
});

describe("GuideGraph drag towards a place", () => {
  afterEach(() => {
    cleanup();
    mockZoom = 1;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, "elementsFromPoint");
  });

  const card = (id: string, x: number, y: number) => ({
    id,
    position: { x, y },
    data: {},
    measured: { width: 100, height: 60 },
  });
  const draft = card("draft", 600, 300);
  const nodeHit = (id: string): GraphHit => ({ kind: "node", id });

  // Nothing lies exactly under the pointer. Returns what the map previews
  // and what it lets go on, for a drag that ends at one screen point.
  const dragMap = (
    nodes: Array<XyflowReact.Node>,
    edges: Array<XyflowReact.Edge>,
    canPlace: (hit: GraphHit) => boolean
  ) => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: () => [],
    });
    vi.spyOn(graphLayout, "useGraphLayout").mockReturnValue({
      nodes,
      edges,
      onNodesChange: vi.fn(),
      onEdgesChange: vi.fn(),
      setNodes: vi.fn(),
      isLayoutSettled: false,
      slides: new Map(),
    });
    const onDragOver = vi.fn();
    const onDrop = vi.fn();

    render(
      <GuideGraph
        walkthroughData={mockWalkthroughData}
        targetSlug="draft"
        hoveredGuide={null}
        onHoverGuide={vi.fn()}
        nodeType="walkthroughNode"
        nodeTypes={{}}
        draggableSlug="draft"
        edgeLabel={(source, target) => `${source} before ${target}`}
        interaction={{
          focusNodeIds: [],
          previewEdges: [],
          canPlace,
          onDragOver,
          onDrop,
          onEdgeClick: vi.fn(),
        }}
      />
    );
    const hand = screen.getByLabelText("Let go of draft");

    return (clientX: number, clientY: number) => {
      fireEvent.mouseMove(hand, { clientX, clientY });
      fireEvent.mouseUp(hand, { clientX, clientY });
      return {
        preview: onDragOver.mock.lastCall?.[0],
        drop: onDrop.mock.lastCall?.[0],
      };
    };
  };

  it("previews and lets go on a card that can take the draft when the pointer is near it but not on it", () => {
    const at = dragMap([card("guide", 0, 0), draft], [], (hit) =>
      Boolean(hit.kind === "node" && hit.id === "guide")
    );

    expect(at(130, 30)).toEqual({
      preview: nodeHit("guide"),
      drop: nodeHit("guide"),
    });
  });

  it("measures its reach in screen pixels at any zoom, and takes nothing beyond it", () => {
    mockZoom = 2;
    const at = dragMap([card("guide", 0, 0), draft], [], () => true);

    // At zoom 2 the card's right side stands at x 200 on screen.
    expect(at(200 + PLACE_REACH - 1, 60)).toEqual({
      preview: nodeHit("guide"),
      drop: nodeHit("guide"),
    });
    expect(at(200 + PLACE_REACH + 1, 60)).toEqual({
      preview: null,
      drop: null,
    });
  });

  it("goes to the arrow between two cards when the pointer is nearer it than to either card", () => {
    const at = dragMap(
      [card("a", 0, 0), card("b", 300, 0), draft],
      [{ id: "a-b", source: "a", target: "b" }],
      () => true
    );
    const band = screen
      .getByLabelText("a before b")
      .querySelector(".react-flow__edge-interaction")!;

    // The arrow runs straight across the gap at the cards' middle height.
    expect(band.getAttribute("d")).toMatch(/^M 100,? ?30/);
    expect(at(200, 30 + PLACE_REACH / 2)).toEqual({
      preview: { kind: "edge", source: "a", target: "b" },
      drop: { kind: "edge", source: "a", target: "b" },
    });
  });

  it("passes over a nearer card that cannot take the draft for one within reach that can", () => {
    const at = dragMap(
      [card("taken", 0, 0), card("open", 0, 100), draft],
      [],
      (hit) => Boolean(hit.kind === "node" && hit.id === "open")
    );

    // 15px below the first card, 25px above the second.
    expect(at(50, 75)).toEqual({
      preview: nodeHit("open"),
      drop: nodeHit("open"),
    });
  });
});
