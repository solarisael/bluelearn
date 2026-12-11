import { straightLinesCross } from "@/lib/graph/levelOrder";
import { isImplied } from "@/lib/graph/walkthroughArrows";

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

export const NO_SLIDES: ReadonlyMap<string, number> = new Map();

// The cards whose cell differs between two rooms, by their place in the
// cascade: nearest the draft place that moved them first.
export function slideOrder(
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
