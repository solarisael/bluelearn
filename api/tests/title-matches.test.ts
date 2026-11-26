import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { guideTitleSchema } from "@bluelearn/schemas";
import app from "../src/index";
import type { Database } from "../src/database.types";
import {
  findRequestMatches,
  publishedGuideMatches,
  titlesMatch,
} from "../src/services/title-match.service";
import { admin, clientIp, env, insert, makeUser } from "./helpers";
import { createGuideBase, createPublishedGuide } from "./factories/guides";
import { createTodo } from "./factories/graph";
import { createPublishedObjective } from "./factories/objectives";
import { expectToMatchSpec } from "./openapi";

// Reads as a visitor with no session, like the public route.
const anon = createClient<Database>(
  env.SUPABASE_URL,
  env.SUPABASE_PUBLISHABLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

// A word no other row carries, so each test meets only its own rows.
const word = () => `w${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;

// A hit as the search engine answers it.
const hit = (id: string, title: string) => ({ document: { id, title } });

describe("titlesMatch", () => {
  it.each([
    // typed, existing
    ["Search", "Binary Search", false],
    ["Serch", "Binary Search", false],
    ["Binary Search", "Binary Search", true],
    ["Binary Search", "Binary Search Trees", true],
    ["Binary search explained", "Binary Search", true],
    ["How to bake bread", "Introduction to Machine Learning", false],
    ["Introduction to Zebra Knitting", "Introduction to Programming", false],
    ["Binery Serch", "Binary Search", true],
    ["Bianry Search", "Binary Search", true],
    ["Bxnxry Search", "Binary Search", false],
    ["Recrsoin basics", "Recursion basics", true],
    ["Binary sorted", "Binary Search", false],
    ["binary sea", "Binary Search", true],
    ["binary se", "Binary Search", false],
    ["How to", "How to Calculate Probability", false],
    ["Binary Search", "How to", false],
    ["Loop invariant", "Loop invariants", true],
    ["Loop invarients", "Loop invariants", true],
    ["Newton's LAWS", "How to Apply Newton's Laws in Mechanics", true],
    ["graph qqq", "Graph theory graphs", false],
  ] as const)("%s → %s is %s", (typed, existing, expected) => {
    expect(titlesMatch(typed, existing)).toBe(expected);
  });
});

describe("open requests matched by title", () => {
  it("returns an open request with its objective, never a closed one or one raised by a draft", async () => {
    const title = `Lattice ${word()} paths`;
    const { userId } = await makeUser();
    const { objective } = await createPublishedObjective(
      userId,
      await createPublishedGuide(),
      { title: "Counting from scratch" }
    );
    const forObjective = await insert("requests", {
      objective_id: objective.id,
      dependent_guide_base_id: null,
      title,
      summary: "Walk the grid.",
      status: "open",
    });
    const standalone = await insert("requests", {
      dependent_guide_base_id: null,
      title: `${title} by hand`,
      summary: "On paper.",
      status: "open",
    });
    const closed = await insert("requests", {
      dependent_guide_base_id: null,
      title,
      summary: "Already answered.",
      status: "resolved",
      resolved_guide_base_id: (await createGuideBase({ status: "published" }))
        .id,
    });
    const fromDraft = await createTodo(
      (await createGuideBase({ status: "draft" })).id,
      { title }
    );

    const matches = await findRequestMatches(anon, title);

    expect(matches).toEqual([
      {
        id: forObjective.id,
        title,
        summary: "Walk the grid.",
        objective_slug: objective.slug,
        objective_title: "Counting from scratch",
      },
      {
        id: standalone.id,
        title: `${title} by hand`,
        summary: "On paper.",
        objective_slug: null,
        objective_title: null,
      },
    ]);
    const ids = matches.map((match) => match.id);
    expect(ids).not.toContain(closed.id);
    expect(ids).not.toContain(fromDraft.id);
  });

  it("waits for a second word before matching a longer title", async () => {
    const tag = word();
    const request = await insert("requests", {
      dependent_guide_base_id: null,
      title: `Heaps ${tag} explained`,
      summary: "Sift up, sift down.",
      status: "open",
    });

    const oneWord = await findRequestMatches(anon, tag);
    const twoWords = await findRequestMatches(anon, `heaps ${tag}`);

    expect(oneWord.map((match) => match.id)).not.toContain(request.id);
    expect(twoWords.map((match) => match.id)).toEqual([request.id]);
  });

  it("answers at most three, oldest first", async () => {
    const tag = word();
    const requests = [];
    for (const n of [1, 2, 3, 4]) {
      requests.push(
        await insert("requests", {
          dependent_guide_base_id: null,
          title: `Tries ${tag} part ${n}`,
          summary: "Prefix trees.",
          status: "open",
        })
      );
    }

    const matches = await findRequestMatches(anon, `Tries ${tag}`);

    expect(matches.map((match) => match.id)).toEqual(
      requests.slice(0, 3).map((request) => request.id)
    );
  });

  it("forgives a typing slip as the search engine does", async () => {
    const tag = word();
    const request = await insert("requests", {
      dependent_guide_base_id: null,
      title: `Loop ${tag} invariants`,
      summary: "Reason about each iteration.",
      status: "open",
    });

    const slipped = await findRequestMatches(anon, `Loop ${tag} invarients`);
    const otherWord = await findRequestMatches(anon, `Loop ${tag} variables`);

    expect(slipped.map((match) => match.id)).toEqual([request.id]);
    expect(otherWord.map((match) => match.id)).not.toContain(request.id);
  });
});

describe("published guides among the search hits", () => {
  it("keeps a published guide with the slug of its edit page, never a draft or one taken down", async () => {
    const title = `Heap ${word()} sort`;
    const published = await createPublishedGuide({
      title,
      summary: "Sift down.",
      variantSlug: "original",
    });
    const draft = await createGuideBase({ status: "draft" });
    const takenDown = await createPublishedGuide({ title });
    await admin
      .from("guide_bases")
      .update({ status: "archived" })
      .eq("id", takenDown.base.id)
      .throwOnError();

    // The service client reads past row security, so only the published
    // filter can drop the other two.
    const matches = await publishedGuideMatches(admin, title, [
      hit(draft.id, title),
      hit(takenDown.base.id, title),
      hit(published.base.id, title),
    ]);

    expect(matches).toEqual([
      {
        slug: published.base.slug,
        variant_slug: "original",
        title,
        summary: "Sift down.",
      },
    ]);
  });

  it("drops a hit whose title the typed one does not name", async () => {
    const tag = word();
    const title = `Heap ${tag} sort`;
    const named = await createPublishedGuide({ title });
    const unnamed = await createPublishedGuide({
      title: `Priority ${tag} queues`,
    });

    const matches = await publishedGuideMatches(anon, title, [
      hit(unnamed.base.id, `Priority ${tag} queues`),
      hit(named.base.id, title),
    ]);

    expect(matches.map((match) => match.slug)).toEqual([named.base.slug]);
  });

  it("answers at most three, in search order", async () => {
    const tag = word();
    const guides = [];
    for (const n of [1, 2, 3, 4]) {
      guides.push(await createPublishedGuide({ title: `Tries ${tag} ${n}` }));
    }

    const matches = await publishedGuideMatches(
      anon,
      `Tries ${tag}`,
      guides.map((guide, n) => hit(guide.base.id, `Tries ${tag} ${n + 1}`))
    );

    expect(matches.map((match) => match.slug)).toEqual(
      guides.slice(0, 3).map((guide) => guide.base.slug)
    );
  });
});

describe("GET /contribute/title-matches", () => {
  // The search engine at the network seam: every search it is sent, and the
  // hits it answers each with.
  const engine = `${env.TYPESENSE_PROTOCOL}://${env.TYPESENSE_HOST}:${env.TYPESENSE_PORT}`;
  let searches: Array<Record<string, unknown>> = [];
  let hits: Array<{ document: Record<string, unknown> }> = [];

  beforeEach(() => {
    searches = [];
    hits = [];
    const network = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).startsWith(engine)) return network(input, init);

      const body = JSON.parse(String(init?.body)) as {
        searches: Array<Record<string, unknown>>;
      };
      searches.push(...body.searches);
      return Promise.resolve(
        Response.json({
          results: body.searches.map(() => ({
            found: hits.length,
            page: 1,
            hits,
          })),
        })
      );
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const ask = (title?: string) =>
    app.request(
      title === undefined
        ? "/contribute/title-matches"
        : `/contribute/title-matches?${new URLSearchParams({ title })}`,
      { headers: { "CF-Connecting-IP": clientIp() } },
      env
    );

  it("asks the search engine about guide titles alone", async () => {
    const title = `Heap ${word()} sort`;
    const guide = await createPublishedGuide({
      title,
      summary: "Sift down.",
      variantSlug: "original",
    });
    hits = [{ document: { id: guide.base.id, title } }];

    const res = await ask(title);

    expect(res.status).toBe(200);
    await expectToMatchSpec(res, "GET", "/contribute/title-matches");
    expect(searches).toEqual([
      expect.objectContaining({
        collection: "guides",
        q: title,
        query_by: "title",
      }),
    ]);
    expect(await res.json()).toEqual({
      guides: [
        {
          slug: guide.base.slug,
          variant_slug: "original",
          title,
          summary: "Sift down.",
        },
      ],
      requests: [],
    });
  });

  it("answers a title under four characters with empty lists, without asking the search engine", async () => {
    const short = await ask(" abc ");

    expect(short.status).toBe(200);
    await expectToMatchSpec(short, "GET", "/contribute/title-matches");
    expect(await short.json()).toEqual({ guides: [], requests: [] });
    expect(searches).toHaveLength(0);

    const long = await ask(" abcd ");

    expect(long.status).toBe(200);
    expect(searches.map((search) => search.q)).toEqual(["abcd"]);
  });

  it("takes a title as long as a guide's may be, and no longer", async () => {
    const longest = guideTitleSchema.maxLength!;

    expect((await ask("a".repeat(longest))).status).toBe(200);
    expect((await ask("a".repeat(longest + 1))).status).toBe(400);
  });

  it("400s without a title", async () => {
    const res = await ask();

    expect(res.status).toBe(400);
    await expectToMatchSpec(res, "GET", "/contribute/title-matches");
  });
});
