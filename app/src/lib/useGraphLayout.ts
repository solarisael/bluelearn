import { useEffect, useMemo, useState } from "react";
import { MarkerType, useEdgesState, useNodesState } from "@xyflow/react";
import type { Edge, Node } from "@xyflow/react";
import type { Walkthrough } from "@bluelearn/schemas";
import type { GraphDirection } from "@/lib/graphDirection";
import { CARD_GAP, LANE_GAP } from "@/lib/graphArrowLanes";
import { LEVEL_AXIS, gridPoint } from "@/lib/graphDirection";

type WalkthroughNode = Walkthrough["nodes"][number];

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

// Lighter than a card border, so the cards read first. 65% keeps the line at
// 3:1 against the page.
const EDGE_COLOR =
  "color-mix(in srgb, var(--muted-foreground) 65%, var(--border))";
const DIMMED_EDGE_COLOR = "var(--border)";
const LIT_EDGE_COLOR = "var(--brand-bright-blue)";
const EDGE_WIDTH = 1.5;
const LIT_EDGE_WIDTH = 3;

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

// Maps prerequisite -> dependent edges onto slugs, which is what xyflow keys
// nodes by. Returns both directions since hovering walks the DAG each way.
function buildAdjacency(walkthroughData: Walkthrough) {
  const idToSlug = new Map(walkthroughData.nodes.map((n) => [n.id, n.slug]));

  const prereqs = new Map<string, Array<string>>();
  const dependents = new Map<string, Array<string>>();
  walkthroughData.nodes.forEach((n) => {
    prereqs.set(n.slug, []);
    dependents.set(n.slug, []);
  });

  walkthroughData.edges.forEach((edge) => {
    const from = idToSlug.get(edge.from_id);
    const to = idToSlug.get(edge.to_id);
    if (from && to) {
      prereqs.get(to)!.push(from);
      dependents.get(from)!.push(to);
    }
  });

  return { prereqs, dependents };
}

function atlasRows(
  nodes: Array<WalkthroughNode>,
  { prereqs, dependents }: ReturnType<typeof buildAdjacency>
) {
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const index = new Map(nodes.map((node, at) => [node.slug, at]));
  const seen = new Set<string>();
  const rows = new Map<string, number>();
  let bandStart = 0;

  for (const { slug } of nodes) {
    if (seen.has(slug)) continue;
    if (!prereqs.get(slug)!.length && !dependents.get(slug)!.length) continue;

    const group = [slug];
    seen.add(slug);
    for (const member of group) {
      for (const neighbours of [
        prereqs.get(member)!,
        dependents.get(member)!,
      ]) {
        for (const next of neighbours) {
          if (seen.has(next)) continue;
          seen.add(next);
          group.push(next);
        }
      }
    }

    // On one level, cards take their rows in the order the nodes arrive.
    group.sort(
      (a, b) =>
        bySlug.get(a)!.level - bySlug.get(b)!.level ||
        index.get(a)! - index.get(b)!
    );
    let top = bandStart;
    let bottom = bandStart;
    const occupied = new Map<number, Set<number>>();
    for (const member of group) {
      const level = bySlug.get(member)!.level;
      let row = bandStart;
      let nearestLevel = -Infinity;
      // Follow the local branch. An arrow that skips levels does not pull
      // the last card back toward a distant ancestor.
      for (const parent of prereqs.get(member)!) {
        const parentLevel = bySlug.get(parent)!.level;
        if (parentLevel < level && parentLevel > nearestLevel) {
          row = rows.get(parent)!;
          nearestLevel = parentLevel;
        }
      }

      // A direct edge and a longer chain can meet at the same guide. If
      // the chain blocks the direct edge's row, let the guide meet the
      // bypass instead of sending the arrow back around the last card.
      let bypassFrom = level;
      for (const parent of prereqs.get(member)!) {
        const parentLevel = bySlug.get(parent)!.level;
        if (parentLevel < nearestLevel && rows.get(parent) === row) {
          bypassFrom = Math.min(bypassFrom, parentLevel);
        }
      }

      if (bypassFrom < level) {
        const blocked = new Set<number>();
        for (const [column, lanes] of occupied) {
          if (column <= bypassFrom || column > level) continue;
          for (const lane of lanes) blocked.add(lane);
        }

        let distance = 1;
        while (blocked.has(row - distance) && blocked.has(row + distance))
          distance++;
        row += blocked.has(row - distance) ? distance : -distance;
      }

      let taken = occupied.get(level);
      if (!taken) occupied.set(level, (taken = new Set()));
      while (taken.has(row)) row++;
      taken.add(row);
      rows.set(member, row);
      top = Math.min(top, row);
      bottom = Math.max(bottom, row);
    }

    const shift = bandStart - top;
    if (shift) {
      for (const member of group) rows.set(member, rows.get(member)! + shift);
    }
    bandStart = bottom + shift + 2;
  }

  // Loose guides stay visible without reserving space inside any branch.
  for (const { slug } of nodes) {
    if (!rows.has(slug)) rows.set(slug, bandStart++);
  }

  return rows;
}

// A card's place on a placement map: its level's place among the levels,
// and its row.
export type Cell = { level: number; row: number };

const cellKey = ({ level, row }: Cell) => `${level}:${row}`;

// Makes room for the draft at `place`, `rows` cells long, and returns the
// cards that moved, at their new cells. The card the draft lands on steps
// one row aside, unless it is the card the draft goes `before`: that one
// steps one level on, and so does each follower it lands on or passes. A
// moved card pushes the card it lands on the same way, so only cards in the
// way move. Cards in the read-first card's cells always step to the next
// rows; the push out of the draft's own cell tries both sides and keeps the
// one that moves fewer cards, then the one whose moved cards' arrows cross
// fewer others, then the next rows.
export function makeRoom(
  cells: ReadonlyMap<string, Cell>,
  place: Cell & { rows: number },
  followers: ReadonlyMap<string, ReadonlyArray<string>>,
  before?: string,
  lanes: ReadonlySet<string> = NO_LANES
) {
  const next = pushRows(cells, place, followers, before, 1, lanes);
  const previous = pushRows(cells, place, followers, before, -1, lanes);

  if (previous.size !== next.size)
    return previous.size < next.size ? previous : next;

  let same = true;
  for (const [id, cell] of next) {
    const other = previous.get(id);
    if (!other || cellKey(other) !== cellKey(cell)) same = false;
  }

  if (same) return next;

  return crossingsOf(cells, previous, followers) <
    crossingsOf(cells, next, followers)
    ? previous
    : next;
}

const NO_LANES: ReadonlySet<string> = new Set();

export type Lane = { source: string; target: string; row: number };

// Gives each arrow that skips levels a lane: one row through every level it
// passes, between its source's row and its target's row. The row with the
// fewest cards in the way wins, then the one nearest the target, then the
// source. Cards in a lane step aside as they do for the draft, and no card
// or later lane takes a lane cell. Shorter skips choose first. An arrow that
// a longer path already implies gets no lane, so its chain stays straight.
export function clearLanes(
  cells: ReadonlyMap<string, Cell>,
  followers: ReadonlyMap<string, ReadonlyArray<string>>
) {
  const prereqs = new Map<string, Array<string>>();
  for (const [source, targets] of followers) {
    for (const target of targets) {
      const before = prereqs.get(target);
      if (before) before.push(source);
      else prereqs.set(target, [source]);
    }
  }

  const placed = new Map(cells);
  const skips: Array<[source: string, target: string, length: number]> = [];
  for (const [source, targets] of followers) {
    for (const target of targets) {
      const from = cells.get(source);
      const to = cells.get(target);
      if (!from || !to || to.level - from.level < 2) continue;
      if (isImplied(prereqs, source, target)) continue;

      skips.push([source, target, to.level - from.level]);
    }
  }
  skips.sort(
    (a, b) => a[2] - b[2] || compareIds(a[0], b[0]) || compareIds(a[1], b[1])
  );

  const taken = new Set<string>();
  const lanes: Array<Lane> = [];
  for (const [source, target] of skips) {
    const from = placed.get(source)!;
    const to = placed.get(target)!;
    const at = new Map<string, string>();
    for (const [id, cell] of placed) at.set(cellKey(cell), id);

    // Positive when `row` is farther from the target, then from the source.
    const farther = (row: number, than: number) =>
      Math.abs(row - to.row) - Math.abs(than - to.row) ||
      Math.abs(row - from.row) - Math.abs(than - from.row);
    let best: { row: number; cards: number } | null = null;
    for (
      let row = Math.min(from.row, to.row);
      row <= Math.max(from.row, to.row);
      row++
    ) {
      let cards = 0;
      let free = true;
      for (let level = from.level + 1; level < to.level; level++) {
        const key = cellKey({ level, row });
        if (taken.has(key)) free = false;
        if (at.has(key)) cards++;
      }

      if (!free) continue;
      if (best && (cards - best.cards || farther(row, best.row)) >= 0) continue;

      best = { row, cards };
    }

    if (!best) continue;

    const { row } = best;
    for (let level = from.level + 1; level < to.level; level++)
      taken.add(cellKey({ level, row }));
    for (let level = from.level + 1; level < to.level; level++) {
      const place = { level, row, rows: 1 };

      if (!at.has(cellKey(place))) continue;

      const moved = makeRoom(placed, place, followers, undefined, taken);
      for (const [id, cell] of moved) placed.set(id, cell);
      at.clear();
      for (const [id, cell] of placed) at.set(cellKey(cell), id);
    }
    lanes.push({ source, target, row });
  }

  return { cells: placed, lanes };
}

function compareIds(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function pushRows(
  cells: ReadonlyMap<string, Cell>,
  place: Cell & { rows: number },
  followers: ReadonlyMap<string, ReadonlyArray<string>>,
  before: string | undefined,
  side: 1 | -1,
  lanes: ReadonlySet<string>
) {
  const at = new Map<string, string>();
  for (const [id, cell] of cells) at.set(cellKey(cell), id);
  const moved = new Map<string, Cell>();
  const cellOf = (id: string) => moved.get(id) ?? cells.get(id)!;

  // `id` takes `cell`, or the draft does; the card there makes way. A push
  // keeps the row side of the cascade it belongs to.
  const take = (
    cell: Cell,
    id: string | undefined,
    levelStep: boolean,
    rowSide: 1 | -1
  ) => {
    const there = at.get(cellKey(cell));

    if (id) at.set(cellKey(cell), id);
    else at.delete(cellKey(cell));

    if (id && levelStep) {
      for (const next of followers.get(id) ?? []) {
        if (cellOf(next).level <= cell.level) move(next, true, rowSide);
      }
    }

    if (!there || cellKey(cellOf(there)) !== cellKey(cell)) return;

    move(there, !id && there === before, rowSide);
  };
  const move = (id: string, levelStep: boolean, rowSide: 1 | -1) => {
    const from = cellOf(id);
    const to = levelStep
      ? { level: from.level + 1, row: from.row }
      : { level: from.level, row: from.row + rowSide };
    while (!levelStep && lanes.has(cellKey(to))) to.row += rowSide;

    if (at.get(cellKey(from)) === id) at.delete(cellKey(from));
    moved.set(id, to);
    take(to, id, levelStep, rowSide);
  };

  take(place, undefined, false, side);
  for (let row = place.row + 1; row < place.row + place.rows; row++)
    take({ level: place.level, row }, undefined, false, 1);

  return moved;
}

// How many pairs of arrows cross as straight lines between card centres,
// counting only pairs where an arrow touches a moved card.
function crossingsOf(
  cells: ReadonlyMap<string, Cell>,
  moved: ReadonlyMap<string, Cell>,
  followers: ReadonlyMap<string, ReadonlyArray<string>>
) {
  const levelOf = new Map<string, number>();
  const rowOf = new Map<string, number>();
  for (const [id, cell] of cells) {
    const { level, row } = moved.get(id) ?? cell;
    levelOf.set(id, level);
    rowOf.set(id, row);
  }
  const arrows: Array<[string, string]> = [];
  for (const [from, targets] of followers) {
    for (const to of targets) {
      if (cells.has(from) && cells.has(to)) arrows.push([from, to]);
    }
  }
  const touches = arrows.map(([from, to]) => moved.has(from) || moved.has(to));

  let count = 0;
  for (let i = 0; i < arrows.length; i++) {
    if (!touches[i]) continue;

    for (let j = 0; j < arrows.length; j++) {
      // A pair of touching arrows counts once.
      if (j === i || (touches[j] && j < i)) continue;
      if (straightLinesCross(arrows[i], arrows[j], levelOf, rowOf)) count++;
    }
  }

  return count;
}

type Room = { place: Cell; moved: ReadonlyMap<string, Cell> };

const NO_SLIDES: ReadonlyMap<string, number> = new Map();

// The cards whose cell differs between two rooms, by their place in the
// cascade: nearest the draft place that moved them first.
function slideOrder(
  from: Room | null,
  to: Room | null,
  home: ReadonlyMap<string, Cell>
) {
  const distances: Array<[string, number]> = [];

  for (const id of new Set([
    ...(from?.moved.keys() ?? []),
    ...(to?.moved.keys() ?? []),
  ])) {
    const cell = home.get(id);
    const was = from?.moved.get(id) ?? cell;
    const now = to?.moved.get(id) ?? cell;

    if (!cell || !was || !now || cellKey(was) === cellKey(now)) continue;

    const { place } = to?.moved.has(id) ? to : from!;
    distances.push([
      id,
      Math.abs(cell.level - place.level) + Math.abs(cell.row - place.row),
    ]);
  }
  distances.sort((a, b) => a[1] - b[1]);

  return new Map(distances.map(([id], order) => [id, order]));
}

export function getTargetPrerequisiteWalkthrough(
  walkthroughData: Walkthrough,
  targetSlug: string
) {
  const target = walkthroughData.nodes.find((node) => node.slug === targetSlug);
  if (!target) return { nodes: [], edges: [] };

  const incoming = new Map<string, Array<string>>();
  for (const edge of walkthroughData.edges) {
    const prerequisites = incoming.get(edge.to_id);
    if (prerequisites) {
      prerequisites.push(edge.from_id);
    } else {
      incoming.set(edge.to_id, [edge.from_id]);
    }
  }

  const reachable = new Set([target.id]);
  const pending = [target.id];
  while (pending.length > 0) {
    const nodeId = pending.pop()!;
    for (const prerequisiteId of incoming.get(nodeId) ?? []) {
      if (!reachable.has(prerequisiteId)) {
        reachable.add(prerequisiteId);
        pending.push(prerequisiteId);
      }
    }
  }

  const nodes = walkthroughData.nodes.filter((node) => reachable.has(node.id));
  const nodeIds = new Set(nodes.map((node) => node.id));

  return {
    nodes,
    edges: walkthroughData.edges.filter(
      (edge) => nodeIds.has(edge.from_id) && nodeIds.has(edge.to_id)
    ),
  };
}

// Whether a longer path of arrows already leads from `source` to `target`.
function isImplied(
  prereqs: ReadonlyMap<string, ReadonlyArray<string>>,
  source: string,
  target: string
) {
  const isAncestor = (ancestor: string, node: string): boolean => {
    const queue = [...(prereqs.get(node) ?? [])];
    const visited = new Set<string>(queue);

    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (curr === ancestor) return true;

      for (const p of prereqs.get(curr) ?? []) {
        if (!visited.has(p)) {
          visited.add(p);
          queue.push(p);
        }
      }
    }
    return false;
  };

  return (prereqs.get(target) ?? []).some(
    (other) => other !== source && isAncestor(source, other)
  );
}

// Prerequisite -> dependent arrows to draw. Unless every drawn arrow must
// stay, an arrow is dropped when another prerequisite of the same guide
// already leads back to its source, so only the closest dependency shows.
function drawnArrows(
  walkthroughData: Walkthrough,
  preserveDrawnEdges: boolean
) {
  const { prereqs } = buildAdjacency(walkthroughData);

  const arrows: Array<{ source: string; target: string }> = [];
  for (const { slug } of walkthroughData.nodes) {
    for (const source of prereqs.get(slug) ?? []) {
      if (preserveDrawnEdges || !isImplied(prereqs, source, slug))
        arrows.push({ source, target: slug });
    }
  }

  return arrows;
}

const ORDER_SWEEPS = 12;

// Orders the cards inside each level so fewer arrows cross. Each sweep runs
// over the levels, forward or back, and stands every card at the mean place
// of the cards its arrows reach in the levels already swept, then swaps
// neighbouring cards while a swap alone removes crossings. The arrival order
// with those swaps alone is tried last. The order with the fewest crossings
// of straight lines between centres wins. Cards with no arrow keep their
// slots, and ties keep the order the cards arrived in.
export function orderedLevels(
  levels: ReadonlyArray<ReadonlyArray<string>>,
  arrows: ReadonlyArray<{ source: string; target: string }>
) {
  const levelOf = new Map<string, number>();
  const arrival = new Map<string, number>();
  levels.forEach((slugs, at) => {
    slugs.forEach((slug, i) => {
      levelOf.set(slug, at);
      arrival.set(slug, i);
    });
  });

  const joined = new Map<string, Array<string>>();
  const touching = new Map<string, Array<number>>();
  const links: Array<[string, string]> = [];
  for (const { source, target } of arrows) {
    if (!levelOf.has(source) || !levelOf.has(target)) continue;

    for (const end of [source, target]) {
      const at = touching.get(end);
      if (at) at.push(links.length);
      else touching.set(end, [links.length]);
    }
    links.push([source, target]);
    for (const [from, to] of [
      [source, target],
      [target, source],
    ]) {
      const ends = joined.get(from);
      if (ends) ends.push(to);
      else joined.set(from, [to]);
    }
  }

  const place = new Map<string, number>();
  const placeLevel = (slugs: ReadonlyArray<string>) =>
    slugs.forEach((slug, i) => place.set(slug, i - (slugs.length - 1) / 2));
  // All crossings, or only those of an arrow at one of `cards`.
  const crossings = (cards?: ReadonlyArray<string>) => {
    const mine = cards && new Set(cards.flatMap((card) => touching.get(card)!));
    let count = 0;
    for (let i = 0; i < links.length; i++) {
      for (let j = i + 1; j < links.length; j++) {
        if (mine && !mine.has(i) && !mine.has(j)) continue;
        if (straightLinesCross(links[i], links[j], levelOf, place)) count++;
      }
    }
    return count;
  };
  const order = levels.map((slugs) => [...slugs]);
  order.forEach(placeLevel);
  const swapNeighbours = () => {
    for (let swapped = true; swapped; ) {
      swapped = false;
      for (const slugs of [...order].reverse()) {
        for (let i = 0; i + 1 < slugs.length; i++) {
          const pair = [slugs[i], slugs[i + 1]];

          if (!joined.has(pair[0]) || !joined.has(pair[1])) continue;

          const before = crossings(pair);
          [slugs[i], slugs[i + 1]] = [slugs[i + 1], slugs[i]];
          placeLevel(slugs);

          if (crossings(pair) < before) {
            swapped = true;
          } else {
            [slugs[i], slugs[i + 1]] = [slugs[i + 1], slugs[i]];
            placeLevel(slugs);
          }
        }
      }
    }
  };

  let best = order.map((slugs) => [...slugs]);
  let fewest = crossings();
  for (let sweep = 0; sweep < ORDER_SWEEPS && fewest > 0; sweep++) {
    const forward = sweep % 2 === 0;

    for (let step = 1; step < order.length; step++) {
      const at = forward ? step : order.length - 1 - step;
      const slugs = order[at];
      const movable = slugs.filter((slug) => joined.has(slug));
      const key = new Map<string, number>();
      for (const slug of movable) {
        const swept = joined
          .get(slug)!
          .filter((other) =>
            forward ? levelOf.get(other)! < at : levelOf.get(other)! > at
          );
        key.set(
          slug,
          swept.length === 0
            ? place.get(slug)!
            : swept.reduce((sum, other) => sum + place.get(other)!, 0) /
                swept.length
        );
      }
      movable.sort(
        (a, b) => key.get(a)! - key.get(b)! || arrival.get(a)! - arrival.get(b)!
      );

      let next = 0;
      order[at] = slugs.map((slug) =>
        joined.has(slug) ? movable[next++] : slug
      );
      placeLevel(order[at]);
    }

    swapNeighbours();

    const count = crossings();
    if (count < fewest) {
      best = order.map((slugs) => [...slugs]);
      fewest = count;
    }
  }

  levels.forEach((slugs, at) => {
    order[at] = [...slugs];
    placeLevel(order[at]);
  });
  swapNeighbours();
  if (crossings() < fewest) best = order;

  return best;
}

function straightLinesCross(
  [a, b]: [string, string],
  [c, d]: [string, string],
  levelOf: ReadonlyMap<string, number>,
  place: ReadonlyMap<string, number>
) {
  if (a === c || a === d || b === c || b === d) return false;

  const point = (slug: string) => [levelOf.get(slug)!, place.get(slug)!];
  const turn = (p: Array<number>, q: Array<number>, r: Array<number>) =>
    Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const [pa, pb, pc, pd] = [a, b, c, d].map(point);

  return (
    turn(pa, pb, pc) * turn(pa, pb, pd) < 0 &&
    turn(pc, pd, pa) * turn(pc, pd, pb) < 0
  );
}

// Centres for the read-only graph. Cards keep the grid's spacing unless
// their sizes or arrows need more: cards of one level are stacked by size,
// and the gap between two levels holds one lane for every arrow crossing it.
export function sizedCentres(
  levels: ReadonlyArray<ReadonlyArray<string>>,
  arrows: ReadonlyArray<{ source: string; target: string }>,
  sizes: ReadonlyMap<string, { width: number; height: number }>,
  direction: GraphDirection,
  { nodeSpacing, levelSpacing }: { nodeSpacing: number; levelSpacing: number }
) {
  const alongLevels = LEVEL_AXIS[direction] === "x" ? "width" : "height";
  const across = alongLevels === "width" ? "height" : "width";
  const extent = (slug: string, side: "width" | "height") =>
    sizes.get(slug)?.[side] ?? 0;

  const levelOf = new Map<string, number>();
  levels.forEach((slugs, at) => {
    for (const slug of slugs) levelOf.set(slug, at);
  });
  // An arrow may turn in any gap it crosses, so each gap counts all of them.
  const crossing = levels.map(() => 0);
  for (const { source, target } of arrows) {
    const from = levelOf.get(source);
    const to = levelOf.get(target);

    if (from === undefined || to === undefined) continue;

    for (let gap = Math.min(from, to); gap < Math.max(from, to); gap++)
      crossing[gap]++;
  }

  const centres = new Map<string, { x: number; y: number }>();
  let level = 0;
  levels.forEach((slugs, at) => {
    if (at > 0) {
      const reach =
        Math.max(...levels[at - 1].map((slug) => extent(slug, alongLevels))) /
          2 +
        Math.max(...slugs.map((slug) => extent(slug, alongLevels))) / 2;
      const lanes = crossing[at - 1] * LANE_GAP + 2 * CARD_GAP;

      level += Math.max(levelSpacing, reach + lanes);
    }

    const offsets = [0];
    for (let i = 1; i < slugs.length; i++) {
      const reach =
        (extent(slugs[i - 1], across) + extent(slugs[i], across)) / 2;

      offsets.push(
        offsets[i - 1] + Math.max(nodeSpacing, reach + 2 * CARD_GAP)
      );
    }

    const middle = offsets[offsets.length - 1] / 2;
    slugs.forEach((slug, i) => {
      centres.set(
        slug,
        gridPoint(direction, { level, across: offsets[i] - middle })
      );
    });
  });

  return centres;
}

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

// Where a measured card's corner goes for the card to centre on its slot; null
// until xyflow has measured it.
function centredPosition(
  n: Node,
  center = (n.data as Partial<GraphNodeData>).center
) {
  const { width, height } = n.measured ?? {};
  if (!width || !height || !center) return null;

  return { x: center.x - width / 2, y: center.y - height / 2 };
}

function isAt(n: Node, { x, y }: { x: number; y: number }) {
  return Math.abs(n.position.x - x) < 0.5 && Math.abs(n.position.y - y) < 0.5;
}
