// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as XyflowReact from "@xyflow/react";
import type { Walkthrough } from "@bluelearn/schemas";
import {
  GuideGraph,
  layoutSignature,
} from "@/components/graph/GuideGraph";
import { WalkthroughGraph } from "@/components/graph/WalkthroughGraph";

// Mock @xyflow/react to inspect the props passed to Controls and avoid DOM layout measurements in jsdom
const mockControls = vi.fn();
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
    }: {
      children: React.ReactNode;
      nodes: Array<{ id: string; position: { x: number; y: number } }>;
    }) => (
      <div data-testid="react-flow">
        {nodes.map((node) => (
          <div
            key={node.id}
            data-testid={`node-${node.id}`}
            data-position={`${node.position.x},${node.position.y}`}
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
      fitView: vi.fn(),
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
