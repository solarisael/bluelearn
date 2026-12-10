import { useEffect, useMemo, useState } from "react";
import type { GuideListItem, ObjectiveListItem } from "@bluelearn/schemas";

import type { CheckedGuide } from "@/lib/guideCheck";
import type { DraftTerm } from "@/lib/placementRanking";

import { getGuideObjectives } from "@/lib/api/guides";
import { getObjective } from "@/lib/api/objectives";
import { search } from "@/lib/api/search";
import {
  anyWordFilter,
  corpusOf,
  documentScore,
  draftTerms,
  guideDocument,
  rankGuides,
} from "@/lib/placementRanking";

export type ObjectivePlacement = NonNullable<
  CheckedGuide["objectivePlacement"]
>;

export type ObjectiveDetail = Awaited<ReturnType<typeof getObjective>>;

// A published objective, and the guide in it that matched the words asked
// about. A match on the objective itself names no guide.
export type Neighbourhood = {
  objectiveSlug: string;
  objectiveTitle: string;
  afterGuide: { slug: string; title: string } | null;
};

// A published guide the search found, and the published objectives holding it.
export type FoundGuide = {
  slug: string;
  title: string;
  objectives: Array<{ slug: string; title: string }>;
};

const SEARCH_DELAY_MS = 400;
// enough: at most five guide-membership lookups per search or suggestion;
// batch the lookup on the server before widening the set.
const HITS_PER_COLLECTION = 5;
// The objectives a suggestion considers: any holding one of the draft's
// strongest words, re-ranked here against the whole draft.
const SUGGESTION_TERMS = 8;
const SUGGESTION_OBJECTIVES = 50;
const FILTER_LIMIT = 512;

function objectiveNeighbourhood(objective: ObjectiveListItem) {
  return objective.slug
    ? {
        objectiveSlug: objective.slug,
        objectiveTitle: objective.title || objective.slug,
        afterGuide: null,
      }
    : null;
}

function guideHolders(
  afterGuide: { slug: string; title: string },
  { signal }: { signal?: AbortSignal }
) {
  return getGuideObjectives(afterGuide.slug, { signal }).then((found) =>
    found.objectives.map((objective) => ({
      objectiveSlug: objective.slug,
      objectiveTitle: objective.title || objective.slug,
      afterGuide,
    }))
  );
}

const key = (found: Neighbourhood) =>
  `${found.objectiveSlug} ${found.afterGuide?.slug ?? ""}`;

// Objectives whose own name matches, and objectives holding a guide whose
// name matches, read literally as she typed them. Only published objectives
// come back from either door. The guides found come back too, held or not.
export async function findNeighbourhoods(
  q: string,
  { signal }: { signal?: AbortSignal } = {}
) {
  const { guides, objectives } = await search(
    { q, per_page: HITS_PER_COLLECTION },
    { signal }
  );

  const guideHits = guides.items.flatMap((guide) =>
    guide.slug ? [{ slug: guide.slug, title: guide.title ?? guide.slug }] : []
  );
  const holders = await Promise.all(
    guideHits.map((guide) => guideHolders(guide, { signal }))
  );

  const named = objectives.items.flatMap(
    (objective) => objectiveNeighbourhood(objective) ?? []
  );

  const seen = new Set<string>();
  const neighbourhoods = [...holders.flat(), ...named].filter((found) => {
    if (seen.has(key(found))) return false;

    seen.add(key(found));
    return true;
  });

  return {
    neighbourhoods,
    guides: guideHits.map(
      (guide, index): FoundGuide => ({
        ...guide,
        objectives: holders[index].map((holder) => ({
          slug: holder.objectiveSlug,
          title: holder.objectiveTitle,
        })),
      })
    ),
  };
}

type SearchRead = Awaited<ReturnType<typeof findNeighbourhoods>>;

// What a suggestion reads from the server: the published objectives holding
// any of the draft's strongest words, and the objectives holding each of the
// best-fitting guides. Ranking happens on the draft as it stands.
type SuggestionRead = {
  objectives: Array<ObjectiveListItem>;
  holders: Array<Array<Neighbourhood>>;
};

async function readSuggestions(
  filter: string,
  guides: Array<{ slug: string; title: string }>,
  { signal }: { signal?: AbortSignal }
): Promise<SuggestionRead> {
  const [{ objectives }, ...holders] = await Promise.all([
    search(
      {
        q: "*",
        collections: ["objectives"],
        filter_by: filter,
        per_page: SUGGESTION_OBJECTIVES,
      },
      { signal }
    ),
    ...guides.map(({ slug, title }) =>
      guideHolders({ slug, title }, { signal })
    ),
  ]);

  return { objectives: objectives.items, holders };
}

// Suggestions best first: an objective's own fit to the draft, or the fit of
// its guide the draft would follow. Nothing that shares no topic word with
// the draft, and no guide-to-objective link the server did not report.
function rankSuggestions(
  read: SuggestionRead,
  guides: Array<{ slug: string; title: string; score: number }>,
  terms: ReadonlyArray<DraftTerm>,
  corpus: ReturnType<typeof corpusOf>
) {
  const scored: Array<{ found: Neighbourhood; score: number }> = [];

  read.holders.forEach((holders, index) => {
    for (const found of holders)
      scored.push({ found, score: guides[index].score });
  });

  for (const objective of read.objectives) {
    const found = objectiveNeighbourhood(objective);
    const score = documentScore(
      {
        title: objective.title ?? "",
        tags: [],
        summary: objective.summary ?? "",
      },
      terms,
      corpus
    );

    if (found && score > 0) scored.push({ found, score });
  }

  scored.sort(
    (a, b) => b.score - a.score || (key(a.found) < key(b.found) ? -1 : 1)
  );

  const seen = new Set<string>();

  return scored.flatMap(({ found }) => {
    if (seen.has(key(found))) return [];

    seen.add(key(found));
    return [found];
  });
}

export type NeighbourhoodAnswer =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "failed" }
  | {
      status: "ready";
      neighbourhoods: Array<Neighbourhood>;
      // Only a search finds guides; a suggestion leaves this empty.
      guides: Array<FoundGuide>;
    };

/**
 * With a query, the objectives her words find, read literally. Without one,
 * suggestions for the draft: its title, her own summary and the whole body,
 * weighed against the published guides in `corpus`.
 */
export function useNeighbourhoods(
  query: string,
  guide: CheckedGuide,
  corpus: ReadonlyArray<GuideListItem>
): NeighbourhoodAnswer {
  const q = query.trim();
  // A summary the site proposed restates the body; only hers adds evidence.
  const summary = guide.sources?.summary === "proposal" ? "" : guide.summary;

  const stats = useMemo(() => corpusOf(corpus.map(guideDocument)), [corpus]);
  const terms = useMemo(
    () => draftTerms({ title: guide.title, summary, body: guide.body }, stats),
    [guide.title, summary, guide.body, stats]
  );
  const guides = useMemo(
    () => rankGuides(corpus, terms, stats).slice(0, HITS_PER_COLLECTION),
    [corpus, terms, stats]
  );
  const filter = useMemo(
    () =>
      anyWordFilter(terms, {
        maxTerms: SUGGESTION_TERMS,
        maxLength: FILTER_LIMIT,
      }),
    [terms]
  );

  const asked = q
    ? `search ${q}`
    : filter
      ? `suggest ${filter} ${guides.map((found) => found.slug).join(" ")}`
      : "";

  const [answer, setAnswer] = useState<{
    asked: string;
    read: SuggestionRead | SearchRead | null;
  } | null>(null);

  useEffect(() => {
    if (!asked) return;

    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      const reading = q
        ? findNeighbourhoods(q, { signal })
        : readSuggestions(filter ?? "", guides, { signal });

      reading.then(
        (read) => {
          if (!signal.aborted) setAnswer({ asked, read });
        },
        () => {
          if (!signal.aborted) setAnswer({ asked, read: null });
        }
      );
    }, SEARCH_DELAY_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `asked` names everything the read depends on; the ranking inputs change
    // with every keystroke and are applied to the answer when it is shown.
  }, [asked]);

  if (!asked) return { status: "idle" };
  if (answer?.asked !== asked) return { status: "loading" };
  if (answer.read === null) return { status: "failed" };
  if ("neighbourhoods" in answer.read)
    return { status: "ready", ...answer.read };

  return {
    status: "ready",
    neighbourhoods: rankSuggestions(answer.read, guides, terms, stats),
    guides: [],
  };
}

export type ObjectiveAnswer =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; detail: ObjectiveDetail };

export function useObjective(slug: string): ObjectiveAnswer {
  const [answer, setAnswer] = useState<{
    slug: string;
    detail: ObjectiveDetail | null;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    getObjective(slug, { signal: controller.signal }).then(
      (detail) => {
        if (!controller.signal.aborted) setAnswer({ slug, detail });
      },
      () => {
        if (!controller.signal.aborted) setAnswer({ slug, detail: null });
      }
    );

    return () => controller.abort();
  }, [slug]);

  if (answer?.slug !== slug) return { status: "loading" };
  if (answer.detail === null) return { status: "failed" };

  return { status: "ready", detail: answer.detail };
}
