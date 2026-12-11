import { useEffect, useMemo, useState } from "react";
import { MarkerType, useEdgesState, useNodesState } from "@xyflow/react";
import type { Edge, Node } from "@xyflow/react";
import type { Walkthrough } from "@bluelearn/schemas";
import type { GraphDirection } from "@/lib/graphDirection";
import type { Cell } from "@/lib/graph/placementGrid";
import type { WalkthroughNode } from "@/lib/graph/walkthroughArrows";
import {
  DIMMED_EDGE_COLOR,
  EDGE_COLOR,
  EDGE_WIDTH,
  LIT_EDGE_WIDTH,
} from "@/lib/graphArrowInk";
import { LANE_GAP } from "@/lib/graphArrowLanes";
import { LEVEL_AXIS, gridPoint } from "@/lib/graphDirection";

import { atlasRows } from "@/lib/graph/atlasRows";
import { orderedLevels } from "@/lib/graph/levelOrder";
import { centredPosition, isAt, sizedCentres } from "@/lib/graph/places";
import {
  NO_SLIDES,
  clearLanes,
  makeRoom,
  slideOrder,
} from "@/lib/graph/placementGrid";
import { buildAdjacency, drawnArrows } from "@/lib/graph/walkthroughArrows";

// What the hook writes into every xyflow node's data. id and slug are dropped
// because xyflow keys by slug already.
export type GraphNodeData = Omit<WalkthroughNode, "id" | "slug"> & {
  isTarget: boolean;
  isHovered: boolean;
  isDimmed: boolean;
  direction: GraphDirection;
  // The card centres here once xyflow has measured it.
  center: { x: number; y: number };
  // Along the side its arrows leave and enter, the card is at least this
  // long, so each arrow keeps its own port.
  faceLength?: number;
};

// Per-node state that changes without moving anything, merged into node data on
// its own pass so a change never triggers a relayout.
type NodeState = Record<string, unknown>;

const NO_NODE_STATE = (): NodeState => ({});
// Between the docked card and its companion, room for a short arrow.
export const COMPANION_GAP = 28;
// Neighbouring ports start parallel runs, so they keep a lane apart.
export const PORT_PITCH = LANE_GAP;

const LIT_EDGE_COLOR = "var(--brand-bright-blue)";

type UseGraphLayoutProps = {
  walkthroughData: Walkthrough;
  targetSlug: string;
  hoveredGuide: string | null;
  nodeType: string;
  direction: GraphDirection;
  nodeWidth: number;
  // Between neighbouring cards of one level, and between neighbouring levels.
  nodeSpacing: number;
  levelSpacing: number;
  getNodeState?: (slug: string) => NodeState;
  preserveDrawnEdges?: boolean;
  // The draft card rests after `besideId`, or between it and `beforeId`.
  dock?: { nodeId: string; besideId: string; beforeId?: string };
  // A card that rests beside the docked card, in its lane, and moves with
  // it: below it on a horizontal map, right of it on a vertical map.
  dockCompanion?: string;
};

export function useGraphLayout({
  walkthroughData,
  targetSlug,
  hoveredGuide,
  nodeType,
  direction,
  nodeWidth,
  nodeSpacing,
  levelSpacing,
  getNodeState = NO_NODE_STATE,
  preserveDrawnEdges = false,
  dock,
  dockCompanion,
}: UseGraphLayoutProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  const { levelSlugs, arrows } = useMemo(() => {
    const levels = [...new Set(walkthroughData.nodes.map((n) => n.level))]
      .sort((a, b) => a - b)
      .map((level) =>
        walkthroughData.nodes
          .filter((n) => n.level === level)
          .map((n) => n.slug)
      );

    const drawn = drawnArrows(walkthroughData, preserveDrawnEdges);

    return {
      levelSlugs: preserveDrawnEdges ? levels : orderedLevels(levels, drawn),
      arrows: drawn,
    };
  }, [walkthroughData, preserveDrawnEdges]);

  // On a placement map every card stands in a cell, and its arrows lead to
  // its followers.
  const grid = useMemo(() => {
    if (!preserveDrawnEdges) return null;

    const adjacency = buildAdjacency(walkthroughData);
    const rows = atlasRows(walkthroughData.nodes, adjacency);
    const cells = new Map<string, Cell>();
    levelSlugs.forEach((slugs, level) => {
      for (const slug of slugs)
        cells.set(slug, { level, row: rows.get(slug)! });
    });

    return {
      cells: clearLanes(cells, adjacency.dependents).cells,
      followers: adjacency.dependents,
    };
  }, [walkthroughData, levelSlugs, preserveDrawnEdges]);

  // 1. Layout: positions and static node data. Deliberately independent of
  // hover and selection so those never move a node.
  useEffect(() => {
    const bySlug = new Map(walkthroughData.nodes.map((n) => [n.slug, n]));
    const centres = grid
      ? null
      : sizedCentres(levelSlugs, arrows, new Map(), direction, {
          nodeSpacing,
          levelSpacing,
        });
    const ports = new Map<string, { in: number; out: number }>();
    const portsOf = (slug: string) =>
      ports.get(slug) ?? ports.set(slug, { in: 0, out: 0 }).get(slug)!;
    for (const { source, target } of arrows) {
      portsOf(source).out++;
      portsOf(target).in++;
    }

    const newNodes: Array<Node> = [];
    levelSlugs.forEach((slugs, levelIdx) => {
      const halfSpan = (slugs.length - 1) / 2;

      slugs.forEach((slug, nodeIdx) => {
        const node = bySlug.get(slug)!;
        const center =
          centres?.get(slug) ??
          gridPoint(direction, {
            level: levelIdx * levelSpacing,
            across:
              (grid?.cells.get(slug)?.row ?? nodeIdx - halfSpan) * nodeSpacing,
          });
        const count = ports.get(slug);

        newNodes.push({
          id: slug,
          type: nodeType,
          // Placeholder until the measure pass below centres the card.
          position: { x: center.x - nodeWidth / 2, y: center.y },
          data: {
            title: node.title,
            summary: node.summary,
            level: node.level,
            duration_minutes: node.duration_minutes,
            tags: node.tags,
            isTarget: slug === targetSlug,
            isHovered: false,
            isDimmed: false,
            direction,
            center,
            ...(!grid &&
              count && {
                faceLength: (Math.max(count.in, count.out) + 1) * PORT_PITCH,
              }),
          } satisfies GraphNodeData,
        });
      });
    });

    setNodes(newNodes);
    setEdges(
      arrows.map(({ source, target }) => ({
        id: JSON.stringify([source, target]),
        source,
        target,
        type: "step",
        style: { stroke: EDGE_COLOR, strokeWidth: EDGE_WIDTH },
        animated: false,
        zIndex: 0,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: EDGE_COLOR,
        },
      }))
    );
  }, [
    walkthroughData,
    levelSlugs,
    arrows,
    targetSlug,
    nodeType,
    direction,
    nodeWidth,
    nodeSpacing,
    levelSpacing,
    grid,
    setNodes,
    setEdges,
  ]);

  // Callers may pass a new dock object on every render; its fields decide.
  const draftId = dock?.nodeId;
  const besideId = dock?.besideId;
  const beforeId = dock?.beforeId;
  const inHand = nodes.some((n) => n.id === draftId && n.dragging);
  // Along the rows, the draft's half and the length of the card beside it.
  const along = LEVEL_AXIS[direction] === "x" ? "height" : "width";
  const draftHalf =
    (nodes.find((n) => n.id === draftId)?.measured?.[along] ?? 0) / 2;
  const companionLength =
    (dockCompanion &&
      nodes.find((n) => n.id === dockCompanion)?.measured?.[along]) ||
    0;
  // The draft's cell: the level after `besideId`, on the row of `beforeId`
  // or else of `besideId`. Cards in the way move, unless the draft is in
  // the hand.
  const room = useMemo(() => {
    const after = besideId && grid?.cells.get(besideId);

    if (!draftId || !grid || !after) return null;

    const before = beforeId ? grid.cells.get(beforeId) : undefined;
    const place = { level: after.level + 1, row: (before ?? after).row };
    // The companion rests on the next rows, so their cards make way too.
    const reach =
      draftHalf && companionLength
        ? draftHalf + COMPANION_GAP + companionLength
        : 0;
    let rows = 1;
    while (reach > rows * nodeSpacing - draftHalf) rows++;

    if (inHand) return { draftId, place, moved: new Map<string, Cell>() };

    const cells = new Map(grid.cells);
    cells.delete(draftId);
    if (dockCompanion) cells.delete(dockCompanion);

    return {
      draftId,
      place,
      moved: makeRoom(cells, { ...place, rows }, grid.followers, beforeId),
    };
  }, [
    draftId,
    besideId,
    beforeId,
    dockCompanion,
    grid,
    inHand,
    draftHalf,
    companionLength,
    nodeSpacing,
  ]);
  // Where the docked card, its companion and the cards that made way rest,
  // by node id.
  const restingPlaces = useMemo(() => {
    const places = new Map<string, { x: number; y: number }>();

    if (!room) return places;

    const centre = ({ level, row }: Cell, beyond = 0) =>
      gridPoint(direction, {
        level: level * levelSpacing,
        across: row * nodeSpacing + beyond,
      });
    places.set(room.draftId, centre(room.place));
    if (dockCompanion && companionLength && draftHalf) {
      places.set(
        dockCompanion,
        centre(room.place, draftHalf + COMPANION_GAP + companionLength / 2)
      );
    }
    for (const [id, cell] of room.moved) places.set(id, centre(cell));

    return places;
  }, [
    room,
    dockCompanion,
    draftHalf,
    companionLength,
    direction,
    levelSpacing,
    nodeSpacing,
  ]);
  // The cards that change cell with the latest room, nearest the draft
  // first: they slide there in a short cascade.
  const [motion, setMotion] = useState({ room, slides: NO_SLIDES });
  if (motion.room !== room) {
    const slides = grid ? slideOrder(motion.room, room, grid.cells) : NO_SLIDES;
    setMotion({ room, slides: slides.size ? slides : motion.slides });
  }
  // On the read-only graph the measured cards set the spacing: a card grown
  // for its arrows pushes its neighbours and the next levels away.
  const places = useMemo(() => {
    if (preserveDrawnEdges) return restingPlaces;

    const sizes = new Map<string, { width: number; height: number }>();
    for (const { id, measured } of nodes) {
      if (measured?.width && measured.height)
        sizes.set(id, { width: measured.width, height: measured.height });
    }

    return sizedCentres(levelSlugs, arrows, sizes, direction, {
      nodeSpacing,
      levelSpacing,
    });
  }, [
    preserveDrawnEdges,
    restingPlaces,
    nodes,
    levelSlugs,
    arrows,
    direction,
    nodeSpacing,
    levelSpacing,
  ]);
  useEffect(() => {
    setNodes((nds) => {
      const next = nds.map((n) => {
        const center = places.get(n.id);
        const position = centredPosition(n, center);

        if (n.dragging || !position || isAt(n, position)) return n;
        if (preserveDrawnEdges || !center) return { ...n, position };

        return { ...n, position, data: { ...n.data, center } };
      });

      return next.some((n, i) => n !== nds[i]) ? next : nds;
    });
  }, [setNodes, places, preserveDrawnEdges]);
  const isLayoutSettled =
    nodes.length > 0 &&
    nodes.every((n) => {
      const position = centredPosition(n, places.get(n.id));
      return (
        n.dragging ||
        (position !== null && (n.id === dock?.nodeId || isAt(n, position)))
      );
    });

  // State: hover highlighting plus whatever getNodeState reports, applied
  // without re-running layout.
  useEffect(() => {
    const { prereqs, dependents } = buildAdjacency(walkthroughData);

    // Everything upstream and downstream of the hovered node stays lit; the
    // rest dims.
    const highlighted = new Set<string>();
    if (hoveredGuide) {
      const walk = (adjacency: Map<string, Array<string>>) => {
        const queue = [hoveredGuide];
        const visited = new Set<string>();
        while (queue.length > 0) {
          const cur = queue.shift()!;
          if (visited.has(cur)) continue;
          visited.add(cur);
          highlighted.add(cur);
          queue.push(...(adjacency.get(cur) ?? []));
        }
      };
      walk(prereqs);
      walk(dependents);
    }

    setNodes((nds) =>
      nds.map((n) => {
        const next = {
          ...getNodeState(n.id),
          isDimmed: hoveredGuide !== null && !highlighted.has(n.id),
          isHovered: n.id === hoveredGuide,
        };

        const unchanged = Object.entries(next).every(
          ([key, value]) => n.data[key] === value
        );
        return unchanged ? n : { ...n, data: { ...n.data, ...next } };
      })
    );

    setEdges((eds) =>
      eds
        .map((e) => {
          const isDimmed =
            hoveredGuide !== null &&
            !(highlighted.has(e.source) && highlighted.has(e.target));
          const strokeColor = isDimmed
            ? DIMMED_EDGE_COLOR
            : hoveredGuide
              ? LIT_EDGE_COLOR
              : EDGE_COLOR;
          const strokeWidth =
            hoveredGuide && !isDimmed ? LIT_EDGE_WIDTH : EDGE_WIDTH;
          const animated = hoveredGuide !== null && !isDimmed;

          if (
            !e.style ||
            e.style.stroke !== strokeColor ||
            e.style.strokeWidth !== strokeWidth ||
            e.animated !== animated
          ) {
            return {
              ...e,
              style: { ...e.style, stroke: strokeColor, strokeWidth },
              animated,
              markerEnd: { type: MarkerType.ArrowClosed, color: strokeColor },
            };
          }
          return e;
        })
        .sort(
          (a, b) => Number(Boolean(a.animated)) - Number(Boolean(b.animated))
        )
    );
  }, [hoveredGuide, getNodeState, walkthroughData, setNodes, setEdges]);

  return {
    nodes,
    edges,
    onNodesChange,
    onEdgesChange,
    setNodes,
    isLayoutSettled,
    slides: motion.slides,
  };
}
