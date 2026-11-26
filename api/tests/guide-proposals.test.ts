import { afterEach, describe, expect, it, vi } from "vitest";
import app from "../src/index";
import { clientIp, env, makeUser } from "./helpers";
import { createSubject } from "./factories/subjects";
import { expectToMatchSpec } from "./openapi";

const typesenseUrl = `${env.TYPESENSE_PROTOCOL}://${env.TYPESENSE_HOST}:${env.TYPESENSE_PORT}`;
const realFetch = globalThis.fetch;

type Tag = { slug: string; name: string };

// Factory subjects always have a slug; the row type allows none.
const tag = (s: { slug: string | null; name: string }) => ({
  slug: s.slug!,
  name: s.name,
});
const ghost = { slug: "propose-not-in-the-database", name: "Ghost" };

// The search engine at the network seam, answering /multi_search the way a
// live Typesense 30.2 does: "ready" holds the embedding field, "no-embedding"
// rejects any query that names it, "hybrid-hangs" never answers a query that
// names it, "hangs" never answers at all, "down" refuses the connection. Like
// fetch, a request left hanging gives up only when its signal aborts. Each
// guide it finds carries the given tags, best first, and its embedding unless
// the query excludes it. Supabase gets the real network. Returns the searches
// it was asked for, in order.
function engine(
  state: "ready" | "no-embedding" | "hybrid-hangs" | "hangs" | "down",
  guides: Tag[][] = []
) {
  const searches: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.startsWith(typesenseUrl)) return realFetch(input, init);
      if (state === "down")
        throw new TypeError("fetch failed", {
          cause: new Error(`connect ECONNREFUSED ${typesenseUrl}`),
        });

      const [search] = JSON.parse(String(init?.body)).searches;
      searches.push(search);
      const hybrid = search.query_by.includes("embedding");
      if (state === "hangs" || (state === "hybrid-hangs" && hybrid))
        return new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener("abort", () =>
            reject(init.signal?.reason)
          )
        );
      if (state === "no-embedding" && hybrid)
        return Response.json({
          results: [
            {
              code: 404,
              error: "Could not find a field named `embedding` in the schema.",
            },
          ],
        });
      const embedded = !String(search.exclude_fields ?? "")
        .split(",")
        .includes("embedding");
      return Response.json({
        results: [
          {
            found: guides.length,
            page: 1,
            hits: guides.map((tags, i) => ({
              document: {
                id: `guide-${i}`,
                title: `Guide ${i}`,
                tags,
                ...(embedded && { embedding: [0.1, 0.2] }),
              },
            })),
          },
        ],
      });
    }
  );
  return searches;
}

function errorLog() {
  const lines: string[] = [];
  vi.spyOn(console, "error").mockImplementation((...args) => {
    lines.push(args.join(" "));
  });
  return lines;
}

function propose(
  input: { title: string; body: string },
  { token, ip = clientIp() }: { token?: string; ip?: string } = {}
) {
  return app.request(
    "/guide-proposals",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": ip,
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(input),
    },
    env
  );
}

const draft = {
  title: "Putting cards in order",
  body: "# Order\n\nSmall first.",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /guide-proposals", () => {
  it("proposes the published subjects the similar guides share, best first", async () => {
    const { token, userId } = await makeUser();
    const [first, second, unpublished] = await Promise.all([
      createSubject(),
      createSubject(),
      // Its creator can read it, so only the published rule keeps it out.
      createSubject({ status: "draft", creator_id: userId }),
    ]);
    engine("ready", [
      [tag(first), tag(second)],
      [tag(first), tag(unpublished)],
      [tag(second), tag(unpublished), ghost],
      [ghost],
    ]);
    const log = errorLog();

    const res = await propose(draft, { token });

    expect(res.status).toBe(200);
    await expectToMatchSpec(res, "post", "/guide-proposals");
    expect(await res.json()).toEqual({
      subjects: [
        {
          id: first.id,
          name: first.name,
          score: expect.closeTo(1260 / 2283, 12),
        },
        {
          id: second.id,
          name: second.name,
          score: expect.closeTo(1120 / 2283, 12),
        },
      ],
      summary: "Small first.",
      engine: "hybrid",
    });
    expect(log).toEqual([]);
  });

  it("proposes nothing when no subject is shared", async () => {
    const [first, second] = await Promise.all([
      createSubject(),
      createSubject(),
    ]);
    engine("ready", [[tag(first)], [tag(second)], [ghost], [ghost]]);

    const res = await propose(draft);

    expect(await res.json()).toEqual({
      subjects: [],
      summary: "Small first.",
      engine: "hybrid",
    });
  });

  // Two guides found, out of the eight asked for: a weak vote, not certainty.
  it("asks with keywords only when the index has no embedding field", async () => {
    const subject = await createSubject();
    engine("no-embedding", [[tag(subject)], [tag(subject)]]);
    const log = errorLog();

    const res = await propose(draft);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      subjects: [
        {
          id: subject.id,
          name: subject.name,
          score: expect.closeTo(1260 / 2283, 12),
        },
      ],
      summary: "Small first.",
      engine: "keyword",
    });
    expect(log).toEqual([
      expect.stringMatching(
        /hybrid search failed.*Could not find a field named `embedding`/
      ),
    ]);
  });

  it("answers with the summary alone when the engine is unreachable", async () => {
    engine("down");
    const log = errorLog();

    const res = await propose(draft);

    expect(res.status).toBe(200);
    await expectToMatchSpec(res, "post", "/guide-proposals");
    expect(await res.json()).toEqual({
      subjects: [],
      summary: "Small first.",
      engine: "none",
    });
    expect(log).toEqual([
      expect.stringMatching(/hybrid search failed.*ECONNREFUSED/),
      expect.stringMatching(/keyword search failed too.*ECONNREFUSED/),
    ]);
  });

  it.each([
    {
      state: "hybrid-hangs",
      engine: "keyword",
      falls: [/hybrid search failed.*timed out/],
    },
    {
      state: "hangs",
      engine: "none",
      falls: [
        /hybrid search failed.*timed out/,
        /keyword search failed too.*timed out/,
      ],
    },
  ] as const)(
    "gives up on a search after 1.5 s and answers with engine $engine",
    async ({ state, engine: answered, falls }) => {
      engine(state);
      const log = errorLog();

      const start = performance.now();
      const res = await propose(draft);
      const waited = performance.now() - start;

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        subjects: [],
        summary: "Small first.",
        engine: answered,
      });
      expect(log).toEqual(falls.map((fall) => expect.stringMatching(fall)));
      expect(waited).toBeGreaterThan(falls.length * 1500 - 50);
      expect(waited).toBeLessThan(falls.length * 1500 + 1000);
    },
    10_000
  );

  it("asks for the eight published guides most like the title and the start of the body", async () => {
    const searches = engine("no-embedding");
    errorLog();
    const words = Array(100).fill("word").join(" ");
    const title = "Putting cards in order";
    const body = `# Order\n\n**Small** cards go [first](https://example.com).\n\n${words}`;
    const plain = `Order Small cards go first. ${words}`;

    const res = await propose({ title, body });

    expect(await res.json()).toMatchObject({ engine: "keyword" });
    const asked = {
      collection: "guides",
      q: `${title} ${plain.slice(0, 400)}`,
      filter_by: "status:=published",
      per_page: 8,
      exclude_fields: "embedding",
    };
    expect(searches).toEqual([
      expect.objectContaining({
        ...asked,
        query_by: expect.stringContaining("embedding"),
      }),
      expect.objectContaining({
        ...asked,
        query_by: expect.not.stringContaining("embedding"),
      }),
    ]);
  });

  it("asks no engine for a draft with no words", async () => {
    engine("down");
    const log = errorLog();

    const res = await propose({ title: "  ", body: "" });

    expect(await res.json()).toEqual({
      subjects: [],
      summary: "",
      engine: "none",
    });
    expect(log).toEqual([]);
  });

  it("takes a title up to 100 characters and a body up to 20000", async () => {
    engine("ready");

    const atLimits = { title: "x".repeat(100), body: "y".repeat(20_000) };
    expect((await propose(atLimits)).status).toBe(200);
    expect(
      (await propose({ ...atLimits, title: "x".repeat(101) })).status
    ).toBe(400);
    expect(
      (await propose({ ...atLimits, body: "y".repeat(20_001) })).status
    ).toBe(400);
  });

  it("allows 30 a minute per address, on a budget apart from /search", async () => {
    engine("ready");
    const ip = clientIp();
    const empty = { title: "", body: "" };

    for (let i = 0; i < 30; i++)
      expect((await propose(empty, { ip })).status).toBe(200);
    expect((await propose(empty, { ip })).status).toBe(429);

    const search = await app.request(
      "/search?q=sorting&collections=guides",
      { headers: { "CF-Connecting-IP": ip } },
      env
    );
    expect(search.status).toBe(200);
  });
});

describe("GET /search", () => {
  it("leaves the guides' embedding out of its answer", async () => {
    engine("ready", [[ghost]]);

    const res = await app.request(
      "/search?q=cards&collections=guides",
      { headers: { "CF-Connecting-IP": clientIp() } },
      env
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: {
        guides: expect.objectContaining({
          hits: [
            { document: { id: "guide-0", title: "Guide 0", tags: [ghost] } },
          ],
        }),
      },
    });
  });
});
