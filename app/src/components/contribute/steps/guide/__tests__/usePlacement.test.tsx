// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GuideListItem } from "@bluelearn/schemas";

import type { CheckedGuide } from "@/lib/guideCheck";

import {
  findNeighbourhoods,
  useNeighbourhoods,
} from "@/components/contribute/steps/guide/usePlacement";

vi.hoisted(() => {
  // The real API client builds its URLs from this when the module loads.
  vi.stubEnv("VITE_API_BASE", "http://api.test");
});

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
    },
  },
}));

const WAIT = { timeout: 2000 };

function published(slug: string, title: string, summary: string) {
  return {
    id: `00000000-0000-4000-8000-${String(slug.length).padStart(12, "0")}`,
    slug,
    title,
    knowledge_type: "theoretical",
    summary,
    status: "published",
    created_at: "2026-11-01T00:00:00+00:00",
    author: null,
    duration_minutes: 10,
    tags: [],
    is_official: false,
  } satisfies GuideListItem;
}

const corpus: Array<GuideListItem> = [
  published("search-trees", "Trees", "Balancing binary search trees."),
  published("orchard-trees", "Trees", "Planting fruit trees in an orchard."),
  published("loops", "Loops", "Repeating work in a program."),
];

const objectiveHit = (slug: string, title: string, summary: string) => ({
  document: { slug, title, summary },
});

type Route = (url: URL) => Response | undefined;

let routes: Array<Route>;
let asked: Array<URL>;

const objectiveSearch: Route = (url) =>
  url.pathname === "/search"
    ? Response.json({
        results: {
          objectives: {
            found: 3,
            hits: [
              objectiveHit(
                "gardening",
                "Gardening",
                "Grow food at home, from soil to harvest."
              ),
              objectiveHit(
                "data-structures",
                "Data structures",
                "Rotations keep a search tree balanced."
              ),
              // The engine's typo allowance can bring back a stranger.
              objectiveHit("cooking", "Cooking", "Rotisserie for beginners."),
            ],
          },
        },
      })
    : undefined;

const membership =
  (slug: string, objectives: Array<{ slug: string; title: string }>): Route =>
  (url) =>
    url.pathname === `/guides/${slug}/objectives`
      ? Response.json({
          objectives: objectives.map((objective) => ({
            id: `id-${objective.slug}`,
            ...objective,
            summary: null,
            author: null,
            updated_at: null,
          })),
          total: objectives.length,
        })
      : undefined;

function draft(update: Partial<CheckedGuide> = {}): CheckedGuide {
  return {
    type: "theoretical",
    title: "Trees",
    summary: "",
    body: "",
    subjects: [],
    newSubjects: [],
    prereqs: [],
    requests: [],
    disclaimers: [],
    objectivePlacement: null,
    ...update,
  };
}

const membershipReads = () =>
  asked
    .filter((url) => url.pathname.startsWith("/guides/"))
    .map((url) => url.pathname);

beforeEach(() => {
  asked = [];
  routes = [];
  vi.stubGlobal("fetch", (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    asked.push(url);

    for (const route of routes) {
      const answer = route(url);
      if (answer) return Promise.resolve(answer);
    }

    return Promise.resolve(
      Response.json({ error: "Not found" }, { status: 404 })
    );
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useNeighbourhoods", () => {
  it("suggests nothing and asks nothing for a draft of common words", async () => {
    const { result } = renderHook(() =>
      useNeighbourhoods(
        "",
        draft({ title: "How to do it", body: "It is what it is." }),
        corpus
      )
    );

    await new Promise((resolve) => setTimeout(resolve, 600));

    expect(result.current).toEqual({ status: "idle" });
    expect(asked).toEqual([]);
  });

  it("ranks suggestions by the whole draft and drops what shares no topic word", async () => {
    routes = [
      objectiveSearch,
      membership("search-trees", [{ slug: "algorithms", title: "Algorithms" }]),
      membership("orchard-trees", [{ slug: "gardening", title: "Gardening" }]),
    ];

    const { result } = renderHook(() =>
      useNeighbourhoods(
        "",
        draft({
          body: `${"Some opening words. ".repeat(50)}Rotations keep a binary search tree balanced.`,
        }),
        corpus
      )
    );

    await waitFor(() => expect(result.current.status).toBe("ready"), WAIT);
    if (result.current.status !== "ready") return;

    expect(
      result.current.neighbourhoods.map(
        (found) => `${found.objectiveSlug} ${found.afterGuide?.slug ?? "-"}`
      )
    ).toEqual([
      // Its summary holds the body's last sentence nearly word for word.
      "data-structures -",
      "algorithms search-trees",
      "gardening orchard-trees",
    ]);

    // One objective search, read any-word over the draft's strongest words.
    const [search] = asked.filter((url) => url.pathname === "/search");
    expect(search.searchParams.get("collections")).toBe("objectives");
    expect(search.searchParams.get("q")).toBe("*");
    expect(search.searchParams.get("filter_by")).toContain("rotation");

    // Memberships only for guides that share a topic word with the draft.
    expect(membershipReads().sort()).toEqual([
      "/guides/orchard-trees/objectives",
      "/guides/search-trees/objectives",
    ]);
  });

  it("reverses the order when the same title sits on an orchard draft", async () => {
    routes = [
      objectiveSearch,
      membership("search-trees", [{ slug: "algorithms", title: "Algorithms" }]),
      membership("orchard-trees", [{ slug: "gardening", title: "Gardening" }]),
    ];

    const { result } = renderHook(() =>
      useNeighbourhoods(
        "",
        draft({
          summary: "Planting fruit in the orchard, then the harvest.",
          sources: { summary: "writer" },
        }),
        corpus
      )
    );

    await waitFor(() => expect(result.current.status).toBe("ready"), WAIT);
    if (result.current.status !== "ready") return;

    expect(result.current.neighbourhoods[0]).toEqual({
      objectiveSlug: "gardening",
      objectiveTitle: "Gardening",
      afterGuide: { slug: "orchard-trees", title: "Trees" },
    });
    expect(
      result.current.neighbourhoods.some(
        (found) => found.objectiveSlug === "cooking"
      )
    ).toBe(false);
  });

  it("ignores a summary the site proposed", async () => {
    routes = [objectiveSearch];

    const { result } = renderHook(() =>
      useNeighbourhoods(
        "",
        draft({
          title: "",
          body: "Recursion explained.",
          summary: "Orchard harvest.",
          sources: { summary: "proposal" },
        }),
        corpus
      )
    );

    await waitFor(() => expect(result.current.status).toBe("ready"), WAIT);

    const [search] = asked.filter((url) => url.pathname === "/search");
    expect(search.searchParams.get("filter_by")).toContain("recursion");
    expect(search.searchParams.get("filter_by")).not.toContain("orchard");
    expect(membershipReads()).toEqual([]);
  });

  it("searches her own words literally, in guides and objectives", async () => {
    routes = [
      (url) =>
        url.pathname === "/search"
          ? Response.json({
              results: {
                guides: {
                  found: 1,
                  hits: [{ document: { slug: "loops", title: "Loops" } }],
                },
                objectives: { found: 0, hits: [] },
              },
            })
          : undefined,
      membership("loops", [{ slug: "basics", title: "Basics" }]),
    ];

    const { result } = renderHook(() =>
      useNeighbourhoods("  the Loops  ", draft(), corpus)
    );

    await waitFor(() => expect(result.current.status).toBe("ready"), WAIT);

    const searches = asked.filter((url) => url.pathname === "/search");
    expect(searches).toHaveLength(1);
    expect(searches[0].searchParams.get("q")).toBe("the Loops");
    expect(searches[0].searchParams.get("collections")).toBe(
      "guides,objectives"
    );
    expect(searches[0].searchParams.get("filter_by")).toBeNull();
    expect(result.current).toEqual({
      status: "ready",
      neighbourhoods: [
        {
          objectiveSlug: "basics",
          objectiveTitle: "Basics",
          afterGuide: { slug: "loops", title: "Loops" },
        },
      ],
      guides: [
        {
          slug: "loops",
          title: "Loops",
          objectives: [{ slug: "basics", title: "Basics" }],
        },
      ],
    });
  });

  it("keeps a guide the search found even when no objective holds it", async () => {
    routes = [
      (url) =>
        url.pathname === "/search"
          ? Response.json({
              results: {
                guides: {
                  found: 2,
                  hits: [
                    { document: { slug: "loops", title: "Loops" } },
                    { document: { slug: "vectors", title: "Vectors" } },
                  ],
                },
                objectives: { found: 0, hits: [] },
              },
            })
          : undefined,
      membership("loops", [{ slug: "basics", title: "Basics" }]),
      membership("vectors", []),
    ];

    const found = await findNeighbourhoods("physics");

    expect(found).toEqual({
      neighbourhoods: [
        {
          objectiveSlug: "basics",
          objectiveTitle: "Basics",
          afterGuide: { slug: "loops", title: "Loops" },
        },
      ],
      guides: [
        {
          slug: "loops",
          title: "Loops",
          objectives: [{ slug: "basics", title: "Basics" }],
        },
        { slug: "vectors", title: "Vectors", objectives: [] },
      ],
    });
  });

  it("says the suggestions failed when the objective search fails", async () => {
    routes = [
      membership("search-trees", [{ slug: "algorithms", title: "Algorithms" }]),
    ];

    const { result } = renderHook(() =>
      useNeighbourhoods("", draft({ body: "binary search" }), corpus)
    );

    await waitFor(() => expect(result.current.status).toBe("failed"), WAIT);
  });
});
