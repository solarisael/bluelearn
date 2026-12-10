import { useEffect, useMemo, useRef, useState } from "react";
import type { Walkthrough } from "@bluelearn/schemas";
import type { AtlasObjective } from "@/lib/placementAtlas/placementAtlas";
import { getGuideWalkthrough } from "@/lib/api/guides";
import { buildPlacementAtlas } from "@/lib/placementAtlas/placementAtlas";

export function usePlacementAtlas(
  graphs: ReadonlyArray<AtlasObjective>,
  matchedGuideBaseIdsByObjective: ReadonlyMap<string, ReadonlyArray<string>>
) {
  const anchors = useMemo(
    () => walkthroughAnchors(graphs, matchedGuideBaseIdsByObjective),
    [graphs, matchedGuideBaseIdsByObjective]
  );

  const [settled, setSettled] = useState(
    () => new Map<string, Walkthrough | null>()
  );
  const inFlight = useRef(new Map<string, AbortController>());

  useEffect(() => {
    const requests = inFlight.current;
    return () => {
      for (const controller of requests.values()) controller.abort();
      requests.clear();
    };
  }, []);

  useEffect(() => {
    const requests = inFlight.current;

    for (const [baseId, controller] of requests) {
      if (anchors.has(baseId)) continue;
      controller.abort();
      requests.delete(baseId);
    }

    if (Array.from(settled.keys()).some((baseId) => !anchors.has(baseId))) {
      setSettled(
        (previous) =>
          new Map(
            Array.from(previous).filter(([baseId]) => anchors.has(baseId))
          )
      );
    }

    for (const [baseId, slug] of anchors) {
      if (settled.has(baseId) || requests.has(baseId)) continue;

      const controller = new AbortController();
      requests.set(baseId, controller);
      const finish = (walkthrough: Walkthrough | null) => {
        if (controller.signal.aborted) return;

        setSettled((previous) => new Map(previous).set(baseId, walkthrough));
      };

      getGuideWalkthrough(slug, { signal: controller.signal }).then(
        (walkthrough) => {
          const hasAnchor = walkthrough.nodes.some(
            (node) => node.id === baseId && node.title != null
          );
          finish(hasAnchor ? walkthrough : null);
        },
        () => finish(null)
      );
    }

    // Keep requests in the ledger until React has committed their result;
    // changing results mid-flight must not fetch the same guide twice.
    for (const baseId of settled.keys()) requests.delete(baseId);
  }, [anchors, settled]);

  return useMemo(() => {
    let pending = false;
    let failed = false;
    const contexts = [];
    for (const anchorBaseId of anchors.keys()) {
      const walkthrough = settled.get(anchorBaseId);
      if (walkthrough === undefined) pending = true;
      else if (walkthrough === null) failed = true;
      else contexts.push({ anchorBaseId, walkthrough });
    }

    return { atlas: buildPlacementAtlas(graphs, contexts), pending, failed };
  }, [anchors, graphs, settled]);
}

function walkthroughAnchors(
  graphs: ReadonlyArray<AtlasObjective>,
  matchedGuideBaseIdsByObjective: ReadonlyMap<string, ReadonlyArray<string>>
) {
  const slugs = new Map<string, string>();

  for (const { id, snapshot } of graphs) {
    const matching = new Set(matchedGuideBaseIdsByObjective.get(id));
    let hasMatch = false;
    let representative:
      | { baseId: string; slug: string; rank: number }
      | undefined;

    for (const node of snapshot.nodes) {
      const { guide_base_id: baseId, slug } = node;

      if (!baseId || !slug) continue;
      if (matching.has(baseId)) {
        if (!slugs.has(baseId)) slugs.set(baseId, slug);
        hasMatch = true;
        continue;
      }
      if (hasMatch || !node.is_included) continue;

      const rank = node.is_target ? (node.is_featured ? 2 : 1) : 0;
      if (!representative || rank > representative.rank) {
        representative = { baseId, slug, rank };
      }
    }

    if (!hasMatch && representative && !slugs.has(representative.baseId)) {
      slugs.set(representative.baseId, representative.slug);
    }
  }

  return slugs;
}
