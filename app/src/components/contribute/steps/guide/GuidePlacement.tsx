import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { ArrowDown } from "lucide-react";
import { MarkerType } from "@xyflow/react";
import type { Edge } from "@xyflow/react";
import type { GraphHit } from "@/components/graph/GuideGraph";

import type { GuideListItem } from "@bluelearn/schemas";
import type { CheckedGuide } from "@/lib/guideCheck";
import type { GraphNodeData } from "@/lib/useGraphLayout";
import type { GraphDirection } from "@/lib/graphDirection";
import type {
  FoundGuide,
  Neighbourhood,
  NeighbourhoodAnswer,
  ObjectiveAnswer,
  ObjectiveDetail,
  ObjectivePlacement,
} from "@/components/contribute/steps/guide/usePlacement";

import {
  useNeighbourhoods,
  useObjective,
} from "@/components/contribute/steps/guide/usePlacement";
import { GuideGraph } from "@/components/graph/GuideGraph";
import { GuideGraphNode } from "@/components/graph/GuideGraphNode";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { buildObjectiveGraph } from "@/lib/objectiveGraph";
import { nodeLabel } from "@/lib/objectiveSnapshot";
import {
  atlasDistances,
  editableAtlasEdge,
  guideId,
  readingOrder,
} from "@/lib/placementAtlas/placementAtlas";
import { usePlacementAtlas } from "@/lib/placementAtlas/usePlacementAtlas";

type PropTypes = {
  guide: CheckedGuide;
  // The published guides the flow already listed; weighs which objectives may
  // fit before anything is typed.
  corpus: ReadonlyArray<GuideListItem>;
  onChange: (placement: ObjectivePlacement | null) => void;
  // Edits the guide's read-first list, the one under "More guide details".
  onPrereqsChange: (prereqs: Array<string>) => void;
};

type Snapshot = ObjectiveDetail["snapshot"];

// The choice for a guide that starts on its own, with nothing before it.
const START = "start";

// The new guide's card in a comparison graph. No snapshot node id looks like
// this, so it never collides with a real node.
const DRAFT = "draft:new-guide";
// The one card for read-first guides the map has no card for.
const READ_FIRST = "read-first";
const READ_FIRST_EDGE =
  "pointer-events-none [&_.react-flow__edge-path]:stroke-foreground! [&_.react-flow__edge-path]:[stroke-dasharray:1_5] [&_.react-flow__edge-path]:[stroke-linecap:round] [&_.react-flow__edge-text]:text-sm";

// enough: open four objective snapshots and their walkthroughs at a time;
// fetch the next group only when the writer asks to expand the map.
const OBJECTIVES_PER_GROUP = 4;

// The guide nodes a new guide can follow, prerequisites before dependents.
// Requests are left out: a request is fulfilled, never followed.
function guideNodes(snapshot: Snapshot) {
  const levels = new Map(
    buildObjectiveGraph(snapshot, []).walkthrough.nodes.map((node) => [
      node.id,
      node.level,
    ])
  );

  return snapshot.nodes
    .filter((node) => node.guide_base_id !== null)
    .map((node, index) => ({ node, index, level: levels.get(node.id) ?? 0 }))
    .sort((a, b) => a.level - b.level || a.index - b.index)
    .map(({ node }) => node);
}

function guideTitle(guide: CheckedGuide) {
  return guide.title.trim() || "This guide";
}

/**
 * where this guide could sit in a published objective: after one of its
 * guides, or on its own. The choice goes to the objective's curator after the
 * guide is reviewed; nothing changes in the objective before that.
 */
export const GuidePlacement = ({
  guide,
  corpus,
  onChange,
  onPrereqsChange,
}: PropTypes) => {
  const placement = guide.objectivePlacement ?? null;
  const [picking, setPicking] = useState(false);

  const place = (next: ObjectivePlacement | null) => {
    onChange(next);
    setPicking(false);
  };

  const content =
    placement && !picking ? (
      <PlacedView
        placement={placement}
        title={guideTitle(guide)}
        onChangeSpot={() => setPicking(true)}
        onClear={() => place(null)}
      />
    ) : (
      <Picker
        guide={guide}
        corpus={corpus}
        placement={placement}
        onPlace={place}
        onPrereqsChange={onPrereqsChange}
        onCancel={placement ? () => setPicking(false) : undefined}
      />
    );

  return (
    <section aria-labelledby="objective-placement" className="space-y-3 py-2">
      <div className="space-y-1">
        <h2
          id="objective-placement"
          className="font-mono text-[14px] tracking-[0.08em] text-muted-foreground uppercase"
        >
          Objective
        </h2>

        <p className="text-xs text-muted-foreground">
          Optional. Suggest a place for this guide in a published objective. Its
          curator decides after your guide is reviewed.
        </p>
        <Separator />
      </div>

      {content}
    </section>
  );
};

type PickerProps = {
  guide: CheckedGuide;
  corpus: ReadonlyArray<GuideListItem>;
  placement: ObjectivePlacement | null;
  onPlace: (placement: ObjectivePlacement) => void;
  onPrereqsChange: (prereqs: Array<string>) => void;
  onCancel?: () => void;
};

const Picker = ({
  guide,
  corpus,
  placement,
  onPlace,
  onPrereqsChange,
  onCancel,
}: PickerProps) => {
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";

  const answer = useNeighbourhoods(query, guide, corpus);

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          type="search"
          aria-label="Search objectives and guides"
          placeholder="Search objectives and guides"
          className="h-9 rounded-md"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        {onCancel && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="self-start sm:self-auto"
            onClick={onCancel}
          >
            Keep current place
          </Button>
        )}
      </div>

      <p className="mono-micro text-muted-foreground">
        {searching ? "Results" : "May fit this guide"}
      </p>

      <Comparisons
        draftTitle={guideTitle(guide)}
        answer={answer}
        search={query.trim()}
        placement={placement}
        onPlace={onPlace}
        corpus={corpus}
        prereqs={guide.prereqs}
        onPrereqsChange={onPrereqsChange}
      />
    </div>
  );
};

type Candidate = {
  slug: string;
  title: string;
  // The guides in it that matched, best first; the first is the suggestion.
  matched: Array<{ slug: string; title: string }>;
};

// One candidate per objective, in the order the answer ranked them. Several
// matched guides of one objective become its matches, not more cards.
function byObjective(neighbourhoods: Array<Neighbourhood>) {
  const candidates = new Map<string, Candidate>();

  for (const found of neighbourhoods) {
    let candidate = candidates.get(found.objectiveSlug);

    if (!candidate) {
      candidate = {
        slug: found.objectiveSlug,
        title: found.objectiveTitle,
        matched: [],
      };
      candidates.set(found.objectiveSlug, candidate);
    }

    const after = found.afterGuide;
    if (after && !candidate.matched.some((guide) => guide.slug === after.slug))
      candidate.matched.push(after);
  }

  return [...candidates.values()];
}

type Slot = Pick<ObjectivePlacement, "afterNodeId" | "beforeNodeId">;

function slotKey(slot: Slot) {
  if (!slot.afterNodeId) return START;
  return slot.beforeNodeId
    ? JSON.stringify([slot.afterNodeId, slot.beforeNodeId])
    : slot.afterNodeId;
}

function ObjectiveRead({
  slug,
  report,
}: {
  slug: string;
  report: (slug: string, answer: ObjectiveAnswer) => void;
}) {
  const answer = useObjective(slug);
  const status = answer.status;
  const detail = status === "ready" ? answer.detail : null;

  useEffect(() => {
    if (status === "ready" && detail) report(slug, { status, detail });
    if (status === "failed") report(slug, { status });
  }, [slug, report, status, detail]);

  return null;
}

function placementSlots(snapshot: Snapshot) {
  const guides = new Map(guideNodes(snapshot).map((node) => [node.id, node]));
  const slots = new Map<string, { slot: Slot; label: string }>();
  slots.set(START, {
    slot: { afterNodeId: null },
    label: "Nothing, on its own",
  });
  for (const node of guides.values()) {
    slots.set(node.id, {
      slot: { afterNodeId: node.id },
      label: nodeLabel(node),
    });
  }
  for (const edge of snapshot.drawn_edges) {
    const after = guides.get(edge.from_node_id);
    const before = guides.get(edge.to_node_id);
    if (!after || !before) continue;

    const slot = { afterNodeId: after.id, beforeNodeId: before.id };
    slots.set(slotKey(slot), {
      slot,
      label: `Between ${nodeLabel(after)} and ${nodeLabel(before)}`,
    });
  }
  return slots;
}

const SELECT_CLASS =
  "h-9 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

type ComparisonsProps = {
  draftTitle: string;
  answer: NeighbourhoodAnswer;
  search: string;
  placement: ObjectivePlacement | null;
  onPlace: (placement: ObjectivePlacement) => void;
  corpus: ReadonlyArray<GuideListItem>;
  prereqs: ReadonlyArray<string>;
  onPrereqsChange: (prereqs: Array<string>) => void;
};

function Comparisons({
  draftTitle,
  answer,
  search,
  placement,
  onPlace,
  corpus,
  prereqs,
  onPrereqsChange,
}: ComparisonsProps) {
  const [picked, setPicked] = useState(placement?.objectiveSlug);
  const [limit, setLimit] = useState(OBJECTIVES_PER_GROUP);
  const [reads, setReads] = useState(new Map<string, ObjectiveAnswer>());
  const [choices, setChoices] = useState(new Map<string, ObjectivePlacement>());
  const [hover, setHover] = useState<ObjectivePlacement | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const selectId = useId();
  const objectiveId = useId();
  const report = useCallback((slug: string, result: ObjectiveAnswer) => {
    setReads((old) => new Map(old).set(slug, result));
  }, []);

  const rankedCandidates = useMemo(() => {
    const ranked =
      answer.status === "ready" ? byObjective(answer.neighbourhoods) : [];
    if (
      placement &&
      !ranked.some(({ slug }) => slug === placement.objectiveSlug)
    ) {
      ranked.unshift({
        slug: placement.objectiveSlug,
        title: placement.objectiveSlug,
        matched: [],
      });
    }
    return ranked;
  }, [answer, placement]);
  const candidates = useMemo(() => {
    const group = rankedCandidates.slice(0, limit);
    if (
      placement &&
      !group.some((item) => item.slug === placement.objectiveSlug)
    ) {
      const saved = rankedCandidates.find(
        (item) => item.slug === placement.objectiveSlug
      );
      if (saved) group.push(saved);
    }
    return group;
  }, [rankedCandidates, limit, placement]);
  const inputs = useMemo(() => {
    const graphs = [];
    const matches = new Map<string, Array<string>>();
    for (const candidate of candidates) {
      const read = reads.get(candidate.slug);
      if (
        read?.status !== "ready" ||
        read.detail.objective.status !== "published"
      )
        continue;

      graphs.push({ id: candidate.slug, snapshot: read.detail.snapshot });
      const matched = read.detail.snapshot.nodes.flatMap((node) =>
        node.guide_base_id &&
        candidate.matched.some(({ slug }) => slug === node.slug)
          ? [node.guide_base_id]
          : []
      );
      matches.set(candidate.slug, matched);
    }
    return { graphs, matches };
  }, [candidates, reads]);
  const { atlas, pending, failed } = usePlacementAtlas(
    inputs.graphs,
    inputs.matches
  );
  // A result still opening keeps its place; one that failed to open yields.
  const active =
    candidates.find(({ slug }) => slug === picked) ??
    candidates.find(({ slug }) => reads.get(slug)?.status !== "failed") ??
    candidates.at(0);
  const slug = active?.slug ?? "";
  const read = reads.get(slug);
  const detail = read?.status === "ready" ? read.detail : null;
  const snapshot = detail?.snapshot;
  const revisionId =
    detail?.objective.status === "published"
      ? detail.objective.current_revision_id
      : null;
  const places = useMemo(
    () =>
      new Map(
        inputs.graphs.map((graph) => [graph.id, placementSlots(graph.snapshot)])
      ),
    [inputs.graphs]
  );
  const slots = places.get(slug);
  const match = active?.matched.at(0)?.slug;
  const suggestion = match
    ? snapshot?.nodes.find((node) => node.guide_base_id && node.slug === match)
    : undefined;
  const anchor =
    suggestion ??
    snapshot?.nodes.find((node) => node.guide_base_id && node.is_featured) ??
    snapshot?.nodes.find((node) => node.guide_base_id && node.is_target) ??
    snapshot?.nodes.find((node) => node.guide_base_id);
  const stored =
    choices.get(slug) ?? (placement?.objectiveSlug === slug ? placement : null);
  const choice = stored
    ? stored.revisionId === revisionId && slots?.has(slotKey(stored))
      ? stored
      : null
    : suggestion
      ? { afterNodeId: suggestion.id, beforeNodeId: undefined }
      : null;
  const shown = hover ?? choice;
  const shownLocal = atlas.localToCanvas.get(hover?.objectiveSlug ?? slug);
  const local = atlas.localToCanvas.get(slug);
  const besideId = choice?.afterNodeId ?? anchor?.id;
  // A new search text ends the hand pick; feedback belongs to the search
  // text and the objective in view it was given under.
  const [context, setContext] = useState({ search, slug });
  if (context.search !== search || context.slug !== slug) {
    setContext({ search, slug });
    setHover(null);
    setRefusal(null);
    if (context.search !== search) setPicked(undefined);
  }
  const distances = useMemo(() => atlasDistances(atlas, slug), [atlas, slug]);
  const focus = useMemo(() => {
    const ids = [DRAFT];
    for (const [id, distance] of distances) {
      if (distance <= 1) ids.push(id);
    }
    return ids;
  }, [distances]);
  const readFirst = useMemo(
    () => readFirstGuides(prereqs, corpus, inputs.graphs, atlas),
    [prereqs, corpus, inputs.graphs, atlas]
  );
  const steps = useMemo(() => readingSteps(snapshot, local), [snapshot, local]);
  const waiting = candidates.some((candidate) => !reads.has(candidate.slug));
  const opening = waiting || pending;

  const choose = (next: ObjectivePlacement) => {
    setChoices((old) => new Map(old).set(next.objectiveSlug, next));
    setRefusal(null);
  };
  const placeIn = (objective: string, hit: GraphHit) => {
    const opened = reads.get(objective);
    const revision =
      opened?.status === "ready"
        ? opened.detail.objective.current_revision_id
        : null;
    const offered = places.get(objective);
    const toLocal = atlas.canvasToLocal.get(objective);

    if (!revision || !offered || !toLocal) return null;
    if (
      hit.kind === "edge" &&
      !editableAtlasEdge(atlas, objective, hit.source, hit.target)
    )
      return null;

    const key =
      hit.kind === "node"
        ? toLocal.get(hit.id)
        : JSON.stringify([toLocal.get(hit.source), toLocal.get(hit.target)]);
    const slot = offered.get(key ?? "")?.slot;

    if (!slot) return null;

    return { ...slot, objectiveSlug: objective, revisionId: revision };
  };
  // The objective in view wins; then the others in the order of the select.
  const placeAt = (hit: GraphHit) => {
    for (const objective of [slug, ...candidates.map((item) => item.slug)]) {
      const found = placeIn(objective, hit);
      if (found) return found;
    }
    return null;
  };
  const inView = (hit: GraphHit) =>
    hit.kind === "node"
      ? Boolean(atlas.canvasToLocal.get(slug)?.has(hit.id))
      : atlas.edges.some(
          (edge) =>
            edge.source === hit.source &&
            edge.target === hit.target &&
            edge.objectiveIds.has(slug)
        );
  const drop = (hit: GraphHit | null) => {
    setHover(null);
    if (opening) return;
    if (!hit) {
      setRefusal(null);
      return;
    }
    const found = placeAt(hit);

    if (found) {
      setPicked(found.objectiveSlug);
      choose(found);
    } else if (inView(hit)) {
      setRefusal(
        "Choose a guide or a connection between guides in this objective."
      );
    } else {
      setRefusal(
        hit.kind === "node"
          ? "This guide is not part of an objective on this map."
          : "This connection is not part of an objective on this map."
      );
    }
  };
  const preview = (hit: GraphHit | null) => {
    const found = hit && !opening ? placeAt(hit) : null;
    setHover((old) =>
      old &&
      found &&
      old.objectiveSlug === found.objectiveSlug &&
      old.revisionId === found.revisionId &&
      slotKey(old) === slotKey(found)
        ? old
        : found
    );
  };
  const describe = (place: Slot, objective = slug) => {
    const label = places.get(objective)?.get(slotKey(place))?.label;
    const text = place.beforeNodeId
      ? label
      : place.afterNodeId
        ? `After ${label}`
        : "Starts on its own";

    if (objective === slug) return `${text}.`;

    const title = candidates.find((item) => item.slug === objective)?.title;
    return `${text}, in ${title ?? objective}.`;
  };
  const searchedGuides = answer.status === "ready" ? answer.guides : [];
  const notice =
    answer.status !== "ready"
      ? {
          idle: "Write a title, summary or guide text to see suggestions.",
          loading: "Looking...",
          failed: "Objectives could not be searched right now.",
        }[answer.status]
      : searchedGuides.length > 0
        ? "No published objective holds these guides. You can still mark one as read first."
        : "No published objective matches.";
  const foundGuides = searchedGuides.length > 0 && (
    <FoundGuides
      guides={searchedGuides}
      prereqs={prereqs}
      onPrereqsChange={onPrereqsChange}
      // An objective of this guide that is on the map but not in view.
      viewable={(guide) =>
        guide.objectives.find(
          (objective) =>
            objective.slug !== slug &&
            candidates.some((item) => item.slug === objective.slug)
        )?.slug
      }
      onView={setPicked}
    />
  );

  if (candidates.length === 0) {
    return (
      <div className="space-y-2">
        {foundGuides}
        <p className="text-xs text-muted-foreground">{notice}</p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {foundGuides}
      {candidates.map((candidate) => (
        <ObjectiveRead
          key={candidate.slug}
          slug={candidate.slug}
          report={report}
        />
      ))}
      <label htmlFor={objectiveId} className="mono-micro text-muted-foreground">
        Objective to view
      </label>
      <select
        id={objectiveId}
        className={SELECT_CLASS}
        value={slug}
        onChange={(event) => setPicked(event.target.value)}
      >
        {candidates.map((candidate) => (
          <option key={candidate.slug} value={candidate.slug}>
            {candidate.title}
          </option>
        ))}
      </select>
      {candidates.length < rankedCandidates.length && (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => setLimit(limit + OBJECTIVES_PER_GROUP)}
        >
          Load more objectives
        </Button>
      )}
      <ComparisonGraph
        atlas={atlas}
        draftTitle={draftTitle}
        objectiveSlug={slug}
        focus={focus}
        readFirst={readFirst}
        steps={steps}
        distances={distances}
        dockId={besideId ? local?.get(besideId) : undefined}
        dockBeforeId={
          choice?.afterNodeId && choice.beforeNodeId
            ? local?.get(choice.beforeNodeId)
            : undefined
        }
        after={
          shown?.afterNodeId ? shownLocal?.get(shown.afterNodeId) : undefined
        }
        before={
          shown?.beforeNodeId ? shownLocal?.get(shown.beforeNodeId) : undefined
        }
        hovering={Boolean(hover)}
        canDrag={Boolean(revisionId && !opening && local?.size)}
        onChoose={(hit) => {
          if (hit.kind !== "node" || hit.id !== DRAFT) drop(hit);
        }}
        canPlace={(hit, under) =>
          !opening && (under ? placeAt(hit) : placeIn(slug, hit)) !== null
        }
        onDragOver={preview}
        onDrop={drop}
      />
      {read?.status === "failed" && (
        <p className="text-xs text-muted-foreground">
          This objective could not be opened.
        </p>
      )}
      {detail && !revisionId && (
        <p className="text-xs text-muted-foreground">
          This objective is not published, so a guide cannot be placed in it.
        </p>
      )}
      {opening && (
        <p className="mono-micro text-muted-foreground">Opening map...</p>
      )}
      {failed && (
        <p className="text-xs text-muted-foreground">
          Some guide connections could not be loaded.
        </p>
      )}
      {slots && revisionId && (
        <>
          <p role="status" className="min-h-8 text-xs text-foreground">
            {hover
              ? describe(hover, hover.objectiveSlug)
              : (refusal ??
                (choice
                  ? describe(choice)
                  : "Drag onto a guide to branch, or onto a connection to insert between guides."))}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              <label
                htmlFor={selectId}
                className="mono-micro text-muted-foreground"
              >
                Placement
              </label>
              <select
                id={selectId}
                className={SELECT_CLASS}
                value={choice ? slotKey(choice) : ""}
                onChange={(event) => {
                  const next = slots.get(event.target.value);
                  if (next && revisionId)
                    choose({ ...next.slot, objectiveSlug: slug, revisionId });
                }}
              >
                <option value="" disabled>
                  Choose a place
                </option>
                {[...slots].map(([id, { label }]) => (
                  <option key={id} value={id}>
                    {id === suggestion?.id ? `${label} (suggested)` : label}
                  </option>
                ))}
              </select>
            </div>
            <Button
              type="button"
              size="xs"
              className="h-9"
              disabled={!choice}
              onClick={() =>
                choice &&
                onPlace({ ...choice, objectiveSlug: slug, revisionId })
              }
            >
              Place it here
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

type FoundGuidesProps = {
  guides: Array<FoundGuide>;
  prereqs: ReadonlyArray<string>;
  onPrereqsChange: (prereqs: Array<string>) => void;
  viewable: (guide: FoundGuide) => string | undefined;
  onView: (objectiveSlug: string) => void;
};

function FoundGuides({
  guides,
  prereqs,
  onPrereqsChange,
  viewable,
  onView,
}: FoundGuidesProps) {
  const labelId = useId();

  return (
    <div className="space-y-1">
      <p id={labelId} className="mono-micro text-muted-foreground">
        Guides found
      </p>
      <ul aria-labelledby={labelId} className="space-y-2">
        {guides.map((guide) => {
          const readFirst = prereqs.includes(guide.slug);
          const objective = viewable(guide);

          return (
            <li
              key={guide.slug}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm text-foreground">{guide.title}</p>
                <p className="text-xs text-muted-foreground">
                  {guide.objectives.length > 0
                    ? `In ${guide.objectives.map(({ title }) => title).join(", ")}.`
                    : "Not in an objective yet."}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {objective && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => onView(objective)}
                  >
                    Show on map
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() =>
                    onPrereqsChange(
                      readFirst
                        ? prereqs.filter((slug) => slug !== guide.slug)
                        : [...prereqs, guide.slug]
                    )
                  }
                >
                  {readFirst ? "Remove from read first" : "Add to read first"}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

type ComparisonNodeData = GraphNodeData & {
  isAnchor?: boolean;
  isRequest?: boolean;
  distance?: number;
  readFirst?: ReadonlyArray<string>;
  step?: number;
  stepCount?: number;
};

const READ_FIRST_SHOWN = 5;

// The read-first guides that have no card on the map, listed on one card.
function ReadFirstGroup({
  titles,
  direction,
}: {
  titles: ReadonlyArray<string>;
  direction: GraphDirection;
}) {
  const shown = titles.slice(0, READ_FIRST_SHOWN);
  const more = titles.length - shown.length;

  return (
    <div
      className={`cursor-pointer space-y-1 rounded-md border-2 border-dotted border-foreground/60 bg-background px-2 py-1.5 select-none ${
        direction === "vertical" ? "w-[336px]" : "w-40"
      }`}
    >
      <p className="font-mono text-sm leading-tight text-foreground uppercase">
        Read first
      </p>
      <p className="text-xs leading-tight text-muted-foreground">
        Not in an objective
      </p>
      <ul className="sr-only">
        {titles.map((title) => (
          <li key={title}>{title}</li>
        ))}
      </ul>
      {/* A vertical map leaves the card a short band between two levels. */}
      {direction === "vertical" ? (
        <p aria-hidden className="line-clamp-2 text-sm leading-5">
          {shown.join(" · ")}
          {more > 0 && ` · and ${more} more`}
        </p>
      ) : (
        <ul aria-hidden className="text-sm leading-5">
          {shown.map((title) => (
            <li key={title} className="line-clamp-1">
              {title}
            </li>
          ))}
          {more > 0 && (
            <li className="text-muted-foreground">and {more} more</li>
          )}
        </ul>
      )}
    </div>
  );
}

// No level or duration: a card in a comparison only names its guide.
function ComparisonNode({ data }: { data: ComparisonNodeData }) {
  const {
    title,
    isTarget,
    direction,
    isAnchor,
    isRequest,
    distance = 0,
    readFirst,
    step,
    stepCount,
  } = data;

  if (readFirst)
    return <ReadFirstGroup titles={readFirst} direction={direction} />;

  return (
    <div
      className={
        distance === 0
          ? undefined
          : distance === 1
            ? "opacity-80 [&_h3]:text-sm"
            : distance === 2
              ? "opacity-60 [&_h3]:text-sm"
              : "opacity-45 [&_h3]:text-xs"
      }
    >
      <GuideGraphNode
        compact
        handleClassName="pointer-events-none! opacity-0"
        data={{
          title,
          isTarget,
          isHovered: false,
          isDimmed: false,
          direction,
        }}
        isSelected={Boolean(isAnchor)}
        isRequest={isRequest}
        badge={
          <>
            {isTarget && (
              <span className="mono-micro absolute -top-3 left-3 rounded-full border border-badge-border bg-badge px-2 py-0.5 text-badge-foreground">
                Drag me
              </span>
            )}
            {step !== undefined && (
              <span className="absolute -top-3 right-3 min-w-6 rounded-full border border-border bg-background px-1.5 text-center font-mono text-sm leading-5 text-foreground">
                <span aria-hidden>{step}</span>
                <span className="sr-only">
                  Step {step} of {stepCount}
                </span>
              </span>
            )}
          </>
        }
      />
    </div>
  );
}

const comparisonNodeTypes = { comparisonNode: ComparisonNode };

// Dragging the new guide and tapping a guide are the moves here; a hover
// lights nothing.
const ignoreHover = () => {};

type ReadFirstGuides = {
  onMap: Array<{ id: string; title: string }>;
  loose: Array<string>;
};

// The draft's read-first guides. A guide the map shows already keeps its card;
// the titles of the others go on one card beside the draft.
function readFirstGuides(
  prereqs: ReadonlyArray<string>,
  corpus: ReadonlyArray<GuideListItem>,
  graphs: ReadonlyArray<{ snapshot: Snapshot }>,
  atlas: ReturnType<typeof usePlacementAtlas>["atlas"]
): ReadFirstGuides {
  const onMap = new Map(
    atlas.walkthrough.nodes.map((node) => [node.id, node.title])
  );
  const baseIds = new Map<string, string>();
  const titles = new Map<string, string>();
  for (const { id, slug, title } of corpus) {
    if (!slug) continue;
    baseIds.set(slug, id);
    if (title) titles.set(slug, title);
  }
  for (const { snapshot } of graphs) {
    for (const node of snapshot.nodes) {
      if (node.slug && node.guide_base_id)
        baseIds.set(node.slug, node.guide_base_id);
    }
  }

  const guides: ReadFirstGuides = { onMap: [], loose: [] };
  for (const slug of new Set(prereqs)) {
    const baseId = baseIds.get(slug);
    const id = baseId && guideId(baseId);

    if (id && onMap.has(id))
      guides.onMap.push({ id, title: onMap.get(id) ?? slug });
    else guides.loose.push(titles.get(slug) ?? slug);
  }

  return guides;
}

// Where the objective in view puts each of its cards in its reading order.
function readingSteps(
  snapshot: Snapshot | undefined,
  canvasIds: ReadonlyMap<string, string> | undefined
) {
  const steps = new Map<string, number>();
  if (!snapshot || !canvasIds) return steps;

  readingOrder(snapshot).forEach((nodeId, index) => {
    const id = canvasIds.get(nodeId);
    if (id && !steps.has(id)) steps.set(id, index + 1);
  });

  return steps;
}

type ComparisonGraphProps = {
  atlas: ReturnType<typeof usePlacementAtlas>["atlas"];
  draftTitle: string;
  objectiveSlug: string;
  focus: Array<string>;
  readFirst: ReadFirstGuides;
  steps: ReadonlyMap<string, number>;
  distances: ReadonlyMap<string, number>;
  dockId: string | undefined;
  dockBeforeId: string | undefined;
  after?: string;
  before?: string;
  hovering: boolean;
  canDrag: boolean;
  onChoose: (hit: GraphHit) => void;
  canPlace: (hit: GraphHit, under: boolean) => boolean;
  onDragOver: (hit: GraphHit | null) => void;
  onDrop: (hit: GraphHit | null) => void;
};

const ComparisonGraph = ({
  atlas,
  draftTitle,
  objectiveSlug,
  focus,
  readFirst,
  steps,
  distances,
  dockId,
  dockBeforeId,
  after,
  before,
  hovering,
  canDrag,
  onChoose,
  canPlace,
  onDragOver,
  onDrop,
}: ComparisonGraphProps) => {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const group = readFirst.loose.length > 0 ? READ_FIRST : undefined;
  const walkthrough = useMemo(
    () => ({
      ...atlas.walkthrough,
      nodes: [
        ...atlas.walkthrough.nodes,
        {
          id: DRAFT,
          slug: DRAFT,
          title: draftTitle,
          summary: null,
          level: 0,
          duration_minutes: 0,
          tags: [],
        },
        // After the draft and on its level, so no card of an objective moves.
        ...(group
          ? [
              {
                id: group,
                slug: group,
                title: "Read first",
                summary: null,
                level: 0,
                duration_minutes: 0,
                tags: [],
              },
            ]
          : []),
      ],
    }),
    [atlas.walkthrough, draftTitle, group]
  );
  const dock = useMemo(
    () =>
      dockId
        ? { nodeId: DRAFT, besideId: dockId, beforeId: dockBeforeId }
        : undefined,
    [dockId, dockBeforeId]
  );
  const framed = useMemo(
    () => (group ? [...focus, group] : focus),
    [focus, group]
  );
  const getNodeState = useCallback(
    (id: string) => ({
      isAnchor: id === after || id === before,
      isRequest: id.startsWith("request:"),
      distance: id === DRAFT ? 0 : (distances.get(id) ?? Infinity),
      readFirst: id === READ_FIRST ? readFirst.loose : undefined,
      step: steps.get(id),
      stepCount: steps.size,
    }),
    [distances, after, before, readFirst, steps]
  );
  const titles = useMemo(
    () => new Map(walkthrough.nodes.map((node) => [node.slug, node.title])),
    [walkthrough]
  );
  const byPair = useMemo(
    () =>
      new Map(
        atlas.edges.map((edge) => [
          JSON.stringify([edge.source, edge.target]),
          edge,
        ])
      ),
    [atlas.edges]
  );
  const edgeLabel = (source: string, target: string) =>
    `${titles.get(source)} before ${titles.get(target)}`;
  const edgeClassName = (source: string, target: string) => {
    const edge = byPair.get(JSON.stringify([source, target]));
    if (source === after && target === before) {
      if (hovering)
        return "[&_.react-flow__edge-path]:stroke-primary! [&_.react-flow__edge-path]:stroke-4";
      if (edge?.objectiveIds.size === 1 && edge.walkthroughAnchors.size === 0)
        return "opacity-0";
      return "opacity-40";
    }
    return edge?.objectiveIds.has(objectiveSlug) ? undefined : "opacity-40";
  };
  // While the draft is in the hand, its place is not yet chosen: the arrows
  // are dim and move, and stand still for a reader who asks for less motion.
  const proposalEdge = (source: string, target: string): Edge => ({
    id: JSON.stringify(["placement", source, target]),
    source,
    target,
    type: "step",
    ariaLabel: `Proposed: ${edgeLabel(source, target)}`,
    className: `pointer-events-none [&_.react-flow__edge-path]:stroke-primary! [&_.react-flow__edge-path]:[stroke-dasharray:6_4]${
      hovering ? " opacity-50 motion-reduce:[&_path]:animate-none!" : ""
    }`,
    animated: hovering,
    interactionWidth: 0,
    focusable: false,
    selectable: false,
    markerEnd: { type: MarkerType.ArrowClosed, color: "var(--primary)" },
  });
  const readFirstEdge = (source: string): Edge => ({
    id: JSON.stringify(["read-first", source, DRAFT]),
    source,
    target: DRAFT,
    type: "step",
    ariaLabel: `Read first: ${titles.get(source)} before ${draftTitle}`,
    className: READ_FIRST_EDGE,
    interactionWidth: 0,
    focusable: false,
    selectable: false,
    markerEnd: { type: MarkerType.Arrow, color: "var(--foreground)" },
  });
  const previewEdges = [];
  if (after) previewEdges.push(proposalEdge(after, DRAFT));
  if (before) previewEdges.push(proposalEdge(DRAFT, before));
  for (const { id } of readFirst.onMap)
    previewEdges.push({ ...readFirstEdge(id), label: "read first" });
  if (group)
    previewEdges.push({
      ...readFirstEdge(group),
      ariaLabel: `Read first: ${readFirst.loose.join(", ")} before ${draftTitle}`,
      data: { straight: true },
    });

  useEffect(() => {
    if (!isFullscreen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsFullscreen(false);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen]);

  return (
    <div
      role="group"
      aria-label="Objective placement map"
      className={
        isFullscreen
          ? "fixed inset-0 z-50 bg-background"
          : "h-96 min-w-0 overflow-hidden rounded-md border border-border bg-muted/10"
      }
    >
      <GuideGraph
        compact
        walkthroughData={walkthrough}
        targetSlug={DRAFT}
        hoveredGuide={null}
        onHoverGuide={ignoreHover}
        nodeType="comparisonNode"
        nodeTypes={comparisonNodeTypes}
        getNodeState={getNodeState}
        onNodeClick={(id) => onChoose({ kind: "node", id })}
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => setIsFullscreen((value) => !value)}
        className="min-h-0"
        edgeLabel={edgeLabel}
        edgeClassName={edgeClassName}
        draggableSlug={canDrag ? DRAFT : undefined}
        interaction={{
          focusNodeIds: framed,
          dock,
          dockCompanion: group,
          previewEdges,
          canPlace,
          onDragOver,
          onDrop,
          onEdgeClick: onChoose,
        }}
      />
    </div>
  );
};

type PreviewProps = {
  snapshot: Snapshot;
  slot: Slot;
  title: string;
};

const PlacementPreview = ({ snapshot, slot, title }: PreviewProps) => {
  const after = snapshot.nodes.find((node) => node.id === slot.afterNodeId);
  const before = snapshot.nodes.find((node) => node.id === slot.beforeNodeId);
  const byId = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const followers = after
    ? snapshot.drawn_edges
        .filter(
          (edge) =>
            edge.from_node_id === after.id && edge.to_node_id !== before?.id
        )
        .flatMap((edge) => {
          const node = byId.get(edge.to_node_id);
          return node ? [nodeLabel(node)] : [];
        })
    : [];

  return (
    <figure className="space-y-2 rounded-md border border-border bg-muted/40 p-3">
      <figcaption className="mono-micro text-muted-foreground">
        Preview
      </figcaption>

      <ol aria-label="Preview" className="flex flex-col items-start gap-1">
        {after && (
          <>
            <li className="text-xs text-muted-foreground">
              {nodeLabel(after)}
            </li>
            <li aria-hidden>
              <ArrowDown className="size-3 text-muted-foreground" />
            </li>
          </>
        )}
        <li
          data-highlight
          className="rounded-md border border-primary bg-primary/10 px-2 py-1 text-xs font-medium text-primary"
        >
          {title}
        </li>
        {before && (
          <>
            <li aria-hidden>
              <ArrowDown className="size-3 text-muted-foreground" />
            </li>
            <li className="text-xs text-muted-foreground">
              {nodeLabel(before)}
            </li>
          </>
        )}
      </ol>

      {before && after && (
        <p className="text-xs text-muted-foreground">
          Replaces the direct connection from {nodeLabel(after)} to{" "}
          {nodeLabel(before)}.
        </p>
      )}
      {(!before || followers.length > 0) && (
        <p className="text-xs text-muted-foreground">
          {after
            ? followers.length > 0
              ? `${nodeLabel(after)} still leads to ${followers.join(", ")}.`
              : `Nothing follows ${nodeLabel(after)} yet.`
            : "Starts on its own. Nothing in the objective leads to it yet."}
        </p>
      )}
    </figure>
  );
};

type PlacedViewProps = {
  placement: ObjectivePlacement;
  title: string;
  onChangeSpot: () => void;
  onClear: () => void;
};

const PlacedView = ({
  placement,
  title,
  onChangeSpot,
  onClear,
}: PlacedViewProps) => {
  const answer = useObjective(placement.objectiveSlug);

  let detail;

  if (answer.status === "loading") {
    detail = <p className="mono-micro text-muted-foreground">Opening...</p>;
  } else if (answer.status === "failed") {
    detail = (
      <p className="text-xs text-muted-foreground">
        {placement.objectiveSlug} could not be opened to show this place.
      </p>
    );
  } else {
    const { objective, snapshot } = answer.detail;
    const missing = !placementSlots(snapshot).has(slotKey(placement));
    const moved =
      objective.status !== "published" ||
      objective.current_revision_id !== placement.revisionId;

    detail = (
      <>
        <p className="text-sm font-medium text-foreground">
          {objective.title ?? objective.slug}
        </p>

        {moved ? (
          <p role="alert" className="text-xs text-destructive">
            This objective changed after you chose this place. Choose it again.
          </p>
        ) : missing ? (
          <p role="alert" className="text-xs text-destructive">
            {placement.beforeNodeId
              ? "The connection you chose is no longer in this objective. Choose again."
              : "The guide you chose is no longer in this objective. Choose again."}
          </p>
        ) : (
          <PlacementPreview
            snapshot={snapshot}
            slot={placement}
            title={title}
          />
        )}
      </>
    );
  }

  return (
    <div className="space-y-3">
      {detail}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={onChangeSpot}
        >
          Change
        </Button>
        <Button type="button" variant="outline" size="xs" onClick={onClear}>
          Leave unplaced
        </Button>
      </div>
    </div>
  );
};
