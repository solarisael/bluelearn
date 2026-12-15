import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BaseEdge,
  Controls,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  getViewportForBounds,
  useReactFlow,
} from "@xyflow/react";
import { Fullscreen, Minimize } from "lucide-react";
import type {
  Edge,
  EdgeProps,
  Node,
  NodeTypes,
  OnNodeDrag,
  Rect,
} from "@xyflow/react";
import type { Walkthrough } from "@bluelearn/schemas";
import type { GraphDirection } from "@/lib/graphDirection";
import type { GraphHit } from "@/components/graph/graphHit";
import type { MeasuredCard } from "@/lib/graph/measuredCards";
import { graphHit, nearestPlace, pointOf } from "@/components/graph/graphHit";
import { labelPlace, pathMiddle, straightPath } from "@/lib/graph/arrowPath";
import { measuredCards } from "@/lib/graph/measuredCards";
import {
  routeGraphArrowPreviews,
  routeGraphArrows,
} from "@/lib/graphArrowLanes";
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
const COMPACT_SPACING = {
  horizontal: { nodeSpacing: 66, levelSpacing: 216 },
  vertical: { nodeSpacing: 188, levelSpacing: 100 },
};
export const ATLAS_SPACING = {
  horizontal: { nodeSpacing: 92, levelSpacing: 340 },
  vertical: { ...COMPACT_SPACING.vertical, levelSpacing: 152 },
};
// Cards that make way for the draft slide to their cells, the nearest first.
const SLIDE =
  "transition-transform duration-200 ease-out motion-reduce:transition-none";
const CASCADE = [
  "delay-0",
  "delay-40",
  "delay-80",
  "delay-120",
  "delay-160",
  "delay-200",
];
const SLIDE_MS = 400;
// Their arrows take the final route at once and fade in as the cards arrive.
const ARRIVE = "animate-in fade-in duration-400 motion-reduce:animate-none";
// Compact card titles are 16px, so they stay at least 11px tall on screen.
const MIN_FRAME_ZOOM = 0.7;
const FRAME_PADDING = 0.22;

const atlasEdgeTypes = {
  routed: function AtlasArrow({
    id,
    data,
    style,
    markerStart,
    markerEnd,
    interactionWidth,
    label,
    labelStyle,
    labelShowBg,
    labelBgStyle,
    labelBgPadding,
    labelBgBorderRadius,
  }: EdgeProps) {
    const path = data?.path;

    if (typeof path !== "string") return null;

    const middle = !label
      ? undefined
      : typeof data?.labelX === "number" && typeof data.labelY === "number"
        ? { x: data.labelX, y: data.labelY }
        : pathMiddle(path);

    return (
      <BaseEdge
        id={id}
        path={path}
        style={style}
        markerStart={markerStart}
        markerEnd={markerEnd}
        interactionWidth={interactionWidth}
        pointerEvents={interactionWidth === 0 ? "none" : undefined}
        label={label}
        labelX={middle?.x}
        labelY={middle?.y}
        labelStyle={labelStyle}
        labelShowBg={labelShowBg}
        labelBgStyle={labelBgStyle}
        labelBgPadding={labelBgPadding}
        labelBgBorderRadius={labelBgBorderRadius}
      />
    );
  },
};

function useEstablishedArrows(
  cards: Array<MeasuredCard>,
  edges: Array<Edge>,
  direction: GraphDirection,
  // The draft while it is in the writer's hand or has no place yet. It moves
  // over the map, so the arrows go around it only once it rests in a cell.
  heldDraftId: string | undefined
) {
  const [previous, setPrevious] = useState<{
    direction: GraphDirection;
    cards: Array<MeasuredCard>;
    edges: Map<string, Pick<Edge, "source" | "target">>;
    paths: Map<string, string>;
  } | null>(null);

  const established = cards.filter((card) => card.id !== heldDraftId);
  // Draft motion and edge paint changes do not invalidate established lanes.
  if (
    previous?.direction === direction &&
    previous.cards.length === established.length &&
    established.every(({ id, x, y, width, height }, i) => {
      const card = previous.cards[i];

      return (
        card.id === id &&
        card.x === x &&
        card.y === y &&
        card.width === width &&
        card.height === height
      );
    }) &&
    previous.edges.size === edges.length &&
    edges.every(({ id, source, target }) => {
      const edge = previous.edges.get(id);

      return edge?.source === source && edge.target === target;
    })
  ) {
    return previous.paths;
  }

  const paths = routeGraphArrows(established, edges, direction);
  setPrevious({
    direction,
    cards: established,
    edges: new Map(
      edges.map(({ id, source, target }) => [id, { source, target }])
    ),
    paths,
  });

  return paths;
}

function withRoute(edge: Edge, paths: ReadonlyMap<string, string>): Edge {
  const path = paths.get(edge.id);

  if (path) return { ...edge, type: "routed", data: { path } };

  // Keep the directed stroke if a port is blocked or not yet measured.
  return edge.type === "step" ? edge : { ...edge, type: "step" };
}

type GraphInteraction = {
  focusNodeIds: ReadonlyArray<string>;
  onEdgeClick: (hit: Extract<GraphHit, { kind: "edge" }>) => void;
  dock?: { nodeId: string; besideId: string; beforeId?: string };
  // A card that rests beside the docked card and moves with it.
  dockCompanion?: string;
  previewEdges: Array<Edge>;
  // Whether the dragged card can be let go on this card or arrow, with the
  // pointer on it (`under`) or only near it. Only such places draw the card
  // towards them.
  canPlace: (hit: GraphHit, under: boolean) => boolean;
  onDragOver: (hit: GraphHit | null) => void;
  onDrop: (hit: GraphHit | null) => void;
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
  compact?: boolean;
  // Merged onto the wrapper. A graph in a box under 500px tall passes min-h-0.
  className?: string;
  // What a screen reader hears for the arrow between two slugs. Without it,
  // xyflow reads "Edge from <source> to <target>".
  edgeLabel?: (source: string, target: string) => string;
  // Classes for the arrow between two slugs, so one arrow can read apart
  // from the rest, as a proposed one does.
  edgeClassName?: (source: string, target: string) => string | undefined;
  // The one card that may be dragged; every other card stays where the layout
  // put it. On a placement map the card returns to its dock place when let go,
  // and the drop is what lies under the pointer. Other canvases use the
  // dropped card's centre.
  draggableSlug?: string;
  onDrop?: (target: string | null) => void;
  interaction?: GraphInteraction;
};

// Changes whenever a card moves or xyflow measures a new size along either
// axis, so the view refits to what is drawn. Hover and other data do not count,
// nor does a card in the hand: the view holds still under a drag.
export function layoutSignature(nodes: Array<Node>) {
  return nodes
    .filter((n) => !n.dragging)
    .map(
      (n) =>
        `${n.id}:${n.position.x}:${n.position.y}:${n.measured?.width}:${n.measured?.height}`
    )
    .join("|");
}

// The frame grows from the draft card to the focus cards nearest it and stops
// before the next card would shrink the titles below MIN_FRAME_ZOOM.
function readableFrame(
  focusNodeIds: ReadonlyArray<string>,
  originId: string,
  getNodesBounds: (ids: Array<string>) => Rect,
  box: HTMLElement
) {
  const centre = (id: string) => {
    const { x, y, width, height } = getNodesBounds([id]);
    return { x: x + width / 2, y: y + height / 2 };
  };
  const origin = centre(originId);
  const nearest = [];
  for (const id of focusNodeIds) {
    if (id === originId) continue;
    const { x, y } = centre(id);
    nearest.push({ id, distance: (x - origin.x) ** 2 + (y - origin.y) ** 2 });
  }
  nearest.sort((a, b) => a.distance - b.distance);

  const framed = [originId];
  for (const { id } of nearest) {
    const { zoom } = getViewportForBounds(
      getNodesBounds([...framed, id]),
      box.clientWidth,
      box.clientHeight,
      0,
      1,
      FRAME_PADDING
    );

    if (zoom < MIN_FRAME_ZOOM) break;
    framed.push(id);
  }

  return framed;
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
  compact = false,
  className,
  edgeLabel,
  edgeClassName,
  draggableSlug,
  onDrop,
  interaction,
}: GuideGraphProps) {
  const direction = useGraphDirection();
  const {
    nodes,
    edges,
    onNodesChange,
    onEdgesChange,
    isLayoutSettled,
    slides,
  } = useGraphLayout({
    walkthroughData,
    targetSlug,
    hoveredGuide,
    nodeType,
    direction,
    nodeWidth: compact ? 160 : NODE_WIDTH,
    ...(interaction ? ATLAS_SPACING : compact ? COMPACT_SPACING : SPACING)[
      direction
    ],
    getNodeState,
    preserveDrawnEdges: Boolean(interaction),
    dock: interaction?.dock,
    dockCompanion: interaction?.dockCompanion,
  });

  // While the draft rests between two cards, the two proposal arrows stand
  // in for the arrow it splits. In the hand, that arrow is back to drop on.
  const dock = interaction?.dock;
  const inHand = nodes.some((n) => n.id === dock?.nodeId && n.dragging);
  const splitFrom = !inHand && dock?.beforeId ? dock.besideId : undefined;
  const splitTo = dock?.beforeId;
  const shownEdges = useMemo(
    () =>
      splitFrom
        ? edges.filter((e) => e.source !== splitFrom || e.target !== splitTo)
        : edges,
    [edges, splitFrom, splitTo]
  );
  const labelledEdges = useMemo(
    () =>
      edgeLabel || edgeClassName
        ? shownEdges.map((e) => ({
            ...e,
            ...(edgeLabel && { ariaLabel: edgeLabel(e.source, e.target) }),
            ...(edgeClassName && {
              className: edgeClassName(e.source, e.target),
            }),
          }))
        : shownEdges,
    [shownEdges, edgeLabel, edgeClassName]
  );

  const measured = useMemo(() => measuredCards(nodes), [nodes]);
  const resting = Boolean(dock) && !inHand;
  const established = useEstablishedArrows(
    measured,
    shownEdges,
    direction,
    interaction && !resting ? targetSlug : undefined
  );
  // Slides end after the cascade, so a later relayout does not slide.
  const [slid, setSlid] = useState(slides);
  useEffect(() => {
    if (!slides.size) return;

    const timeout = setTimeout(() => setSlid(slides), SLIDE_MS);
    return () => clearTimeout(timeout);
  }, [slides]);
  const sliding = slides === slid ? undefined : slides;
  const realEdges = useMemo(
    () =>
      labelledEdges.map((edge) => {
        const routed = withRoute(edge, established);

        if (!sliding?.has(edge.source) && !sliding?.has(edge.target))
          return routed;

        return { ...routed, className: cn(routed.className, ARRIVE) };
      }),
    [established, labelledEdges, sliding]
  );
  const previewEdges = interaction?.previewEdges;
  const renderedEdges = useMemo(() => {
    if (!previewEdges?.length) return realEdges;

    const routed = previewEdges.filter((edge) => !edge.data?.straight);
    const previews = new Map(
      routeGraphArrowPreviews(measured, routed, direction, established)
    );
    const boxes = new Map(measured.map((card) => [card.id, card]));
    for (const edge of previewEdges) {
      const source = boxes.get(edge.source);
      const target = boxes.get(edge.target);

      if (edge.data?.straight && source && target)
        previews.set(edge.id, straightPath(source, target));
    }

    return [
      ...realEdges,
      ...previewEdges.map((edge) => {
        const routedEdge = withRoute(edge, previews);
        const path = previews.get(edge.id);

        if (!edge.label || !path) return routedEdge;

        const place = labelPlace(path, measured);
        return {
          ...routedEdge,
          data: { path, labelX: place.x, labelY: place.y },
        };
      }),
    ];
  }, [direction, established, realEdges, measured, previewEdges]);

  const handleNodeClick = useCallback(
    (_: React.MouseEvent, node: Node) => {
      onNodeClick?.(node.id);
    },
    [onNodeClick]
  );

  const flowNodes = useMemo(
    () =>
      nodes.map((n) => {
        const order = sliding?.get(n.id);
        const draggable = n.id === draggableSlug;

        if (order === undefined && !draggable) return n;

        return {
          ...n,
          ...(draggable && { draggable: true }),
          ...(order !== undefined && {
            className: cn(SLIDE, CASCADE[Math.min(order, CASCADE.length - 1)]),
          }),
        };
      }),
    [nodes, draggableSlug, sliding]
  );

  const {
    fitView,
    getNodesBounds,
    getIntersectingNodes,
    screenToFlowPosition,
  } = useReactFlow();
  const edgesById = useMemo(
    () => new Map(edges.map((edge) => [edge.id, edge])),
    [edges]
  );
  const wrapper = useRef<HTMLDivElement>(null);

  const pointerHit = useCallback(
    (event: MouseEvent) =>
      wrapper.current
        ? graphHit(
            wrapper.current,
            event,
            undefined,
            edgesById,
            screenToFlowPosition
          )
        : null,
    [edgesById, screenToFlowPosition]
  );
  const canPlace = interaction?.canPlace;
  const placeHit = useCallback(
    (event: MouseEvent | TouchEvent, draggedId: string) => {
      const point = pointOf(event);

      if (!wrapper.current || !point || !canPlace) return null;

      return nearestPlace(
        wrapper.current,
        point,
        draggedId,
        edgesById,
        measured,
        screenToFlowPosition,
        canPlace
      );
    },
    [canPlace, edgesById, measured, screenToFlowPosition]
  );
  const handleNodeDrag: OnNodeDrag = (event, node) => {
    interaction?.onDragOver(placeHit(event, node.id));
  };

  // Other canvases use the dropped card's centre rather than the pointer.
  const handleNodeDragStop = useCallback(
    (event: MouseEvent | TouchEvent, node: Node) => {
      if (interaction) {
        interaction.onDrop(placeHit(event, node.id));
        return;
      }

      const width = node.measured?.width ?? 0;
      const height = node.measured?.height ?? 0;
      const centre = {
        x: node.position.x + width / 2,
        y: node.position.y + height / 2,
        width: 1,
        height: 1,
      };
      const under = getIntersectingNodes(centre).find((n) => n.id !== node.id);

      onDrop?.(under?.id ?? null);
    },
    [getIntersectingNodes, interaction, onDrop, placeHit]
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

  const { theme } = useTheme();
  const refitKey = isLayoutSettled
    ? layoutSignature(
        interaction ? nodes.filter((node) => node.id !== targetSlug) : nodes
      )
    : null;
  const focusNodeIds = interaction?.focusNodeIds;
  const dragging = nodes.some((node) => node.dragging);
  const fit = useCallback(
    (duration = 0) => {
      const box = wrapper.current;
      if (compact && box && !isFullscreen && nodes.length) {
        const bounds = getNodesBounds(nodes);
        // Fit the proposed link first if fitting every node would make its label unreadable.
        if (
          bounds.width * 0.8 > box.clientWidth ||
          bounds.height * 0.8 > box.clientHeight
        ) {
          const ids = [
            { id: targetSlug },
            ...edges
              .filter((e) => e.target === targetSlug)
              .map((e) => ({ id: e.source })),
          ];
          return fitView({ nodes: ids, maxZoom: 1.2, padding: 0.1, duration });
        }
      }
      return fitView({ duration });
    },
    [compact, isFullscreen, nodes, edges, getNodesBounds, targetSlug, fitView]
  );
  const fitRef = useRef(fit);
  useEffect(() => {
    fitRef.current = fit;
  }, [fit]);

  const dockId = interaction?.dock?.besideId;
  const cameraEnabled = Boolean(focusNodeIds);
  const [canvasSize, setCanvasSize] = useState("");
  useEffect(() => {
    if (!cameraEnabled || !wrapper.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setCanvasSize(`${Math.round(width)}:${Math.round(height)}`);
    });
    observer.observe(wrapper.current);
    return () => observer.disconnect();
  }, [cameraEnabled]);
  const framing = useMemo(
    () => ({
      focusNodeIds,
      dockId,
      direction,
      isFullscreen,
      canvasSize,
      refitKey,
    }),
    [focusNodeIds, dockId, direction, isFullscreen, canvasSize, refitKey]
  );
  const lastFocus = useRef<typeof framing | null>(null);
  useEffect(() => {
    if (!focusNodeIds?.length || !isLayoutSettled || dragging) return;
    if (lastFocus.current === framing) return;
    lastFocus.current = framing;
    let framed = focusNodeIds;
    const box = wrapper.current;
    if (box) {
      framed = readableFrame(focusNodeIds, targetSlug, getNodesBounds, box);
    }
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)")
      .matches
      ? 0
      : 300;
    void fitView({
      nodes: framed.map((id) => ({ id })),
      padding: FRAME_PADDING,
      minZoom: MIN_FRAME_ZOOM,
      maxZoom: 1,
      duration,
    });
  }, [
    fitView,
    getNodesBounds,
    focusNodeIds,
    framing,
    targetSlug,
    isLayoutSettled,
    dragging,
  ]);

  useEffect(() => {
    if (!focusNodeIds && refitKey && !dragging) void fitRef.current();
  }, [focusNodeIds, refitKey, dragging]);

  useEffect(() => {
    if (focusNodeIds) return;
    if (compact && wrapper.current) {
      if (dragging) return;
      const observer = new ResizeObserver(() => {
        void fitRef.current();
      });
      observer.observe(wrapper.current);
      return () => observer.disconnect();
    }
    const timeout = setTimeout(() => {
      void fitRef.current(300);
    }, 50);

    return () => clearTimeout(timeout);
  }, [compact, isFullscreen, dragging, focusNodeIds]);

  return (
    <div
      ref={wrapper}
      className={cn(
        "relative h-full min-h-[500px] w-full transition-opacity duration-150",
        interaction || refitKey ? "opacity-100" : "opacity-0",
        className
      )}
    >
      <ReactFlow
        key={targetSlug}
        nodes={flowNodes}
        edges={renderedEdges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={handleNodeClick}
        onEdgeClick={
          interaction &&
          ((event) => {
            const hit = pointerHit(event.nativeEvent);

            if (hit?.kind === "edge") interaction.onEdgeClick(hit);
          })
        }
        onNodeMouseEnter={handleNodeMouseEnter}
        onNodeMouseLeave={handleNodeMouseLeave}
        onNodeDrag={interaction ? handleNodeDrag : undefined}
        onNodeDragStop={draggableSlug ? handleNodeDragStop : undefined}
        edgeTypes={atlasEdgeTypes}
        nodeTypes={nodeTypes}
        proOptions={{ hideAttribution: true }}
        fitView={!interaction}
        autoPanOnNodeDrag={!interaction}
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
