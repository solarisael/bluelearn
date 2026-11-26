import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import type { GuideReference } from "@bluelearn/schemas";
import type { GuidePlaceRole } from "@/lib/guidePlaceGraph";
import type { GraphNodeData } from "@/lib/useGraphLayout";
import { GuideGraph } from "@/components/graph/GuideGraph";
import { GuideGraphNode } from "@/components/graph/GuideGraphNode";
import { getGuide } from "@/lib/api/guides";
import { useGraphDirection } from "@/lib/graphDirection";
import { TARGET_KEY, buildGuidePlaceGraph } from "@/lib/guidePlaceGraph";

// The extras come from the map's getNodeState.
type GuidePlaceNodeData = GraphNodeData & {
  role?: GuidePlaceRole;
  onRemove?: (slug: string) => void;
};

function GuidePlaceNode({
  id,
  data,
}: {
  id: string;
  data: GuidePlaceNodeData;
}) {
  const { title, isTarget, direction, role, onRemove } = data;
  const removeLabel = `Remove ${title} from read first`;

  // nopan: a press on the button never starts a pan of the map.
  const removeButton = onRemove && (
    <button
      type="button"
      aria-label={removeLabel}
      data-remove={id}
      title={removeLabel}
      className="nopan absolute -top-3 -right-3 z-10 flex size-6 items-center justify-center rounded-full border border-foreground bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      onClick={() => onRemove(id)}
    >
      <X className="size-3" />
    </button>
  );

  // No level or duration: a card on the map only names its guide.
  return (
    <GuideGraphNode
      data={{
        title,
        isTarget,
        isHovered: false,
        isDimmed: role === "deeper",
        direction,
      }}
      isSelected={false}
      isRequest={role === "missing"}
      badge={removeButton}
    />
  );
}

const nodeTypes = { guidePlaceNode: GuidePlaceNode };

// Pan and zoom are the only moves on the map, so a hover lights nothing.
const ignoreHover = () => {};

type GuidePlaceMapProps = {
  // The new guide's title. An empty title shows as "Your guide".
  title: string;
  readFirst: Array<GuideReference>;
  // Guides she says must come first that do not exist yet.
  missing: Array<{ title: string }>;
  onRemove?: (slug: string) => void;
};

// Drawn only where the graphs read left to right. Narrower, its cards shrink
// past reading, so it is not drawn and asks for nothing.
export function GuidePlaceMap(props: GuidePlaceMapProps) {
  return useGraphDirection() === "horizontal" ? <PlaceMap {...props} /> : null;
}

function PlaceMap({ title, readFirst, missing, onRemove }: GuidePlaceMapProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const slugs = readFirst.map((guide) => guide.slug).join(" ");
  const needs = useNeeds(slugs);

  // Keyed on what the lists hold rather than on the lists themselves, so a
  // caller may pass new lists on every render without a new layout. The memo
  // reads the lists back from that key, so it depends on nothing else.
  const lists = JSON.stringify([readFirst, missing]);
  const { walkthrough, roles, edgeLabel } = useMemo(() => {
    const [chosen, asked] = JSON.parse(lists) as [
      Array<GuideReference>,
      Array<{ title: string }>,
    ];
    const graph = buildGuidePlaceGraph({
      title,
      readFirst: chosen,
      missing: asked,
      needs,
    });
    const titles = new Map(
      graph.walkthrough.nodes.map((node) => [node.slug, node.title])
    );
    return {
      ...graph,
      edgeLabel: (source: string, target: string) =>
        `Read ${titles.get(source)} before ${titles.get(target)}`,
    };
  }, [title, lists, needs]);

  // Focus moves before the card goes: to the next chosen card's control, or
  // the one before it when the last goes. With none left it lands on the box.
  const remove = useCallback(
    (slug: string) => {
      const order = slugs.split(" ");
      const at = order.indexOf(slug);
      const next = order[at + 1] ?? order[at - 1];
      const control = next
        ? boxRef.current?.querySelector<HTMLElement>(`[data-remove="${next}"]`)
        : null;
      (control ?? boxRef.current)?.focus();
      onRemove?.(slug);
    },
    [slugs, onRemove]
  );

  const getNodeState = useCallback(
    (slug: string) => {
      const role = roles.get(slug);
      return {
        role,
        onRemove: onRemove && role === "readFirst" ? remove : undefined,
      };
    },
    [roles, onRemove, remove]
  );

  return (
    <div className="space-y-2">
      {readFirst.length === 0 && missing.length === 0 && (
        <p className="text-xs text-muted-foreground">
          Nothing to read first yet.
        </p>
      )}

      <div
        ref={boxRef}
        role="group"
        aria-label="Read first map"
        tabIndex={-1}
        className="h-80 min-w-0 overflow-hidden rounded-xl border border-border bg-muted/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <GuideGraph
          walkthroughData={walkthrough}
          targetSlug={TARGET_KEY}
          hoveredGuide={null}
          onHoverGuide={ignoreHover}
          nodeType="guidePlaceNode"
          nodeTypes={nodeTypes}
          getNodeState={getNodeState}
          className="min-h-0"
          edgeLabel={edgeLabel}
        />
      </div>
    </div>
  );
}

// What each chosen guide needs itself, from that guide's own page, by the
// space-separated slugs. The loads start after the map is drawn and each lands
// on its own. A guide whose load fails stays without its level and is not
// asked again while the map is open. A load cancelled because its guide left
// the list is asked again when the guide comes back.
function useNeeds(slugs: string) {
  const [needs, setNeeds] = useState<
    ReadonlyMap<string, Array<GuideReference>>
  >(() => new Map());
  const failed = useRef(new Set<string>());
  const inFlightRef = useRef(new Map<string, AbortController>());

  useEffect(() => {
    const inFlight = inFlightRef.current;
    const chosen = new Set(slugs.split(" ").filter(Boolean));

    for (const [slug, controller] of inFlight) {
      if (chosen.has(slug)) continue;
      controller.abort();
      inFlight.delete(slug);
    }

    for (const slug of chosen) {
      if (needs.has(slug) || failed.current.has(slug) || inFlight.has(slug)) {
        continue;
      }

      const controller = new AbortController();
      inFlight.set(slug, controller);
      void getGuide(slug, { signal: controller.signal })
        .then(
          (guide) =>
            setNeeds((current) =>
              new Map(current).set(slug, guide.prerequisites)
            ),
          () => {
            if (!controller.signal.aborted) failed.current.add(slug);
          }
        )
        .finally(() => {
          if (inFlight.get(slug) === controller) inFlight.delete(slug);
        });
    }
  }, [slugs, needs]);

  useEffect(() => {
    const inFlight = inFlightRef.current;
    return () => {
      for (const controller of inFlight.values()) controller.abort();
      inFlight.clear();
    };
  }, []);

  return needs;
}
