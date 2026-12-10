alter table public.guide_revision_objective_placements
  add column before_node_id uuid,
  add constraint guide_revision_objective_placements_before_node_fkey
    foreign key (before_node_id, objective_revision_id)
    references public.objective_revision_nodes (id, revision_id) on delete cascade,
  add check (before_node_id is null or (after_node_id is not null and after_node_id <> before_node_id));

alter table public.objective_revisions
  add column graph_source_revision_id uuid references public.objective_revisions (id) on delete set null;

-- Retain the removed pair by guide base, since node ids change between revisions.
create table public.objective_revision_edge_suppressions (
  revision_id uuid not null references public.objective_revisions (id) on delete cascade,
  from_guide_base_id uuid not null,
  to_guide_base_id uuid not null,
  primary key (revision_id, from_guide_base_id, to_guide_base_id)
);

alter table public.objective_revision_edge_suppressions enable row level security;

create policy "Objective edge suppressions follow revision visibility"
  on public.objective_revision_edge_suppressions for select
  using (exists (
    select 1 from public.objective_revisions r
    where r.id = objective_revision_edge_suppressions.revision_id
  ));

create function public.reject_suppressed_objective_edge()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.objective_revision_edge_suppressions s
    join public.objective_revision_nodes f on f.guide_base_id = s.from_guide_base_id
      and f.revision_id = s.revision_id
    join public.objective_revision_nodes t on t.guide_base_id = s.to_guide_base_id
      and t.revision_id = s.revision_id
    where s.revision_id = new.revision_id
      and f.id = new.from_node_id
      and t.id = new.to_node_id
  ) then
    raise exception 'This objective connection has been replaced by an insertion'
      using errcode = 'invalid_parameter_value';
  end if;

  return new;
end;
$$;

revoke execute on function public.reject_suppressed_objective_edge() from public, anon, authenticated;

create trigger objective_revision_edges_reject_suppressed
  before insert or update on public.objective_revision_edges
  for each row execute function public.reject_suppressed_objective_edge();

create index guide_revision_objective_placements_before_node_idx
  on public.guide_revision_objective_placements (before_node_id, objective_revision_id);

create index objective_revisions_graph_source_revision_idx
  on public.objective_revisions (graph_source_revision_id);

create function public.copy_objective_edge_suppressions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.objective_revision_edge_suppressions
    (revision_id, from_guide_base_id, to_guide_base_id)
  select new.id, s.from_guide_base_id, s.to_guide_base_id
    from public.objective_revision_edge_suppressions s
    join public.objective_revisions r on r.id = s.revision_id
    where s.revision_id = coalesce(new.graph_source_revision_id, new.based_on_revision_id)
      and r.objective_id = new.objective_id
      and r.status = 'published';

  return new;
end;
$$;

revoke execute on function public.copy_objective_edge_suppressions() from public, anon, authenticated;

create trigger objective_revisions_copy_edge_suppressions
  after insert on public.objective_revisions
  for each row
  when (new.based_on_revision_id is not null or new.graph_source_revision_id is not null)
  execute function public.copy_objective_edge_suppressions();

-- A draft publish and an accepted placement must serialize before either
-- can move the objective off the revision both were based on.
create function public.check_objective_publish_anchor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current_revision_id uuid;
begin
  select current_revision_id into v_current_revision_id
    from public.objectives
    where id = new.objective_id
    for update;

  if new.based_on_revision_id is distinct from v_current_revision_id then
    raise exception 'A newer revision was published; review it before publishing'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;

revoke execute on function public.check_objective_publish_anchor() from public, anon, authenticated;

create trigger objective_revisions_check_publish_anchor
  before update of status on public.objective_revisions
  for each row
  when (old.status = 'draft' and new.status = 'published' and new.based_on_revision_id is not null)
  execute function public.check_objective_publish_anchor();

-- Request nodes have no guide base. A NULL in this set stops NOT IN recursion.
create or replace function public.project_objective_edges(p_revision_id uuid)
returns table (from_guide_base_id uuid, to_guide_base_id uuid)
language sql
security invoker
set search_path = ''
stable
as $$
  with recursive
  included as (
    select guide_base_id
    from public.objective_revision_nodes
    where revision_id = p_revision_id
      and guide_base_id is not null
  ),
  walk as (
    select n.guide_base_id as anchor, e.from_guide_base_id as cur
    from included n
    join public.guide_edges e
      on e.to_guide_base_id = n.guide_base_id
     and e.edge_type = 'prerequisite'
     and not e.is_suspended
    union
    select w.anchor, e.from_guide_base_id
    from walk w
    join public.guide_edges e
      on e.to_guide_base_id = w.cur
     and e.edge_type = 'prerequisite'
     and not e.is_suspended
    where w.cur not in (select guide_base_id from included)
  )
  select distinct cur as from_guide_base_id, anchor as to_guide_base_id
  from walk
  where cur in (select guide_base_id from included)
    and not exists (
      select 1 from public.objective_revision_edge_suppressions s
      where s.revision_id = p_revision_id
        and s.from_guide_base_id = walk.cur
        and s.to_guide_base_id = walk.anchor
    );
$$;

create or replace function public.rollback_objective_revision(
  p_revision_id uuid,
  p_source_revision_id uuid
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_objective_id uuid;
  v_title text;
  v_summary text;
  v_created_at timestamptz;
  v_current_revision_id uuid;
  v_new_revision_id uuid := gen_random_uuid();
  v_old_node_ids uuid[];
  v_new_node_ids uuid[];
begin
  -- RLS hides revisions the caller may not read, so an unseen one reads as
  -- missing.
  select objective_id into v_objective_id
    from public.objective_revisions
    where id = p_revision_id;

  if not found then
    raise exception 'Revision not found' using errcode = 'no_data_found';
  end if;

  select title, summary, created_at
    into v_title, v_summary, v_created_at
    from public.objective_revisions
    where id = p_source_revision_id
      and objective_id = v_objective_id;

  if not found then
    raise exception 'Revision not found for this objective'
      using errcode = 'no_data_found';
  end if;

  select current_revision_id into v_current_revision_id
    from public.objectives
    where id = v_objective_id;

  insert into public.objective_revisions
    (id, objective_id, title, summary, change_summary, author_id, status,
     based_on_revision_id, graph_source_revision_id)
    values (
      v_new_revision_id,
      v_objective_id,
      v_title,
      v_summary,
      'Rolled back to revision from ' || to_char(v_created_at, 'YYYY-MM-DD'),
      auth.uid(),
      'draft',
      v_current_revision_id,
      p_source_revision_id
    );

  select array_agg(id), array_agg(gen_random_uuid())
    into v_old_node_ids, v_new_node_ids
    from public.objective_revision_nodes
    where revision_id = p_source_revision_id;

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
    where o.revision_id = p_source_revision_id;

  insert into public.objective_revision_edges
    (revision_id, from_node_id, to_node_id, objective_only)
  select v_new_revision_id, f.new_id, t.new_id, e.objective_only
    from public.objective_revision_edges e
    join unnest(v_old_node_ids, v_new_node_ids) as f (old_id, new_id)
      on f.old_id = e.from_node_id
    join unnest(v_old_node_ids, v_new_node_ids) as t (old_id, new_id)
      on t.old_id = e.to_node_id
    where e.revision_id = p_source_revision_id;

  -- Return the draft revision id so the client routes straight to its editor.
  return v_new_revision_id;
end;
$$;

create or replace function public.copy_revised_objective_placement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.guide_revision_objective_placements
    (guide_revision_id, objective_revision_id, after_node_id, before_node_id)
  select new.id, p.objective_revision_id, p.after_node_id, p.before_node_id
    from public.guide_revision_objective_placements p
    where p.guide_revision_id = new.revised_from_revision_id
  on conflict do nothing;

  return new;
end;
$$;
create or replace function public.accept_objective_placement(p_guide_revision_id uuid)
returns public.objective_placement_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_anchor_revision_id uuid;
  v_after_node_id uuid;
  v_before_node_id uuid;
  v_after_base_id uuid;
  v_before_base_id uuid;
  v_new_before_node_id uuid;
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

  select p.objective_revision_id, p.after_node_id, p.before_node_id, p.status, r.objective_id,
         gr.approved_at, g.guide_base_id, b.status, b.canonical_guide_id
    into v_anchor_revision_id, v_after_node_id, v_before_node_id, v_status, v_objective_id,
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

  if v_before_node_id is not null then
    select f.guide_base_id, t.guide_base_id
      into v_after_base_id, v_before_base_id
      from public.objective_revision_edges e
      join public.objective_revision_nodes f on f.id = e.from_node_id
      join public.objective_revision_nodes t on t.id = e.to_node_id
      where e.revision_id = v_anchor_revision_id
        and e.from_node_id = v_after_node_id
        and e.to_node_id = v_before_node_id
        and f.guide_base_id is not null
        and t.guide_base_id is not null;

    if not found then
      update public.guide_revision_objective_placements
        set status = 'stale',
            resolved_by = (select auth.uid()),
            resolved_at = now()
        where guide_revision_id = p_guide_revision_id;

      return 'stale';
    end if;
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

  insert into public.objective_revision_nodes
    (id, revision_id, guide_base_id, guide_id)
    values (
      v_new_node_id,
      v_new_revision_id,
      v_base_id,
      v_canonical_guide_id
    );
  -- The target is implicitly the final step, even when it has no order row.
  with sequence as (
    select target_node_id, node_id, position,
           lead(node_id, 1, target_node_id) over (
             partition by target_node_id order by position
           ) as next_node_id
      from public.objective_revision_node_orders
      where revision_id = v_anchor_revision_id
        and v_before_node_id is not null
        and node_id <> target_node_id
  ), insertion as (
    select target_node_id, position
      from sequence
      where node_id = v_after_node_id
        and next_node_id = v_before_node_id
  ), node_map as (
    select * from unnest(v_old_node_ids, v_new_node_ids) as m (old_id, new_id)
  )
  insert into public.objective_revision_node_orders
    (revision_id, target_node_id, node_id, position)
  select v_new_revision_id, t.new_id, n.new_id,
         o.position + case when o.position > i.position then 1 else 0 end
    from public.objective_revision_node_orders o
    join node_map t on t.old_id = o.target_node_id
    join node_map n on n.old_id = o.node_id
    left join insertion i on i.target_node_id = o.target_node_id
    where o.revision_id = v_anchor_revision_id
  union all
  select v_new_revision_id, t.new_id, v_new_node_id, i.position + 1
    from insertion i
    join node_map t on t.old_id = i.target_node_id;

  insert into public.objective_revision_edges
    (revision_id, from_node_id, to_node_id, objective_only)
  select v_new_revision_id, f.new_id, t.new_id, e.objective_only
    from public.objective_revision_edges e
    join unnest(v_old_node_ids, v_new_node_ids) as f (old_id, new_id)
      on f.old_id = e.from_node_id
    join unnest(v_old_node_ids, v_new_node_ids) as t (old_id, new_id)
      on t.old_id = e.to_node_id
    where e.revision_id = v_anchor_revision_id
      and (v_before_node_id is null
        or (e.from_node_id, e.to_node_id) <> (v_after_node_id, v_before_node_id));

  if v_after_node_id is not null then
    insert into public.objective_revision_edges
      (revision_id, from_node_id, to_node_id, objective_only)
    select v_new_revision_id, m.new_id, v_new_node_id, true
      from unnest(v_old_node_ids, v_new_node_ids) as m (old_id, new_id)
      where m.old_id = v_after_node_id;
  end if;

  if v_before_node_id is not null then
    v_new_before_node_id := v_new_node_ids[array_position(v_old_node_ids, v_before_node_id)];

    insert into public.objective_revision_edges
      (revision_id, from_node_id, to_node_id, objective_only)
    values (v_new_revision_id, v_new_node_id, v_new_before_node_id, true);

    insert into public.objective_revision_edge_suppressions
      (revision_id, from_guide_base_id, to_guide_base_id)
    values (v_new_revision_id, v_after_base_id, v_before_base_id);
  end if;

  if v_before_node_id is null then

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
  end if;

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
