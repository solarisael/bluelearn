import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  Controls,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import { Fullscreen, Minimize } from "lucide-react";
import type { Node, NodeTypes } from "@xyflow/react";
import type { Walkthrough } from "@bluelearn/schemas";
import type { GraphDirection } from "@/lib/graphDirection";
import { useGraphLayout } from "@/lib/useGraphLayout";
import { useGraphDirection } from "@/lib/graphDirection";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/lib/themeProvider";
import { cn } from "@/lib/utils";
import "@xyflow/react/dist/style.css";

const NODE_WIDTH = 320;
// Centre to centre. A level needs room for the widest card plus the elbows of
// its lines; cards of one level only need to clear each other.
const SPACING: Record<
  GraphDirection,
  { nodeSpacing: number; levelSpacing: number }
> = {
  horizontal: { nodeSpacing: 240, levelSpacing: 560 },
  vertical: { nodeSpacing: 560, levelSpacing: 350 },
};

type GuideGraphProps = {
  walkthroughData: Walkthrough;
  targetSlug: string;
  hoveredGuide: string | null;
  onHoverGuide: (slug: string | null) => void;
  nodeType: string;
  nodeTypes: NodeTypes;
  getNodeState?: (slug: string) => Record<string, unknown>;
  onNodeClick?: (slug: string) => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  showFitView?: boolean;
  // Merged onto the wrapper. A graph in a box under 500px tall passes min-h-0.
  className?: string;
  // What a screen reader hears for the arrow between two slugs. Without it,
  // xyflow reads "Edge from <source> to <target>".
  edgeLabel?: (source: string, target: string) => string;
};

// Changes whenever a card moves or xyflow measures a new size along either
// axis, so the view refits to what is drawn. Hover and other data do not count.
export function layoutSignature(nodes: Array<Node>) {
  return nodes
    .map(
      (n) =>
        `${n.id}:${n.position.x}:${n.position.y}:${n.measured?.width}:${n.measured?.height}`
    )
    .join("|");
}

// The provider hoists the xyflow store above the graph, so fitView is callable
// from the first render instead of waiting on onInit.
export function GuideGraph(props: GuideGraphProps) {
  return (
    <ReactFlowProvider>
      <Graph {...props} />
    </ReactFlowProvider>
  );
}

function Graph({
  walkthroughData,
  targetSlug,
  hoveredGuide,
  onHoverGuide,
  nodeType,
  nodeTypes,
  getNodeState,
  onNodeClick,
  isFullscreen,
  onToggleFullscreen,
  showFitView = true,
  className,
  edgeLabel,
}: GuideGraphProps) {
  const direction = useGraphDirection();
  const { nodes, edges, onNodesChange, onEdgesChange, isLayoutSettled } =
    useGraphLayout({
      walkthroughData,
      targetSlug,
      hoveredGuide,
      nodeType,
      direction,
      nodeWidth: NODE_WIDTH,
      ...SPACING[direction],
      getNodeState,
    });

  const labelledEdges = useMemo(
    () =>
      edgeLabel
        ? edges.map((e) => ({ ...e, ariaLabel: edgeLabel(e.source, e.target) }))
        : edges,
    [edges, edgeLabel]
  );

  const handleNodeClick = useCallback(
    (_: React.MouseEvent, node: Node) => {
      onNodeClick?.(node.id);
    },
    [onNodeClick]
  );

  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const handleNodeMouseEnter = useCallback(
    (_: React.MouseEvent, node: Node) => {
      clearTimeout(hoverTimeoutRef.current);
      onHoverGuide(node.id);
    },
    [onHoverGuide]
  );

  const handleNodeMouseLeave = useCallback(() => {
    clearTimeout(hoverTimeoutRef.current);
    hoverTimeoutRef.current = setTimeout(() => {
      onHoverGuide(null);
    }, 50);
  }, [onHoverGuide]);

  const { fitView } = useReactFlow();
  const { theme } = useTheme();
  const refitKey = isLayoutSettled ? layoutSignature(nodes) : null;

  useEffect(() => {
    if (!refitKey) return;

    void fitView();
  }, [refitKey, fitView]);

  useEffect(() => {
    const timeout = setTimeout(() => {
      void fitView({ duration: 300 });
    }, 50);

    return () => clearTimeout(timeout);
  }, [isFullscreen, fitView]);

  return (
    <div
      className={cn(
        "relative h-full min-h-[500px] w-full transition-opacity duration-150",
        refitKey ? "opacity-100" : "opacity-0",
        className
      )}
    >
      <ReactFlow
        key={targetSlug}
        nodes={nodes}
        edges={labelledEdges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={handleNodeClick}
        onNodeMouseEnter={handleNodeMouseEnter}
        onNodeMouseLeave={handleNodeMouseLeave}
        nodeTypes={nodeTypes}
        proOptions={{ hideAttribution: true }}
        fitView
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        colorMode={theme}
        className="bg-transparent"
        minZoom={0.2}
        maxZoom={1.5}
      >
        {onToggleFullscreen && (
          <Panel position="top-right" className="m-4 flex items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              onClick={onToggleFullscreen}
              className="h-8 w-8 border-border/50 bg-background/80 shadow-sm backdrop-blur-md"
              title={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
            >
              {isFullscreen ? <Minimize /> : <Fullscreen />}
            </Button>
          </Panel>
        )}

        <Controls
          position="bottom-right"
          showInteractive={false}
          showFitView={showFitView}
          className="overflow-hidden rounded-sm border! border-foreground! bg-background! shadow-none! [&_svg]:max-h-[15px]! [&_svg]:max-w-[15px]! [&>button]:h-8! [&>button]:w-8! [&>button]:border-b-foreground! [&>button]:p-2! [&>button]:text-foreground! [&>button:hover]:bg-muted!"
        />
      </ReactFlow>
    </div>
  );
}
