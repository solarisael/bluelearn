import type { XYPosition } from "@xyflow/react";

function pathPoints(path: string) {
  const numbers = path.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)?.map(Number);
  const points: Array<XYPosition> = [];
  for (let i = 1; numbers && i < numbers.length; i += 2)
    points.push({ x: numbers[i - 1], y: numbers[i] });

  return points;
}

// Points every few pixels along a path's straight runs, each with its distance
// from the start and the direction of its run.
function pathSamples(path: string, step = 4) {
  const points = pathPoints(path);
  const samples: Array<XYPosition & { at: number; dx: number; dy: number }> =
    [];
  let at = 0;

  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1];
    const to = points[i];
    const length = Math.hypot(to.x - from.x, to.y - from.y);

    if (!length) continue;

    const dx = (to.x - from.x) / length;
    const dy = (to.y - from.y) / length;
    for (let along = 0; along <= length; along += step)
      samples.push({
        x: from.x + dx * along,
        y: from.y + dy * along,
        at: at + along,
        dx,
        dy,
      });
    at += length;
  }

  return { samples, length: at };
}

// Halfway along a routed path, measured along its straight runs.
export function pathMiddle(path: string): XYPosition {
  const points = pathPoints(path);
  const lengths = points
    .slice(1)
    .map((point, i) =>
      Math.hypot(point.x - points[i].x, point.y - points[i].y)
    );
  let rest = lengths.reduce((sum, length) => sum + length, 0) / 2;

  for (let i = 0; i < lengths.length; i++) {
    if (rest <= lengths[i]) {
      const share = lengths[i] ? rest / lengths[i] : 0;
      const from = points[i];
      const to = points[i + 1];

      return {
        x: from.x + (to.x - from.x) * share,
        y: from.y + (to.y - from.y) * share,
      };
    }
    rest -= lengths[i];
  }

  return points[0] ?? { x: 0, y: 0 };
}

type Box = { x: number; y: number; width: number; height: number };

// A one-word arrow label at 14px with its background, a little generously.
export const LABEL_BOX = { width: 84, height: 22 };

// Nearest the middle of the path where the label covers no card. Where the
// path runs through a gap too narrow for it, the label stands off the line.
export function labelPlace(
  path: string,
  cards: ReadonlyArray<Box>
): XYPosition {
  const { samples, length } = pathSamples(path);
  samples.sort(
    (a, b) => Math.abs(a.at - length / 2) - Math.abs(b.at - length / 2)
  );
  const clear = (x: number, y: number) =>
    cards.every(
      (card) =>
        x + LABEL_BOX.width / 2 <= card.x ||
        card.x + card.width <= x - LABEL_BOX.width / 2 ||
        y + LABEL_BOX.height / 2 <= card.y ||
        card.y + card.height <= y - LABEL_BOX.height / 2
    );

  for (const offset of [0, 14, 28, 42, 56]) {
    for (const { x, y, dx, dy } of samples) {
      for (const side of [1, -1]) {
        const place = { x: x - dy * offset * side, y: y + dx * offset * side };

        if (clear(place.x, place.y)) return place;
      }
    }
  }

  return pathMiddle(path);
}

// From the near side of one card to the near side of the other, for two
// cards that face each other across an empty gap.
export function straightPath(source: Box, target: Box) {
  const sharesX =
    source.x < target.x + target.width && target.x < source.x + source.width;

  if (sharesX) {
    const x =
      (Math.max(source.x, target.x) +
        Math.min(source.x + source.width, target.x + target.width)) /
      2;
    const [from, to] =
      source.y < target.y
        ? [source.y + source.height, target.y]
        : [source.y, target.y + target.height];
    return `M ${x} ${from} L ${x} ${to}`;
  }

  const y =
    (Math.max(source.y, target.y) +
      Math.min(source.y + source.height, target.y + target.height)) /
    2;
  const [from, to] =
    source.x < target.x
      ? [source.x + source.width, target.x]
      : [source.x, target.x + target.width];
  return `M ${from} ${y} L ${to} ${y}`;
}

export function distanceToArrowSquared(point: XYPosition, path: string) {
  // StepEdge has zero-radius bends, so its quadratic controls repeat the
  // corner. Both it and the router can be measured as straight segments.
  const coords = path.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi) ?? [];
  let distance = Infinity;

  for (let i = 2; i < coords.length; i += 2) {
    const x1 = Number(coords[i - 2]);
    const y1 = Number(coords[i - 1]);
    const x2 = Number(coords[i]);
    const y2 = Number(coords[i + 1]);
    const x = Math.max(Math.min(x1, x2), Math.min(point.x, Math.max(x1, x2)));
    const y = Math.max(Math.min(y1, y2), Math.min(point.y, Math.max(y1, y2)));
    distance = Math.min(distance, (x - point.x) ** 2 + (y - point.y) ** 2);
  }

  return distance;
}
