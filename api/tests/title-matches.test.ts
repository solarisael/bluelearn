import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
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

// A hit as the search engine answers it: the document, and the words it
// matched in each field.
const hit = (id: string, title: string, field = "title", matched = title) => ({
  document: { id, title },
  highlights: [{ field, matched_tokens: matched.split(" ") }],
});

describe("titlesMatch", () => {
  it.each([
    // typed, existing, words the engine matched (none: both read exactly)
    ["Search", "Binary Search", undefined, false],
    ["Search", "Binary Search", ["Search"], false],
    ["Binary Search", "Binary Search", undefined, true],
    ["Binary Search", "Binary Search Trees", undefined, true],
    ["Binary search explained", "Binary Search", undefined, true],
    ["How to bake bread", "Introduction to Machine Learning", ["to"], false],
    [
      "Introduction to Zebra Knitting",
      "Introduction to Programming",
      ["Introduction", "to"],
      false,
    ],
    ["Binery Serch", "Binary Search", ["Binary", "Search"], true],
    ["Binary sorted", "Binary Search", ["Binary"], false],
    ["binary sea", "Binary Search", ["Binary", "Sea"], true],
    ["How to", "How to Calculate Probability", ["How", "to"], false],
    ["Binary Search", "How to", undefined, false],
    ["Loop invariant", "Loop invariants", undefined, false],
    [
      "Newton's LAWS",
      "How to Apply Newton's Laws in Mechanics",
      undefined,
      true,
    ],
  ] as const)(
    "%s → %s (engine: %j) is %s",
    (typed, existing, matched, expected) => {
      expect(titlesMatch(typed, existing, matched)).toBe(expected);
    }
  );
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

  it("drops a published guide the engine matched outside its title", async () => {
    const tag = word();
    const title = `Heap ${tag} sort`;
    const inTitle = await createPublishedGuide({ title });
    const inSummary = await createPublishedGuide({
      title: `Priority ${tag} queues`,
      summary: title,
    });

    const matches = await publishedGuideMatches(anon, title, [
      hit(inSummary.base.id, `Priority ${tag} queues`, "summary", title),
      hit(inTitle.base.id, title),
    ]);

    expect(matches.map((match) => match.slug)).toEqual([inTitle.base.slug]);
  });
});

describe("GET /contribute/title-matches", () => {
  it("answers a title under four characters with empty lists", async () => {
    const res = await app.request(
      "/contribute/title-matches?title=%20abc%20",
      { headers: { "CF-Connecting-IP": clientIp() } },
      env
    );

    expect(res.status).toBe(200);
    await expectToMatchSpec(res, "GET", "/contribute/title-matches");
    expect(await res.json()).toEqual({ guides: [], requests: [] });
  });

  it("400s without a title", async () => {
    const res = await app.request(
      "/contribute/title-matches",
      { headers: { "CF-Connecting-IP": clientIp() } },
      env
    );

    expect(res.status).toBe(400);
    await expectToMatchSpec(res, "GET", "/contribute/title-matches");
  });
});
