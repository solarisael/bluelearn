// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Walkthrough } from "@bluelearn/schemas";
import type { AtlasObjective } from "@/lib/placementAtlas/placementAtlas";
import { usePlacementAtlas } from "@/lib/placementAtlas/usePlacementAtlas";

vi.mock("@/lib/api/apiClient", async () => {
  const { hc } = await import("hono/client");
  return {
    client: hc("https://bluelearn.test", {
      fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
    }),
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function guide(baseId: string, target = false, featured = false) {
  return {
    id: `node-${baseId}`,
    guide_base_id: baseId,
    guide_id: `variant-${baseId}`,
    slug: baseId,
    title: baseId,
    summary: null,
    request_id: null,
    is_target: target,
    is_included: true,
    is_featured: featured,
    target_position: null,
    note: null,
  };
}

function objective(
  id: string,
  ...nodes: AtlasObjective["snapshot"]["nodes"]
): AtlasObjective {
  return { id, snapshot: { nodes, drawn_edges: [], orders: [] } };
}

function walkthrough(...ids: Array<string>) {
  const graph: Walkthrough = {
    nodes: ids.map((id, level) => ({
      id,
      slug: id,
      title: id,
      level,
      summary: null,
      duration_minutes: 1,
      tags: [],
    })),
    edges: ids
      .slice(1)
      .map((id, index) => ({ from_id: ids[index], to_id: id })),
  };

  return Response.json(graph);
}

function interceptWalkthroughs() {
  const requests: Array<{
    url: URL;
    signal: AbortSignal | null | undefined;
    respond: (response: Response) => void;
  }> = [];
  vi.stubGlobal(
    "fetch",
    (input: string, init?: RequestInit) =>
      new Promise<Response>((respond) => {
        requests.push({ url: new URL(input), signal: init?.signal, respond });
      })
  );

  return requests;
}

const titles = (value: ReturnType<typeof usePlacementAtlas>) =>
  value.atlas.walkthrough.nodes.map((node) => node.title);

describe("placement walkthrough context", () => {
  it("uses the featured guide of a named objective, sharing its full walkthrough across objectives", async () => {
    const requests = interceptWalkthroughs();
    const named = objective(
      "named",
      guide("ordinary", true),
      guide("shared", true, true)
    );
    const matched = objective("matched", guide("shared"));
    const matches = new Map([[matched.id, ["shared"]]]);
    const { result, rerender } = renderHook(
      ({ graphs }: { graphs: Array<AtlasObjective> }) =>
        usePlacementAtlas(graphs, matches),
      { initialProps: { graphs: [named, matched] } }
    );

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].url.pathname).toBe("/guides/shared/walkthrough");
    expect(requests[0].url.searchParams.has("followUpDepth")).toBe(false);

    await act(async () => {
      requests[0].respond(walkthrough("shared", "one", "two", "three"));
    });
    rerender({ graphs: [matched, named] });

    expect(titles(result.current)).toContain("three");
    expect(result.current.pending).toBe(false);
    expect(requests).toHaveLength(1);
  });

  it("cancels obsolete reads, keeps a shared read, and isolates the current failure", async () => {
    const requests = interceptWalkthroughs();
    const shared = objective("always", guide("shared"));
    const stale = objective("previous", guide("obsolete"));
    const current = objective("current", guide("broken"));
    const emptyMatches = new Map();
    const { result, rerender } = renderHook(
      ({ graphs }: { graphs: Array<AtlasObjective> }) =>
        usePlacementAtlas(graphs, emptyMatches),
      { initialProps: { graphs: [shared, stale] } }
    );

    await waitFor(() => expect(requests).toHaveLength(2));
    rerender({ graphs: [shared, current] });
    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[0].signal?.aborted).toBe(false);
    expect(requests[1].signal?.aborted).toBe(true);

    await act(async () => {
      requests[0].respond(walkthrough("shared", "visible context"));
      requests[2].respond(
        Response.json({ error: "Unavailable" }, { status: 503 })
      );
    });
    expect(result.current.failed).toBe(true);
    expect(result.current.pending).toBe(false);
    expect(titles(result.current)).toEqual(
      expect.arrayContaining(["broken", "visible context"])
    );

    rerender({ graphs: [shared, stale] });
    await waitFor(() => expect(requests).toHaveLength(4));
    await act(async () => {
      requests[1].respond(walkthrough("obsolete", "stale context"));
    });
    expect(titles(result.current)).toContain("visible context");
    expect(titles(result.current)).not.toContain("stale context");
    expect(result.current.failed).toBe(false);
    expect(result.current.pending).toBe(true);
  });
});
