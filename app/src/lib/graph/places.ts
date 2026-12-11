import type { Node } from "@xyflow/react";
import type { GraphDirection } from "@/lib/graphDirection";
import type { GraphNodeData } from "@/lib/useGraphLayout";
import { CARD_GAP, LANE_GAP } from "@/lib/graphArrowLanes";
import { LEVEL_AXIS, gridPoint } from "@/lib/graphDirection";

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

// Where a measured card's corner goes for the card to centre on its slot; null
// until xyflow has measured it.
export function centredPosition(
  n: Node,
  center = (n.data as Partial<GraphNodeData>).center
) {
  const { width, height } = n.measured ?? {};
  if (!width || !height || !center) return null;

  return { x: center.x - width / 2, y: center.y - height / 2 };
}

export function isAt(n: Node, { x, y }: { x: number; y: number }) {
  return Math.abs(n.position.x - x) < 0.5 && Math.abs(n.position.y - y) < 0.5;
}
