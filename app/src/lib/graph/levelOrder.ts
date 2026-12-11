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

export function straightLinesCross(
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
