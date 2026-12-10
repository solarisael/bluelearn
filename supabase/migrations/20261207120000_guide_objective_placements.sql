-- A guide draft may propose one place in one objective: after a guide of the
-- objective's published revision, or on its own. The review panel sees it with
-- the guide. The objective changes only when a curator accepts it after the
-- guide is approved, and the edge that places it belongs to that objective
-- alone: publishing never copies it into the guide prerequisite graph.

alter table public.objective_revision_edges
  add column objective_only boolean not null default false;

comment on column public.objective_revision_edges.objective_only is 'Ordering inside this objective only. Publishing does not copy it into guide_edges.';

create type public.objective_placement_status as enum ('proposed', 'accepted', 'stale');

create table public.guide_revision_objective_placements (
  guide_revision_id uuid primary key references public.guide_revisions (id) on delete cascade,
  objective_revision_id uuid not null references public.objective_revisions (id) on delete cascade,
  after_node_id uuid,
  status public.objective_placement_status not null default 'proposed',
  applied_revision_id uuid references public.objective_revisions (id) on delete set null,
  resolved_by uuid references public.profiles (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  -- The anchor must be a node of the anchored revision. A null anchor skips
  -- this check and means the guide stands on its own.
  foreign key (after_node_id, objective_revision_id)
    references public.objective_revision_nodes (id, revision_id) on delete cascade
);

comment on table public.guide_revision_objective_placements is 'The objective place a guide revision proposes. A curator applies it to the objective after the guide is approved.';

create index guide_revision_objective_placements_objective_revision_idx
  on public.guide_revision_objective_placements (objective_revision_id);

alter table public.guide_revision_objective_placements enable row level security;

-- A placement is as visible as the revision that proposes it.
create policy "Guide revision placements follow their revision's visibility"
  on public.guide_revision_objective_placements for select
  using (
    exists (
      select 1 from public.guide_revisions r
      where r.id = guide_revision_objective_placements.guide_revision_id
    )
  );

-- Only accept_objective_placement settles a placement, so an author can only
-- write a proposal.
create policy "Authors can propose a placement on their draft revisions"
  on public.guide_revision_objective_placements for insert
  to authenticated
  with check (
    status = 'proposed'
    and applied_revision_id is null
    and resolved_by is null
    and resolved_at is null
    and exists (
      select 1 from public.guide_revisions r
      where r.id = guide_revision_objective_placements.guide_revision_id
        and r.author_id = (select auth.uid())
        and r.status = 'draft'
    )
  );

create policy "Authors can clear the placement on their draft revisions"
  on public.guide_revision_objective_placements for delete
  to authenticated
  using (
    exists (
      select 1 from public.guide_revisions r
      where r.id = guide_revision_objective_placements.guide_revision_id
        and r.author_id = (select auth.uid())
        and r.status = 'draft'
    )
  );

create policy "Active authors can insert revision placements"
  on public.guide_revision_objective_placements as restrictive for insert to authenticated
  with check ((select public.is_active_guide_author()));

create policy "Active authors can delete revision placements"
  on public.guide_revision_objective_placements as restrictive for delete to authenticated
  using ((select public.is_active_guide_author()));

-- A fork of a rejected revision keeps the place it proposed, as it keeps its
-- disclaimers.
create or replace function public.copy_revised_objective_placement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.guide_revision_objective_placements
    (guide_revision_id, objective_revision_id, after_node_id)
  select new.id, p.objective_revision_id, p.after_node_id
    from public.guide_revision_objective_placements p
    where p.guide_revision_id = new.revised_from_revision_id
  on conflict do nothing;

  return new;
end;
$$;

create trigger guide_revisions_copy_objective_placement
  after insert on public.guide_revisions
  for each row
  when (new.revised_from_revision_id is not null)
  execute function public.copy_revised_objective_placement();

-- A curator applies an approved guide's placement. The objective gets a new
-- published revision: a copy of the anchored one, plus the guide, plus one edge
-- from the anchor to the guide. Only the objective's own rows are written; the
-- global prerequisite graph is read, never changed. When the objective has
-- moved on since the anchored revision, or already holds the guide, the
-- placement is marked stale and the objective is left as it is.
create or replace function public.accept_objective_placement(p_guide_revision_id uuid)
returns public.objective_placement_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_anchor_revision_id uuid;
  v_after_node_id uuid;
  v_status public.objective_placement_status;
  v_objective_id uuid;
  v_approved_at timestamptz;
  v_base_id uuid;
  v_base_status public.node_status;
  v_canonical_guide_id uuid;
  v_objective_status public.node_status;
  v_current_revision_id uuid;
  v_new_revision_id uuid := gen_random_uuid();
  v_new_node_id uuid := gen_random_uuid();
  v_old_node_ids uuid[];
  v_new_node_ids uuid[];
begin
  if not public.has_role('curator') then
    raise exception 'Only curators can accept a placement'
      using errcode = 'insufficient_privilege';
  end if;

  select p.objective_revision_id, p.after_node_id, p.status, r.objective_id,
         gr.approved_at, g.guide_base_id, b.status, b.canonical_guide_id
    into v_anchor_revision_id, v_after_node_id, v_status, v_objective_id,
         v_approved_at, v_base_id, v_base_status, v_canonical_guide_id
    from public.guide_revision_objective_placements p
    join public.objective_revisions r on r.id = p.objective_revision_id
    join public.guide_revisions gr on gr.id = p.guide_revision_id
    join public.guides g on g.id = gr.guide_id
    join public.guide_bases b on b.id = g.guide_base_id
    where p.guide_revision_id = p_guide_revision_id
    for update of p;

  if not found then
    raise exception 'Placement not found' using errcode = 'no_data_found';
  end if;

  if v_status <> 'proposed' then
    raise exception 'This placement is already settled'
      using errcode = 'invalid_parameter_value';
  end if;

  -- The objective node holds the base's canonical guide, as a curator's
  -- canvas save stores it.
  if v_approved_at is null
    or v_base_status <> 'published'
    or v_canonical_guide_id is null
  then
    raise exception 'The guide must be approved before its placement'
      using errcode = 'invalid_parameter_value';
  end if;

  -- Lock the objective so no publish lands between this check and the copy.
  select status, current_revision_id
    into v_objective_status, v_current_revision_id
    from public.objectives
    where id = v_objective_id
    for update;

  if v_objective_status <> 'published' then
    raise exception 'Only a published objective takes a placement'
      using errcode = 'invalid_parameter_value';
  end if;

  if v_current_revision_id is distinct from v_anchor_revision_id
    or exists (
      select 1 from public.objective_revision_nodes
        where revision_id = v_anchor_revision_id
          and guide_base_id = v_base_id
    )
  then
    update public.guide_revision_objective_placements
      set status = 'stale',
          resolved_by = (select auth.uid()),
          resolved_at = now()
      where guide_revision_id = p_guide_revision_id;

    return 'stale';
  end if;

  if v_after_node_id is not null and not exists (
    select 1 from public.objective_revision_nodes
      where id = v_after_node_id
        and revision_id = v_anchor_revision_id
        and guide_base_id is not null
  ) then
    raise exception 'A guide can only follow a guide of the objective'
      using errcode = 'invalid_parameter_value';
  end if;

  insert into public.objective_revisions
    (id, objective_id, title, summary, change_summary, author_id, status,
     published_at, based_on_revision_id)
  select v_new_revision_id, objective_id, title, summary,
         'Added a reviewed guide', (select auth.uid()), 'published', now(),
         v_anchor_revision_id
    from public.objective_revisions
    where id = v_anchor_revision_id;

  insert into public.objective_revision_subjects
    (objective_revision_id, subject_id)
  select v_new_revision_id, subject_id
    from public.objective_revision_subjects
    where objective_revision_id = v_anchor_revision_id;

  -- Same copy as rollback_objective_revision: fresh node ids, mapped through
  -- the orders and edges.
  select array_agg(id), array_agg(gen_random_uuid())
    into v_old_node_ids, v_new_node_ids
    from public.objective_revision_nodes
    where revision_id = v_anchor_revision_id;

  insert into public.objective_revision_nodes
    (id, revision_id, guide_base_id, guide_id, request_id, title, summary,
     is_target, is_included, note, target_position, is_featured)
  select m.new_id, v_new_revision_id, n.guide_base_id, n.guide_id, n.request_id,
     n.title, n.summary, n.is_target, n.is_included, n.note, n.target_position,
     n.is_featured
    from unnest(v_old_node_ids, v_new_node_ids) as m (old_id, new_id)
    join public.objective_revision_nodes n on n.id = m.old_id;

  insert into public.objective_revision_node_orders
    (revision_id, target_node_id, node_id, position)
  select v_new_revision_id, t.new_id, n.new_id, o.position
    from public.objective_revision_node_orders o
    join unnest(v_old_node_ids, v_new_node_ids) as t (old_id, new_id)
      on t.old_id = o.target_node_id
    join unnest(v_old_node_ids, v_new_node_ids) as n (old_id, new_id)
      on n.old_id = o.node_id
    where o.revision_id = v_anchor_revision_id;

  insert into public.objective_revision_edges
    (revision_id, from_node_id, to_node_id, objective_only)
  select v_new_revision_id, f.new_id, t.new_id, e.objective_only
    from public.objective_revision_edges e
    join unnest(v_old_node_ids, v_new_node_ids) as f (old_id, new_id)
      on f.old_id = e.from_node_id
    join unnest(v_old_node_ids, v_new_node_ids) as t (old_id, new_id)
      on t.old_id = e.to_node_id
    where e.revision_id = v_anchor_revision_id;

  insert into public.objective_revision_nodes
    (id, revision_id, guide_base_id, guide_id)
    values (
      v_new_node_id,
      v_new_revision_id,
      v_base_id,
      v_canonical_guide_id
    );

  if v_after_node_id is not null then
    insert into public.objective_revision_edges
      (revision_id, from_node_id, to_node_id, objective_only)
    select v_new_revision_id, m.new_id, v_new_node_id, true
      from unnest(v_old_node_ids, v_new_node_ids) as m (old_id, new_id)
      where m.old_id = v_after_node_id;
  end if;

  -- The frozen projection publish stores, now over the new node too.
  insert into public.objective_revision_edges
    (revision_id, from_node_id, to_node_id)
  select v_new_revision_id, f.id, t.id
    from public.project_objective_edges(v_new_revision_id) e
    join public.objective_revision_nodes f
      on f.revision_id = v_new_revision_id
     and f.guide_base_id = e.from_guide_base_id
    join public.objective_revision_nodes t
      on t.revision_id = v_new_revision_id
     and t.guide_base_id = e.to_guide_base_id
    on conflict (revision_id, from_node_id, to_node_id) do nothing;

  -- Targets follow the graph, as the API derives them on a save: a node is a
  -- target when nothing in the objective leads on from it. A node that stops
  -- being one loses its position, feature and reading order with the flag.
  create temporary table placement_targets on commit drop as
  select n.id,
         not exists (
           select 1 from public.objective_revision_edges e
             where e.revision_id = v_new_revision_id
               and e.from_node_id = n.id
         )
         and not exists (
           select 1
             from public.guide_edges ge
             join public.objective_revision_nodes o
               on o.revision_id = v_new_revision_id
              and o.guide_base_id = ge.to_guide_base_id
             where n.guide_base_id is not null
               and ge.from_guide_base_id = n.guide_base_id
               and ge.edge_type = 'prerequisite'
               and not ge.is_suspended
         ) as is_target
    from public.objective_revision_nodes n
    where n.revision_id = v_new_revision_id;

  delete from public.objective_revision_node_orders o
    using public.objective_revision_nodes n, placement_targets t
    where o.revision_id = v_new_revision_id
      and o.target_node_id = n.id
      and n.revision_id = v_new_revision_id
      and t.id = n.id
      and n.is_target
      and not t.is_target;

  update public.objective_revision_nodes n
    set is_target = t.is_target,
        target_position = case when t.is_target then n.target_position end,
        is_featured = n.is_featured and t.is_target
    from placement_targets t
    where n.id = t.id
      and n.is_target is distinct from t.is_target;

  drop table placement_targets;

  update public.objectives
    set current_revision_id = v_new_revision_id
    where id = v_objective_id;

  update public.guide_revision_objective_placements
    set status = 'accepted',
        applied_revision_id = v_new_revision_id,
        resolved_by = (select auth.uid()),
        resolved_at = now()
    where guide_revision_id = p_guide_revision_id;

  return 'accepted';
end;
$$;

revoke execute on function public.accept_objective_placement(uuid) from public, anon;
grant execute on function public.accept_objective_placement(uuid) to authenticated;

-- Publish keeps copying drawn guide-to-guide edges into the prerequisite
-- graph, except the ones that belong to the objective alone. Patched in place
-- like 20261015120000, so the rest of the function stays as it is.
do $$
declare
  v_definition text;
  v_old_filter constant text := E'      and t.guide_base_id is not null\n    on conflict do nothing;';
  v_new_filter constant text := E'      and t.guide_base_id is not null\n      and not e.objective_only\n    on conflict do nothing;';
begin
  select pg_get_functiondef(
    'public.publish_objective_revision(uuid)'::regprocedure
  ) into v_definition;

  if position(v_old_filter in v_definition) = 0 then
    raise exception 'Expected publish edge copy was not found';
  end if;

  execute replace(v_definition, v_old_filter, v_new_filter);
end;
$$;

-- A rollback copies the source revision's edges with their objective-only mark.
do $$
declare
  v_definition text;
  v_old_copy constant text := E'    (revision_id, from_node_id, to_node_id)\n  select v_new_revision_id, f.new_id, t.new_id\n    from public.objective_revision_edges e';
  v_new_copy constant text := E'    (revision_id, from_node_id, to_node_id, objective_only)\n  select v_new_revision_id, f.new_id, t.new_id, e.objective_only\n    from public.objective_revision_edges e';
begin
  select pg_get_functiondef(
    'public.rollback_objective_revision(uuid, uuid)'::regprocedure
  ) into v_definition;

  if position(v_old_copy in v_definition) = 0 then
    raise exception 'Expected rollback edge copy was not found';
  end if;

  execute replace(v_definition, v_old_copy, v_new_copy);
end;
$$;
