import { describe, expect, it } from "vitest";
import type { GuideListItem } from "@bluelearn/schemas";

import {
  anyWordFilter,
  corpusOf,
  draftTerms,
  guideDocument,
  rankGuides,
} from "@/lib/placementRanking";

function published(
  slug: string,
  title: string,
  summary = "",
  tags: Array<string> = []
): GuideListItem {
  return {
    id: `00000000-0000-4000-8000-${slug.padStart(12, "0").slice(-12)}`,
    slug,
    title,
    knowledge_type: "theoretical",
    summary,
    status: "published",
    created_at: "2026-11-01T00:00:00+00:00",
    author: null,
    duration_minutes: 10,
    tags: tags.map((name) => ({ slug: name.toLowerCase(), name })),
    is_official: false,
  };
}

function rank(
  guides: Array<GuideListItem>,
  draft: { title?: string; summary?: string; body?: string }
) {
  const corpus = corpusOf(guides.map(guideDocument));
  const terms = draftTerms(
    { title: "", summary: "", body: "", ...draft },
    corpus
  );
  return rankGuides(guides, terms, corpus).map((found) => found.slug);
}

const trees = [
  published(
    "search-trees",
    "Trees",
    "Balancing binary search trees with rotations."
  ),
  published("orchard-trees", "Trees", "Planting fruit trees in orchard soil."),
];

describe("draftTerms", () => {
  it("finds nothing in a draft of common words alone", () => {
    const corpus = corpusOf(trees.map(guideDocument));

    expect(
      draftTerms(
        {
          title: "How to do it",
          summary: "What you should do and why",
          body: "It is what it is. Then you do it again, and again.",
        },
        corpus
      )
    ).toEqual([]);
  });

  it("counts a word at the end of a long body as much as one at its start", () => {
    const corpus = corpusOf(trees.map(guideDocument));
    const filler = Array.from({ length: 400 }, (_, i) => `filler${i}`).join(
      " "
    );
    const weightOf = (body: string) =>
      draftTerms({ title: "", summary: "", body }, corpus).find(
        (term) => term.term === "rotation"
      )?.weight;

    const late = weightOf(`${filler} rotations`);

    expect(late).toBeGreaterThan(0);
    expect(late).toBe(weightOf(`rotations ${filler}`));
  });

  it("lets a repeated word grow with diminishing returns", () => {
    const corpus = corpusOf(trees.map(guideDocument));
    const weightOf = (times: number) =>
      draftTerms(
        { title: "", summary: "", body: "rotation ".repeat(times) },
        corpus
      )[0].weight;

    expect(weightOf(2)).toBeGreaterThan(weightOf(1));
    expect(weightOf(30)).toBeGreaterThan(weightOf(2));
    expect(weightOf(30)).toBeLessThan(3 * weightOf(1));
  });

  it("weighs a title word above the same word once in the body", () => {
    const corpus = corpusOf(trees.map(guideDocument));
    const weightIn = (field: "title" | "summary" | "body") =>
      draftTerms(
        { title: "", summary: "", body: "", [field]: "rotations" },
        corpus
      )[0].weight;

    expect(weightIn("title")).toBeGreaterThan(weightIn("summary"));
    expect(weightIn("summary")).toBeGreaterThan(weightIn("body"));
  });
});

describe("rankGuides", () => {
  it("tells two guides of one title apart by their summaries", () => {
    expect(
      rank(trees, {
        title: "Trees",
        body: "Long intro.\n\nLater we keep the tree balanced with rotations.",
      })
    ).toEqual(["search-trees", "orchard-trees"]);

    expect(
      rank(trees, {
        title: "Trees",
        body: "Long intro.\n\nLater we dig the soil of the orchard.",
      })
    ).toEqual(["orchard-trees", "search-trees"]);
  });

  it("ranks a title match above a summary match of the same word", () => {
    const guides = [
      published("mentions", "Data structures", "A short look at heaps."),
      published("about", "Heaps", "A data structure for priorities."),
    ];

    expect(rank(guides, { body: "heaps" })).toEqual(["about", "mentions"]);
  });

  it("lets no word most guides hold place a guide, however often it is repeated", () => {
    const guides = [
      ...Array.from({ length: 11 }, (_, i) =>
        published(`intro-${i}`, `Programming topic ${i}`, "Programming basics.")
      ),
      published("heaps", "Heaps", "Programming with priority heaps."),
    ];

    const found = rank(guides, {
      title: "Programming",
      body: `${"programming ".repeat(40)} and one heap.`,
    });

    expect(found).toEqual(["heaps"]);
  });

  it("ranks by the words a tag holds", () => {
    const guides = [
      published("plain", "Intro", "Getting started."),
      published("tagged", "Intro", "Getting started.", ["Recursion"]),
    ];

    expect(rank(guides, { body: "recursion" })).toEqual(["tagged"]);
  });
});

describe("anyWordFilter", () => {
  it("asks for any spelling of the strongest words and stays inside the limit", () => {
    const corpus = corpusOf(trees.map(guideDocument));
    const terms = draftTerms(
      { title: "Rotations", summary: "", body: "balanced trees" },
      corpus
    );

    const filter = anyWordFilter(terms, { maxTerms: 8, maxLength: 512 });

    expect(filter).toMatch(/^title:\[(.+)\] \|\| summary:\[\1\]$/);
    expect(filter).toContain("rotations");
    expect(filter).toContain("rotation");
    expect(filter).toContain("tree");

    const tight = anyWordFilter(terms, { maxTerms: 8, maxLength: 60 });
    expect(tight?.length).toBeLessThanOrEqual(60);
    expect(tight).toContain(terms[0].term);
    expect(anyWordFilter([], { maxTerms: 8, maxLength: 512 })).toBeNull();
  });
});
