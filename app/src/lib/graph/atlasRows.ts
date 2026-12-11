import type {
  WalkthroughNode,
  buildAdjacency,
} from "@/lib/graph/walkthroughArrows";

export function atlasRows(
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
