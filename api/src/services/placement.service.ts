import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ObjectivePlacementInput,
  ObjectivePlacementView,
} from "@bluelearn/schemas";
import type { Database } from "../database.types";
import { ServiceError } from "../lib/service-error";
import { requireCurator } from "./objective-revision.service";

type DB = SupabaseClient<Database>;

type PlacementRow = Pick<
  Database["public"]["Tables"]["guide_revision_objective_placements"]["Row"],
  | "guide_revision_id"
  | "objective_revision_id"
  | "after_node_id"
  | "before_node_id"
  | "status"
  | "applied_revision_id"
>;

const PLACEMENT_COLS =
  "guide_revision_id, objective_revision_id, after_node_id, before_node_id, status, applied_revision_id";

// A placement is read against the objective as published now: an author can
// only anchor to the current revision, after one of its guides.
export async function checkPlacement(
  supabase: DB,
  placement: ObjectivePlacementInput
) {
  const { data: objective, error } = await supabase
    .from("objectives")
    .select("current_revision_id")
    .eq("slug", placement.objectiveSlug.toLowerCase())
    .eq("status", "published")
    .maybeSingle();

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load objective", 500);
  }
  if (!objective) throw new ServiceError("Objective not found", 404);

  if (objective.current_revision_id !== placement.revisionId) {
    throw new ServiceError(
      "The objective changed since this place was chosen; choose it again",
      409
    );
  }

  const { afterNodeId, beforeNodeId } = placement;

  if (beforeNodeId != null) {
    if (afterNodeId === null || afterNodeId === beforeNodeId) {
      throw new ServiceError(
        "Choose two different guides for an insertion",
        400
      );
    }

    const { data, error: edgeError } = await supabase
      .from("objective_revision_edges")
      .select(
        `from:objective_revision_nodes!objective_revision_edges_from_is_node(guide_base_id),
         to:objective_revision_nodes!objective_revision_edges_to_is_node(guide_base_id)`
      )
      .eq("revision_id", placement.revisionId)
      .eq("from_node_id", afterNodeId)
      .eq("to_node_id", beforeNodeId)
      .maybeSingle();

    if (edgeError) {
      console.error(edgeError);
      throw new ServiceError("Failed to load objective", 500);
    }
    if (!data?.from.guide_base_id || !data.to.guide_base_id) {
      throw new ServiceError(
        "Choose an existing connection between two guides",
        400
      );
    }

    return;
  }

  if (placement.afterNodeId === null) return;

  const { data: node, error: nodeError } = await supabase
    .from("objective_revision_nodes")
    .select("guide_base_id")
    .eq("id", placement.afterNodeId)
    .eq("revision_id", placement.revisionId)
    .maybeSingle();

  if (nodeError) {
    console.error(nodeError);
    throw new ServiceError("Failed to load objective", 500);
  }
  if (!node?.guide_base_id) {
    throw new ServiceError(
      "A guide can only follow a guide of the objective",
      400
    );
  }
}

// Replace the place a draft revision proposes. null clears it. Callers run
// checkPlacement first, before any other write of the same request.
export async function replaceRevisionPlacement(
  supabase: DB,
  revisionId: string,
  placement: ObjectivePlacementInput | null
) {
  const { error: delError } = await supabase
    .from("guide_revision_objective_placements")
    .delete()
    .eq("guide_revision_id", revisionId);

  if (delError) {
    console.error(delError);
    throw new ServiceError("Unable to update placement", 400);
  }

  if (!placement) return;

  const { error } = await supabase
    .from("guide_revision_objective_placements")
    .insert({
      guide_revision_id: revisionId,
      objective_revision_id: placement.revisionId,
      after_node_id: placement.afterNodeId,
      before_node_id: placement.beforeNodeId ?? null,
    });

  if (error) {
    console.error(error);
    throw new ServiceError("Unable to update placement", 400);
  }
}

// The placement as the contribute flow sent it, for resuming a draft.
export async function loadRevisionPlacement(
  supabase: DB,
  revisionId: string
): Promise<ObjectivePlacementInput | null> {
  const { data, error } = await supabase
    .from("guide_revision_objective_placements")
    .select(
      `objective_revision_id, after_node_id, before_node_id,
       revision:objective_revisions!guide_revision_objective_placements_objective_revision_id_fkey(
         objective:objectives!objective_revisions_objective_id_fkey(slug)
       )`
    )
    .eq("guide_revision_id", revisionId)
    .maybeSingle();

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load placement", 500);
  }
  const slug = data?.revision?.objective?.slug;
  if (!data || !slug) return null;

  return {
    objectiveSlug: slug,
    revisionId: data.objective_revision_id,
    afterNodeId: data.after_node_id,
    ...(data.before_node_id === null
      ? {}
      : { beforeNodeId: data.before_node_id }),
  };
}

async function buildPlacementViews(
  supabase: DB,
  rows: PlacementRow[]
): Promise<ObjectivePlacementView[]> {
  if (rows.length === 0) return [];

  const anchorIds = [...new Set(rows.map((r) => r.objective_revision_id))];
  const nodeIds = new Set<string>();
  for (const row of rows) {
    if (row.after_node_id !== null) nodeIds.add(row.after_node_id);
    if (row.before_node_id !== null) nodeIds.add(row.before_node_id);
  }

  const [anchors, guides, nodes] = await Promise.all([
    supabase
      .from("objective_revisions")
      .select(
        `id, title,
         objective:objectives!objective_revisions_objective_id_fkey(slug, current_revision_id)`
      )
      .in("id", anchorIds),
    supabase
      .from("guide_revisions")
      .select("id, guide:guides!guide_revisions_guide_id_fkey(guide_base_id)")
      .in(
        "id",
        rows.map((r) => r.guide_revision_id)
      ),
    nodeIds.size > 0
      ? supabase
          .from("objective_revision_nodes")
          .select(
            `id,
             guide:guides!learning_path_revision_nodes_variant_of_base(
               current:guide_revisions!guides_current_revision_id_fkey(title),
               base:guide_bases!guides_guide_base_id_fkey(slug)
             )`
          )
          .in("id", [...nodeIds])
      : null,
  ]);

  if (anchors.error || guides.error || nodes?.error) {
    console.error(anchors.error ?? guides.error ?? nodes?.error);
    throw new ServiceError("Failed to load placement", 500);
  }

  const baseByRevision = new Map(
    (guides.data ?? []).map((g) => [g.id, g.guide?.guide_base_id ?? null])
  );
  const bases = [...baseByRevision.values()].filter(
    (b): b is string => b !== null
  );

  // A guide already in the anchored revision cannot be placed into it again.
  const { data: present, error: presentError } =
    bases.length > 0
      ? await supabase
          .from("objective_revision_nodes")
          .select("revision_id, guide_base_id")
          .in("revision_id", anchorIds)
          .in("guide_base_id", bases)
      : { data: [], error: null };

  if (presentError) {
    console.error(presentError);
    throw new ServiceError("Failed to load placement", 500);
  }

  const held = new Set(
    (present ?? []).map((n) => `${n.revision_id}:${n.guide_base_id}`)
  );
  const anchorById = new Map((anchors.data ?? []).map((a) => [a.id, a]));
  const nodeById = new Map((nodes?.data ?? []).map((n) => [n.id, n]));
  const endpoint = (id: string) => {
    const node = nodeById.get(id);

    return {
      node_id: id,
      slug: node?.guide?.base?.slug ?? null,
      title: node?.guide?.current?.title ?? null,
    };
  };

  return rows.flatMap((row) => {
    const anchor = anchorById.get(row.objective_revision_id);
    if (!anchor?.objective?.slug) return [];

    const base = baseByRevision.get(row.guide_revision_id);

    return [
      {
        guide_revision_id: row.guide_revision_id,
        status: row.status,
        is_stale:
          anchor.objective.current_revision_id !== row.objective_revision_id ||
          (base != null && held.has(`${row.objective_revision_id}:${base}`)),
        objective: { slug: anchor.objective.slug, title: anchor.title },
        objective_revision_id: row.objective_revision_id,
        after: row.after_node_id === null ? null : endpoint(row.after_node_id),
        ...(row.before_node_id === null
          ? {}
          : { before: endpoint(row.before_node_id) }),
        applied_revision_id: row.applied_revision_id,
      },
    ];
  });
}

// The placement the panel weighs with the guide.
export async function loadPlacementView(supabase: DB, revisionId: string) {
  const { data, error } = await supabase
    .from("guide_revision_objective_placements")
    .select(PLACEMENT_COLS)
    .eq("guide_revision_id", revisionId)
    .maybeSingle();

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load placement", 500);
  }
  if (!data) return null;

  const [view] = await buildPlacementViews(supabase, [data]);
  return view ?? null;
}

async function resolveObjectiveId(supabase: DB, rawSlug: string) {
  const { data, error } = await supabase
    .from("objectives")
    .select("id")
    .eq("slug", rawSlug.toLowerCase())
    .maybeSingle();

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load objective", 500);
  }
  if (!data) throw new ServiceError("Objective not found", 404);
  return data.id;
}

// Placements of approved guides that wait for a curator of this objective.
export async function listPendingPlacements(
  supabase: DB,
  userId: string,
  rawSlug: string
) {
  await requireCurator(supabase, userId);
  const objectiveId = await resolveObjectiveId(supabase, rawSlug);

  const { data, error } = await supabase
    .from("guide_revision_objective_placements")
    .select(
      `${PLACEMENT_COLS},
       anchor:objective_revisions!guide_revision_objective_placements_objective_revision_id_fkey!inner(objective_id),
       revision:guide_revisions!guide_revision_objective_placements_guide_revision_id_fkey!inner(title, approved_at,
         guide:guides!guide_revisions_guide_id_fkey(base:guide_bases!guides_guide_base_id_fkey(slug))
       )`
    )
    .eq("status", "proposed")
    .eq("anchor.objective_id", objectiveId)
    .not("revision.approved_at", "is", null)
    .order("created_at");

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load placements", 500);
  }

  const rows = data ?? [];
  const views = await buildPlacementViews(supabase, rows);
  const guideByRevision = new Map(
    rows.map((r) => [
      r.guide_revision_id,
      {
        slug: r.revision.guide?.base?.slug ?? null,
        title: r.revision.title,
      },
    ])
  );

  return views.map((view) => ({
    ...view,
    guide: guideByRevision.get(view.guide_revision_id) ?? {
      slug: null,
      title: null,
    },
  }));
}

// A curator applies an approved guide's placement to the objective. The
// database copies the anchored revision into a new published one; a stale
// placement is marked and refused.
export async function acceptPlacement(
  supabase: DB,
  userId: string,
  rawSlug: string,
  guideRevisionId: string
) {
  await requireCurator(supabase, userId);
  const objectiveId = await resolveObjectiveId(supabase, rawSlug);

  const { data: placement, error: placementError } = await supabase
    .from("guide_revision_objective_placements")
    .select(
      "anchor:objective_revisions!guide_revision_objective_placements_objective_revision_id_fkey(objective_id)"
    )
    .eq("guide_revision_id", guideRevisionId)
    .maybeSingle();

  if (placementError) {
    console.error(placementError);
    throw new ServiceError("Failed to load placement", 500);
  }
  if (placement?.anchor?.objective_id !== objectiveId) {
    throw new ServiceError("Placement not found", 404);
  }

  const { data: status, error } = await supabase.rpc(
    "accept_objective_placement",
    { p_guide_revision_id: guideRevisionId }
  );

  if (error) {
    if (error.code === "42501") throw new ServiceError(error.message, 403);
    if (error.code === "P0002") throw new ServiceError(error.message, 404);
    if (error.code === "22023") throw new ServiceError(error.message, 422);
    console.error(error);
    throw new ServiceError("Unable to accept placement", 500);
  }

  if (status === "stale") {
    throw new ServiceError(
      "The objective changed since the guide chose its place; the placement is now stale",
      409
    );
  }

  const { data: applied, error: appliedError } = await supabase
    .from("guide_revision_objective_placements")
    .select("applied_revision_id")
    .eq("guide_revision_id", guideRevisionId)
    .single();

  if (appliedError || !applied.applied_revision_id) {
    console.error(appliedError);
    throw new ServiceError("Failed to load placement", 500);
  }

  return { status, revision_id: applied.applied_revision_id };
}
