import { describe, expect, it } from "vitest";
import app from "../src/index";
import { admin, auth, env, jsonAuth, makeUser } from "./helpers";
import { grantRole } from "./factories/identity";
import { createPublishedGuide } from "./factories/guides";
import {
  addObjectiveNode,
  addObjectiveNodeOrder,
  createObjectiveRevision,
  createPublishedObjective,
} from "./factories/objectives";
import {
  createGuideReviewCase,
  createPanelMember,
  createReviewCase,
  createReviewPanel,
  createVerifier,
} from "./factories/reviews";
import { expectToMatchSpec } from "./openapi";

type DrawnEdge = {
  from_node_id: string;
  to_node_id: string;
  objective_only?: boolean;
};
type Snapshot = {
  nodes: Array<{
    id: string;
    guide_base_id: string | null;
    is_target: boolean;
  }>;
  drawn_edges: DrawnEdge[];
  raw_edges: Array<{ from_id: string; to_id: string }>;
  projected_edges: Array<{ from_id: string; to_id: string }>;
  orders: Array<{ target_node_id: string; node_id: string; position: number }>;
};

// A published objective holding guide A, and a curator to tend it.
async function objectiveWithAnchor() {
  const curator = await makeUser();
  await grantRole(curator.userId, "curator");
  const anchor = await createPublishedGuide({ title: "Anchor guide" });
  const { objective, revision } = await createPublishedObjective(
    curator.userId,
    anchor,
    { title: "Placement objective" }
  );
  const { data: node } = await admin
    .from("objective_revision_nodes")
    .select("id")
    .eq("revision_id", revision.id)
    .single()
    .throwOnError();
  return { curator, anchor, objective, revision, anchorNodeId: node.id };
}

async function objectiveWithTwoSuccessors() {
  const setup = await objectiveWithAnchor();
  const { anchorNodeId, anchor, revision } = setup;
  const [before, other] = await Promise.all([
    createPublishedGuide({ title: "Chosen successor" }),
    createPublishedGuide({ title: "Other successor" }),
  ]);
  const [b, c] = await Promise.all([
    addObjectiveNode(revision.id, before.base.id, before.guide.id, {
      is_target: true,
      target_position: 0,
      is_featured: true,
    }),
    addObjectiveNode(revision.id, other.base.id, other.guide.id, {
      is_target: true,
      target_position: 1,
    }),
  ]);
  await admin
    .from("objective_revision_nodes")
    .update({ is_target: false })
    .eq("id", anchorNodeId)
    .throwOnError();
  await admin
    .from("objective_revision_edges")
    .insert(
      [b.id, c.id].map((id) => ({
        revision_id: revision.id,
        from_node_id: anchorNodeId,
        to_node_id: id,
      }))
    )
    .throwOnError();
  await admin
    .from("guide_edges")
    .insert({
      from_guide_base_id: anchor.base.id,
      to_guide_base_id: before.base.id,
      edge_type: "prerequisite",
    })
    .throwOnError();
  await addObjectiveNodeOrder(revision.id, b.id, anchorNodeId, 0);
  await addObjectiveNodeOrder(revision.id, c.id, anchorNodeId, 0);

  return { ...setup, before, beforeNodeId: b.id, other };
}

function placementOf(
  slug: string,
  revisionId: string,
  afterNodeId: string | null
) {
  return { objectiveSlug: slug, revisionId, afterNodeId };
}

async function readPlacement(revisionId: string, token: string) {
  const res = await app.request(
    `/guide-revisions/${revisionId}`,
    auth(token),
    env
  );
  expect(res.status).toBe(200);
  await expectToMatchSpec(res, "GET", "/guide-revisions/{id}");
  const body = (await res.json()) as { objectivePlacement: unknown };
  return body.objectivePlacement;
}

async function snapshotOf(revisionId: string, token: string) {
  const res = await app.request(
    `/objective-revisions/${revisionId}`,
    auth(token),
    env
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { snapshot: Snapshot }).snapshot;
}

async function currentRevisionId(objectiveId: string) {
  const { data } = await admin
    .from("objectives")
    .select("current_revision_id")
    .eq("id", objectiveId)
    .single()
    .throwOnError();
  return data.current_revision_id;
}

async function globalEdges(fromBaseId: string, toBaseId: string) {
  const { data } = await admin
    .from("guide_edges")
    .select("id")
    .eq("from_guide_base_id", fromBaseId)
    .eq("to_guide_base_id", toBaseId)
    .throwOnError();
  return data.length;
}

// An approved guide whose revision proposes a place after the anchor.
async function approvedPlacement(
  setup: Awaited<ReturnType<typeof objectiveWithAnchor>>,
  afterNodeId: string | null = setup.anchorNodeId,
  beforeNodeId: string | null = null
) {
  const placed = await createPublishedGuide({ title: "Placed guide" });
  await admin
    .from("guide_revision_objective_placements")
    .insert({
      guide_revision_id: placed.revision.id,
      objective_revision_id: setup.revision.id,
      after_node_id: afterNodeId,
      before_node_id: beforeNodeId,
    })
    .throwOnError();
  return placed;
}

function accept(slug: string, guideRevisionId: string, token: string) {
  return app.request(
    `/objectives/${slug}/placements/${guideRevisionId}/accept`,
    { method: "POST", ...auth(token) },
    env
  );
}

describe("guide drafts carry an objective placement", () => {
  it("stores the placement on create, returns it on resume, and clears it with null", async () => {
    const { objective, revision, anchorNodeId, beforeNodeId } =
      await objectiveWithTwoSuccessors();
    const author = await makeUser();
    const placement = {
      ...placementOf(objective.slug!, revision.id, anchorNodeId),
      beforeNodeId,
    };

    const created = await app.request(
      "/guides",
      jsonAuth(author.token, "POST", { objectivePlacement: placement }),
      env
    );
    expect(created.status).toBe(201);
    const { revision_id } = (await created.json()) as { revision_id: string };

    expect(await readPlacement(revision_id, author.token)).toEqual(placement);
    expect(await currentRevisionId(objective.id)).toBe(revision.id);

    for (const invalid of [
      { ...placement, afterNodeId: beforeNodeId, beforeNodeId: anchorNodeId },
      { ...placement, afterNodeId: null },
      { ...placement, beforeNodeId: anchorNodeId },
      { ...placement, beforeNodeId: crypto.randomUUID() },
    ]) {
      const refused = await app.request(
        `/guide-revisions/${revision_id}`,
        jsonAuth(author.token, "PATCH", { objectivePlacement: invalid }),
        env
      );
      expect(refused.status).toBe(400);
    }
    expect(await readPlacement(revision_id, author.token)).toEqual(placement);

    const cleared = await app.request(
      `/guide-revisions/${revision_id}`,
      jsonAuth(author.token, "PATCH", { objectivePlacement: null }),
      env
    );
    expect(cleared.status).toBe(200);
    expect(await readPlacement(revision_id, author.token)).toBeNull();
  });

  it("lets a guide stay unplaced, and keeps a placement when a save omits it", async () => {
    const { objective, revision } = await objectiveWithAnchor();
    const author = await makeUser();

    const unplaced = await app.request(
      "/guides",
      jsonAuth(author.token, "POST", { title: "Unplaced" }),
      env
    );
    expect(unplaced.status).toBe(201);
    const { revision_id } = (await unplaced.json()) as { revision_id: string };
    expect(await readPlacement(revision_id, author.token)).toBeNull();

    const root = placementOf(objective.slug!, revision.id, null);
    await app.request(
      `/guide-revisions/${revision_id}`,
      jsonAuth(author.token, "PATCH", { objectivePlacement: root }),
      env
    );
    await app.request(
      `/guide-revisions/${revision_id}`,
      jsonAuth(author.token, "PATCH", { title: "Renamed" }),
      env
    );
    expect(await readPlacement(revision_id, author.token)).toEqual(root);
  });

  it("refuses an anchor that is not a guide of the current revision", async () => {
    const { objective, revision, anchorNodeId } = await objectiveWithAnchor();
    const author = await makeUser();

    const foreign = await objectiveWithAnchor();
    const wrongNode = await app.request(
      "/guides",
      jsonAuth(author.token, "POST", {
        objectivePlacement: placementOf(
          objective.slug!,
          revision.id,
          foreign.anchorNodeId
        ),
      }),
      env
    );
    expect(wrongNode.status).toBe(400);

    // The objective publishes past the revision the author looked at.
    const next = await createObjectiveRevision(objective.id, {
      status: "published",
      published_at: new Date().toISOString(),
    });
    await admin
      .from("objectives")
      .update({ current_revision_id: next.id })
      .eq("id", objective.id)
      .throwOnError();

    const stale = await app.request(
      "/guides",
      jsonAuth(author.token, "POST", {
        objectivePlacement: placementOf(
          objective.slug!,
          revision.id,
          anchorNodeId
        ),
      }),
      env
    );
    expect(stale.status).toBe(409);
  });

  it("carries the placement onto a draft forked from the revision", async () => {
    const setup = await objectiveWithTwoSuccessors();
    const placed = await approvedPlacement(
      setup,
      setup.anchorNodeId,
      setup.beforeNodeId
    );

    const { data: fork } = await admin
      .from("guide_revisions")
      .insert({
        guide_id: placed.guide.id,
        status: "draft",
        revised_from_revision_id: placed.revision.id,
      })
      .select("id")
      .single()
      .throwOnError();

    const { data } = await admin
      .from("guide_revision_objective_placements")
      .select("objective_revision_id, after_node_id, before_node_id, status")
      .eq("guide_revision_id", fork.id)
      .single()
      .throwOnError();
    expect(data).toEqual({
      objective_revision_id: setup.revision.id,
      after_node_id: setup.anchorNodeId,
      before_node_id: setup.beforeNodeId,
      status: "proposed",
    });
  });
});

describe("the review case shows the placement to the panel", () => {
  it("names both endpoints of the proposed insertion", async () => {
    const setup = await objectiveWithTwoSuccessors();
    const placed = await approvedPlacement(
      setup,
      setup.anchorNodeId,
      setup.beforeNodeId
    );
    await admin
      .from("guide_revisions")
      .update({ status: "submitted" })
      .eq("id", placed.revision.id)
      .throwOnError();
    const reviewCase = await createReviewCase(setup.curator.userId);
    await createGuideReviewCase(reviewCase.id, placed.revision.id);
    const panel = await createReviewPanel(reviewCase.id);
    const verifier = await createVerifier();
    await createPanelMember(panel.id, verifier.userId);

    const res = await app.request(
      `/reviews/cases/${reviewCase.id}`,
      auth(verifier.token),
      env
    );
    expect(res.status).toBe(200);
    await expectToMatchSpec(res, "GET", "/reviews/cases/{id}");
    const body = (await res.json()) as { objective_placement: unknown };

    expect(body.objective_placement).toEqual({
      guide_revision_id: placed.revision.id,
      status: "proposed",
      is_stale: false,
      objective: { slug: setup.objective.slug, title: "Placement objective" },
      objective_revision_id: setup.revision.id,
      after: {
        node_id: setup.anchorNodeId,
        slug: setup.anchor.base.slug,
        title: "Anchor guide",
      },
      before: {
        node_id: setup.beforeNodeId,
        slug: setup.before.base.slug,
        title: "Chosen successor",
      },
      applied_revision_id: null,
    });
  });
});

describe("a curator accepts a placement into the objective", () => {
  it("lists it for curators only", async () => {
    const setup = await objectiveWithAnchor();
    const placed = await approvedPlacement(setup);
    const stranger = await makeUser();

    const refused = await app.request(
      `/objectives/${setup.objective.slug}/placements`,
      auth(stranger.token),
      env
    );
    expect(refused.status).toBe(403);

    const res = await app.request(
      `/objectives/${setup.objective.slug}/placements`,
      auth(setup.curator.token),
      env
    );
    expect(res.status).toBe(200);
    await expectToMatchSpec(res, "GET", "/objectives/{slug}/placements");
    const { placements } = (await res.json()) as {
      placements: Array<{ guide_revision_id: string; guide: unknown }>;
    };
    expect(placements).toHaveLength(1);
    expect(placements[0].guide_revision_id).toBe(placed.revision.id);
    expect(placements[0].guide).toEqual({
      slug: placed.base.slug,
      title: "Placed guide",
    });
  });

  it("splices only the selected edge and does not resurrect it on republish", async () => {
    const setup = await objectiveWithTwoSuccessors();
    const { objective, revision, curator, anchor, before, other } = setup;
    const placed = await approvedPlacement(
      setup,
      setup.anchorNodeId,
      setup.beforeNodeId
    );
    const original = await snapshotOf(revision.id, curator.token);
    const originalPair = { from_id: anchor.base.id, to_id: before.base.id };
    expect(original.raw_edges).toContainEqual(originalPair);

    const { objective: sibling } = await createPublishedObjective(
      curator.userId,
      before
    );
    const siblingRevision = (await currentRevisionId(sibling.id))!;
    await addObjectiveNode(siblingRevision, anchor.base.id, anchor.guide.id);

    const pending = await app.request(
      `/objectives/${objective.slug}/placements`,
      auth(curator.token),
      env
    );
    expect(pending.status).toBe(200);
    expect(
      ((await pending.json()) as { placements: unknown[] }).placements
    ).toContainEqual(
      expect.objectContaining({
        before: {
          node_id: setup.beforeNodeId,
          slug: before.base.slug,
          title: "Chosen successor",
        },
      })
    );

    const accepted = await accept(
      objective.slug!,
      placed.revision.id,
      curator.token
    );
    expect(accepted.status).toBe(200);
    const { revision_id } = (await accepted.json()) as { revision_id: string };
    const expectedEdges = [
      [anchor.base.id, placed.base.id, true],
      [placed.base.id, before.base.id, true],
      [anchor.base.id, other.base.id, false],
    ];
    function expectSplice(snapshot: Snapshot) {
      const byNodeId = new Map(
        snapshot.nodes.map((n) => [n.id, n.guide_base_id])
      );
      expect(
        snapshot.drawn_edges
          .map((e) => [
            byNodeId.get(e.from_node_id),
            byNodeId.get(e.to_node_id),
            e.objective_only,
          ])
          .sort()
      ).toEqual([...expectedEdges].sort());
      expect(snapshot.raw_edges).not.toContainEqual(originalPair);
      expect(snapshot.projected_edges).not.toContainEqual(originalPair);
      expect(
        snapshot.nodes
          .filter((n) => n.is_target)
          .map((n) => n.guide_base_id)
          .sort()
      ).toEqual([before.base.id, other.base.id].sort());

      function orderFor(baseId: string) {
        return snapshot.orders
          .filter((o) => byNodeId.get(o.target_node_id) === baseId)
          .sort((a, b) => a.position - b.position)
          .map((o) => byNodeId.get(o.node_id));
      }

      expect(orderFor(before.base.id)).toEqual([
        anchor.base.id,
        placed.base.id,
      ]);
      expect(orderFor(other.base.id)).toEqual([anchor.base.id]);
    }

    const applied = await snapshotOf(revision_id, curator.token);
    expectSplice(applied);
    expect(await snapshotOf(revision.id, curator.token)).toEqual(original);
    expect(
      (await snapshotOf(siblingRevision, curator.token)).raw_edges
    ).toContainEqual(originalPair);

    const created = await app.request(
      `/objectives/${objective.slug}/revisions`,
      { method: "POST", ...auth(curator.token) },
      env
    );
    expect(created.status).toBe(201);
    const { revision_id: draft } = (await created.json()) as {
      revision_id: string;
    };
    const draftIdByOldId = new Map(
      applied.nodes.map((node) => [node.id, crypto.randomUUID()])
    );
    const saved = await app.request(
      `/objective-revisions/${draft}`,
      jsonAuth(curator.token, "PATCH", {
        graph: {
          nodes: applied.nodes.map((node) => ({
            id: draftIdByOldId.get(node.id)!,
            guide_base_id: node.guide_base_id!,
          })),
          edges: applied.drawn_edges.map(({ from_node_id, to_node_id }) => ({
            from_node_id: draftIdByOldId.get(from_node_id)!,
            to_node_id: draftIdByOldId.get(to_node_id)!,
          })),
        },
      }),
      env
    );
    expect(saved.status).toBe(200);
    const published = await app.request(
      `/objective-revisions/${draft}/publish`,
      { method: "POST", ...auth(curator.token) },
      env
    );
    expect(published.status).toBe(200);
    const republished = await snapshotOf(draft, curator.token);
    const byNode = new Map(
      republished.nodes.map((n) => [n.id, n.guide_base_id])
    );
    expect(
      republished.drawn_edges
        .map((e) => [
          byNode.get(e.from_node_id),
          byNode.get(e.to_node_id),
          e.objective_only,
        ])
        .sort()
    ).toEqual([...expectedEdges].sort());
    expect(republished.raw_edges).not.toContainEqual(originalPair);
    expect(republished.projected_edges).not.toContainEqual(originalPair);
    expect(await globalEdges(anchor.base.id, before.base.id)).toBe(1);
    expect(await globalEdges(anchor.base.id, placed.base.id)).toBe(0);
    expect(await globalEdges(placed.base.id, before.base.id)).toBe(0);
  });

  it("refuses an outdated draft and restores the original connection on explicit rollback", async () => {
    const setup = await objectiveWithTwoSuccessors();
    const { curator, objective, revision, anchor, before } = setup;
    async function rollback(live: string, source: string) {
      const res = await app.request(
        `/objective-revisions/${live}/rollback`,
        jsonAuth(curator.token, "POST", { revision_id: source }),
        env
      );
      expect(res.status).toBe(201);
      return ((await res.json()) as { revision_id: string }).revision_id;
    }
    const publish = (id: string) =>
      app.request(
        `/objective-revisions/${id}/publish`,
        { method: "POST", ...auth(curator.token) },
        env
      );
    const oldDraft = await rollback(revision.id, revision.id);
    const added = await approvedPlacement(
      setup,
      setup.anchorNodeId,
      setup.beforeNodeId
    );
    const accepted = await accept(
      objective.slug!,
      added.revision.id,
      curator.token
    );
    expect(accepted.status).toBe(200);
    const live = ((await accepted.json()) as { revision_id: string })
      .revision_id;
    expect((await publish(oldDraft)).status).toBe(409);
    expect(await currentRevisionId(objective.id)).toBe(live);

    const restored = await rollback(live, revision.id);
    expect((await publish(restored)).status).toBe(200);
    const snapshot = await snapshotOf(restored, curator.token);
    expect(snapshot.nodes.map((n) => n.guide_base_id)).not.toContain(
      added.base.id
    );
    expect(snapshot.projected_edges).toContainEqual({
      from_id: anchor.base.id,
      to_id: before.base.id,
    });
    expect(await globalEdges(anchor.base.id, added.base.id)).toBe(0);
    expect(await globalEdges(added.base.id, before.base.id)).toBe(0);
  });

  it("marks the proposal stale if its directed edge is missing at acceptance", async () => {
    const setup = await objectiveWithTwoSuccessors();
    const placed = await approvedPlacement(
      setup,
      setup.anchorNodeId,
      setup.beforeNodeId
    );
    await admin
      .from("objective_revision_edges")
      .delete()
      .eq("revision_id", setup.revision.id)
      .eq("from_node_id", setup.anchorNodeId)
      .eq("to_node_id", setup.beforeNodeId)
      .throwOnError();

    const refused = await accept(
      setup.objective.slug!,
      placed.revision.id,
      setup.curator.token
    );
    expect(refused.status).toBe(409);
    expect(await currentRevisionId(setup.objective.id)).toBe(setup.revision.id);
    expect(await globalEdges(setup.anchor.base.id, setup.before.base.id)).toBe(
      1
    );
    const { data } = await admin
      .from("guide_revision_objective_placements")
      .select("status, applied_revision_id")
      .eq("guide_revision_id", placed.revision.id)
      .single()
      .throwOnError();
    expect(data).toEqual({ status: "stale", applied_revision_id: null });
  });

  it("publishes a copy with the guide after its anchor and keeps the edge out of the prerequisite graph", async () => {
    const setup = await objectiveWithAnchor();
    const placed = await approvedPlacement(setup);

    const res = await accept(
      setup.objective.slug!,
      placed.revision.id,
      setup.curator.token
    );
    expect(res.status).toBe(200);
    await expectToMatchSpec(
      res,
      "POST",
      "/objectives/{slug}/placements/{guideRevisionId}/accept"
    );
    const { revision_id } = (await res.json()) as { revision_id: string };

    expect(await currentRevisionId(setup.objective.id)).toBe(revision_id);
    const { data: applied } = await admin
      .from("objective_revisions")
      .select("status, author_id, based_on_revision_id")
      .eq("id", revision_id)
      .single()
      .throwOnError();
    expect(applied).toEqual({
      status: "published",
      author_id: setup.curator.userId,
      based_on_revision_id: setup.revision.id,
    });

    const snapshot = await snapshotOf(revision_id, setup.curator.token);
    const byBase = new Map(snapshot.nodes.map((n) => [n.guide_base_id, n]));
    const anchorNode = byBase.get(setup.anchor.base.id)!;
    const placedNode = byBase.get(placed.base.id)!;
    expect(snapshot.drawn_edges).toEqual([
      {
        from_node_id: anchorNode.id,
        to_node_id: placedNode.id,
        objective_only: true,
      },
    ]);
    expect(placedNode.is_target).toBe(true);
    expect(anchorNode.is_target).toBe(false);
    expect(await globalEdges(setup.anchor.base.id, placed.base.id)).toBe(0);

    // The anchored revision is untouched.
    const before = await snapshotOf(setup.revision.id, setup.curator.token);
    expect(before.nodes).toHaveLength(1);
    expect(before.drawn_edges).toEqual([]);

    const again = await accept(
      setup.objective.slug!,
      placed.revision.id,
      setup.curator.token
    );
    expect(again.status).toBe(422);
  });

  it("adds an unanchored guide as its own root without any edge", async () => {
    const setup = await objectiveWithAnchor();
    const placed = await approvedPlacement(setup, null);

    const res = await accept(
      setup.objective.slug!,
      placed.revision.id,
      setup.curator.token
    );
    expect(res.status).toBe(200);
    const { revision_id } = (await res.json()) as { revision_id: string };

    const snapshot = await snapshotOf(revision_id, setup.curator.token);
    expect(snapshot.nodes.map((n) => n.guide_base_id).sort()).toEqual(
      [setup.anchor.base.id, placed.base.id].sort()
    );
    expect(snapshot.drawn_edges).toEqual([]);
    expect(snapshot.nodes.every((n) => n.is_target)).toBe(true);
  });

  it("marks a placement stale and leaves the objective alone once it has moved on", async () => {
    const setup = await objectiveWithAnchor();
    const placed = await approvedPlacement(setup);

    const next = await createObjectiveRevision(setup.objective.id, {
      status: "published",
      published_at: new Date().toISOString(),
    });
    await addObjectiveNode(
      next.id,
      setup.anchor.base.id,
      setup.anchor.guide.id,
      {
        is_target: true,
      }
    );
    await admin
      .from("objectives")
      .update({ current_revision_id: next.id })
      .eq("id", setup.objective.id)
      .throwOnError();

    const res = await accept(
      setup.objective.slug!,
      placed.revision.id,
      setup.curator.token
    );
    expect(res.status).toBe(409);

    expect(await currentRevisionId(setup.objective.id)).toBe(next.id);
    const { data } = await admin
      .from("guide_revision_objective_placements")
      .select("status, applied_revision_id")
      .eq("guide_revision_id", placed.revision.id)
      .single()
      .throwOnError();
    expect(data).toEqual({ status: "stale", applied_revision_id: null });
  });

  it("refuses a written proposal anchored on a request node", async () => {
    const setup = await objectiveWithAnchor();
    const { data: requestNode } = await admin
      .from("objective_revision_nodes")
      .insert({
        revision_id: setup.revision.id,
        title: "Missing guide",
        summary: "Not written yet",
      })
      .select("id")
      .single()
      .throwOnError();
    const placed = await approvedPlacement(setup, requestNode.id);

    const res = await accept(
      setup.objective.slug!,
      placed.revision.id,
      setup.curator.token
    );
    expect(res.status).toBe(422);
    expect(await currentRevisionId(setup.objective.id)).toBe(setup.revision.id);
  });

  it("refuses an objective that is no longer published", async () => {
    const setup = await objectiveWithAnchor();
    const placed = await approvedPlacement(setup);
    await admin
      .from("objectives")
      .update({ status: "archived" })
      .eq("id", setup.objective.id)
      .throwOnError();

    const res = await accept(
      setup.objective.slug!,
      placed.revision.id,
      setup.curator.token
    );
    expect(res.status).toBe(422);
    expect(await currentRevisionId(setup.objective.id)).toBe(setup.revision.id);
  });

  it("refuses a guide that has not been approved, and a non-curator", async () => {
    const setup = await objectiveWithAnchor();
    const placed = await approvedPlacement(setup);
    await admin
      .from("guide_revisions")
      .update({ approved_at: null })
      .eq("id", placed.revision.id)
      .throwOnError();

    const stranger = await makeUser();
    const notCurator = await accept(
      setup.objective.slug!,
      placed.revision.id,
      stranger.token
    );
    expect(notCurator.status).toBe(403);

    const unapproved = await accept(
      setup.objective.slug!,
      placed.revision.id,
      setup.curator.token
    );
    expect(unapproved.status).toBe(422);
    expect(await currentRevisionId(setup.objective.id)).toBe(setup.revision.id);
  });
});

describe("a later curator edit keeps the placed edge local", () => {
  async function acceptedObjective() {
    const setup = await objectiveWithAnchor();
    const placed = await approvedPlacement(setup);
    const res = await accept(
      setup.objective.slug!,
      placed.revision.id,
      setup.curator.token
    );
    expect(res.status).toBe(200);
    return { ...setup, placed };
  }

  async function resaveDraft(
    setup: Awaited<ReturnType<typeof acceptedObjective>>,
    edgeExtra: Partial<DrawnEdge>
  ) {
    const started = await app.request(
      `/objectives/${setup.objective.slug}/revisions`,
      { method: "POST", ...auth(setup.curator.token) },
      env
    );
    expect(started.status).toBe(201);
    const { revision_id } = (await started.json()) as { revision_id: string };

    const a = crypto.randomUUID();
    const n = crypto.randomUUID();
    const saved = await app.request(
      `/objective-revisions/${revision_id}`,
      jsonAuth(setup.curator.token, "PATCH", {
        graph: {
          nodes: [
            { id: a, guide_base_id: setup.anchor.base.id },
            { id: n, guide_base_id: setup.placed.base.id },
          ],
          edges: [{ from_node_id: a, to_node_id: n, ...edgeExtra }],
        },
      }),
      env
    );
    return { revision_id, saved };
  }

  it("keeps the mark through a resave that omits it, and publish writes no prerequisite", async () => {
    const setup = await acceptedObjective();
    const { revision_id, saved } = await resaveDraft(setup, {});
    expect(saved.status).toBe(200);

    const draft = await snapshotOf(revision_id, setup.curator.token);
    expect(draft.drawn_edges.map((e) => e.objective_only)).toEqual([true]);

    const published = await app.request(
      `/objective-revisions/${revision_id}/publish`,
      { method: "POST", ...auth(setup.curator.token) },
      env
    );
    expect(published.status).toBe(200);

    expect(await globalEdges(setup.anchor.base.id, setup.placed.base.id)).toBe(
      0
    );
    const live = await snapshotOf(revision_id, setup.curator.token);
    expect(live.drawn_edges.map((e) => e.objective_only)).toEqual([true]);
  });

  it("keeps the mark when a canvas sends false for the inherited pair", async () => {
    const setup = await acceptedObjective();
    const { revision_id, saved } = await resaveDraft(setup, {
      objective_only: false,
    });
    expect(saved.status).toBe(200);

    const draft = await snapshotOf(revision_id, setup.curator.token);
    expect(draft.drawn_edges.map((e) => e.objective_only)).toEqual([true]);
  });

  it("refuses an objective-only mark the published revision never gave", async () => {
    const setup = await objectiveWithAnchor();
    const other = await createPublishedGuide();
    const started = await app.request(
      `/objectives/${setup.objective.slug}/revisions`,
      { method: "POST", ...auth(setup.curator.token) },
      env
    );
    const { revision_id } = (await started.json()) as { revision_id: string };

    const a = crypto.randomUUID();
    const o = crypto.randomUUID();
    const graph = {
      nodes: [
        { id: a, guide_base_id: setup.anchor.base.id },
        { id: o, guide_base_id: other.base.id },
      ],
      edges: [{ from_node_id: a, to_node_id: o, objective_only: true }],
    };
    const forged = await app.request(
      `/objective-revisions/${revision_id}`,
      jsonAuth(setup.curator.token, "PATCH", { graph }),
      env
    );
    expect(forged.status).toBe(400);

    // The same pair drawn as an ordinary edge stays the prerequisite it
    // always was.
    const plain = await app.request(
      `/objective-revisions/${revision_id}`,
      jsonAuth(setup.curator.token, "PATCH", {
        graph: { ...graph, edges: [{ from_node_id: a, to_node_id: o }] },
      }),
      env
    );
    expect(plain.status).toBe(200);
    const published = await app.request(
      `/objective-revisions/${revision_id}/publish`,
      { method: "POST", ...auth(setup.curator.token) },
      env
    );
    expect(published.status).toBe(200);
    expect(await globalEdges(setup.anchor.base.id, other.base.id)).toBe(1);
  });
});
