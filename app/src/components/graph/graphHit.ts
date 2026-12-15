import type { Edge, XYPosition } from "@xyflow/react";
import type { MeasuredCard } from "@/lib/graph/measuredCards";
import { distanceToArrowSquared } from "@/lib/graph/arrowPath";

type ToFlowPosition = (point: XYPosition) => XYPosition;

export type GraphHit =
  | { kind: "node"; id: string }
  | { kind: "edge"; source: string; target: string };

type ClientPoint = { clientX: number; clientY: number };

export function pointOf(event: MouseEvent | TouchEvent): ClientPoint | null {
  const point =
    "changedTouches" in event ? event.changedTouches.item(0) : event;

  return !point || event.type === "touchcancel" ? null : point;
}

function bandArrow(element: Element, edges: ReadonlyMap<string, Edge>) {
  if (!element.matches("path.react-flow__edge-interaction")) return null;

  const group = element.closest(".react-flow__edge");
  const edge = edges.get(group?.getAttribute("data-id") ?? "");
  const path = element.getAttribute("d");

  if (!group || !edge || !path || getComputedStyle(group).opacity === "0")
    return null;

  return { edge, path };
}

// Browser hit testing supplies the stroke candidates, including those behind
// the dragged card. When their hit bands overlap, draw order is not distance.
export function graphHit(
  wrapper: HTMLElement,
  point: ClientPoint,
  draggedId: string | undefined,
  edges: ReadonlyMap<string, Edge>,
  toFlowPosition: ToFlowPosition
): GraphHit | null {
  const candidates: Array<{ edge: Edge; path: string }> = [];
  for (const element of wrapper.ownerDocument.elementsFromPoint(
    point.clientX,
    point.clientY
  )) {
    if (!wrapper.contains(element)) continue;

    const nodeId =
      element.closest<HTMLElement>(".react-flow__node")?.dataset.id;

    if (nodeId && nodeId !== draggedId) return { kind: "node", id: nodeId };

    const arrow = bandArrow(element, edges);
    if (arrow) candidates.push(arrow);
  }

  let best = candidates.at(0)?.edge;
  if (candidates.length > 1) {
    const position = toFlowPosition({ x: point.clientX, y: point.clientY });
    let distance = Infinity;

    for (const { edge, path } of candidates) {
      const next = distanceToArrowSquared(position, path);

      if (next >= distance) continue;

      distance = next;
      best = edge;
    }
  }

  return best
    ? { kind: "edge", source: best.source, target: best.target }
    : null;
}

// How far a dragged card reaches for a place, in screen pixels: a fingertip.
export const PLACE_REACH = 48;

// A dragged card goes to a place it can take under the pointer, else to the
// nearest card or arrow within reach that can take it. A place it cannot take
// is still reported when nothing near can, so its refusal can be told.
export function nearestPlace(
  wrapper: HTMLElement,
  point: ClientPoint,
  draggedId: string,
  edges: ReadonlyMap<string, Edge>,
  cards: ReadonlyArray<MeasuredCard>,
  toFlowPosition: ToFlowPosition,
  canPlace: (hit: GraphHit, under: boolean) => boolean
): GraphHit | null {
  const under = graphHit(wrapper, point, draggedId, edges, toFlowPosition);

  if (under && canPlace(under, true)) return under;

  const position = toFlowPosition({ x: point.clientX, y: point.clientY });
  const reach =
    toFlowPosition({ x: point.clientX + PLACE_REACH, y: point.clientY }).x -
    position.x;
  let distance = reach ** 2;
  let best: GraphHit | null = null;

  for (const card of cards) {
    if (card.id === draggedId) continue;

    const dx = Math.max(
      card.x - position.x,
      0,
      position.x - card.x - card.width
    );
    const dy = Math.max(
      card.y - position.y,
      0,
      position.y - card.y - card.height
    );
    const next = dx ** 2 + dy ** 2;
    const hit: GraphHit = { kind: "node", id: card.id };

    if (next >= distance || !canPlace(hit, false)) continue;

    distance = next;
    best = hit;
  }

  for (const element of wrapper.querySelectorAll(
    "path.react-flow__edge-interaction"
  )) {
    const arrow = bandArrow(element, edges);

    if (!arrow) continue;

    const next = distanceToArrowSquared(position, arrow.path);
    const hit: GraphHit = {
      kind: "edge",
      source: arrow.edge.source,
      target: arrow.edge.target,
    };

    if (next >= distance || !canPlace(hit, false)) continue;

    distance = next;
    best = hit;
  }

  return best ?? under;
}
