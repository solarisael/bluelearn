-- The panel size for each verifier case type lives here, so an admin can change it
-- without a deploy and assemble_review_panel reads it for itself.
create table if not exists public.review_panel_settings (
  case_type public.case_type primary key,
  seat_count integer not null,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint review_panel_settings_case_type_check
    check (case_type in ('guide_publish', 'guide_edit')),
  -- An odd size means a panel can never tie.
  constraint review_panel_settings_seat_count_odd
    check (seat_count >= 1 and seat_count % 2 = 1)
);

insert into public.review_panel_settings (case_type, seat_count)
values ('guide_publish', 1), ('guide_edit', 1)
on conflict (case_type) do nothing;

drop trigger if exists review_panel_settings_touch_updated_at
  on public.review_panel_settings;
create trigger review_panel_settings_touch_updated_at
  before update on public.review_panel_settings
  for each row execute function public.touch_updated_at();

-- Only admins read or change the sizes. The rows are inserted above, so there is
-- no insert or delete policy.
alter table public.review_panel_settings enable row level security;

drop policy if exists "Admins can view review panel settings"
  on public.review_panel_settings;
create policy "Admins can view review panel settings"
  on public.review_panel_settings for select
  to authenticated
  using (public.has_role('admin'));

drop policy if exists "Admins can change review panel settings"
  on public.review_panel_settings;
create policy "Admins can change review panel settings"
  on public.review_panel_settings for update
  to authenticated
  using (public.has_role('admin'))
  with check (public.has_role('admin'));

drop function if exists public.assemble_review_panel(uuid, integer);

-- Same as 20260817120200_official_review_panels.sql for an official case. For the
-- verifier case types the size comes from review_panel_settings instead of the
-- caller, and a panel of one seat is allowed.
create or replace function public.assemble_review_panel(p_case_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.case_status;
  v_case_type public.case_type;
  v_created_by uuid;
  v_pool_size integer;
  v_target integer;
  v_panel_id uuid;
begin
  select status, case_type, created_by
    into v_status, v_case_type, v_created_by
    from public.review_cases
    where id = p_case_id
    for update;

  if not found then
    raise exception 'Review case not found' using errcode = 'no_data_found';
  end if;

  if v_status <> 'pending' then
    return null;
  end if;
  if exists (
    select 1 from public.review_panels
    where case_id = p_case_id and closed_at is null
  ) then
    return null;
  end if;

  if v_case_type in ('official_publish', 'official_edit') then
    select count(*)
      into v_pool_size
      from public.eligible_panel_admins(v_created_by);

    if v_pool_size < 2 then
      return null;
    end if;

    insert into public.review_panels (case_id, target_seat_count)
      values (p_case_id, v_pool_size)
      returning id into v_panel_id;

    insert into public.panel_members (panel_id, member_id)
    select v_panel_id, id
      from public.eligible_panel_admins(v_created_by);
  else
    select count(*)
      into v_pool_size
      from public.eligible_panel_verifiers(v_created_by);

    select seat_count
      into strict v_target
      from public.review_panel_settings
      where case_type = v_case_type;

    v_target := least(v_target, v_pool_size);
    if v_target % 2 = 0 then
      v_target := v_target - 1;
    end if;
    if v_target < 1 then
      return null;
    end if;

    insert into public.review_panels (case_id, target_seat_count)
      values (p_case_id, v_target)
      returning id into v_panel_id;

    insert into public.panel_members (panel_id, member_id)
    select v_panel_id, id
      from public.eligible_panel_verifiers(v_created_by)
      order by random()
      limit v_target;
  end if;

  update public.review_cases
    set status = 'in_review'
    where id = p_case_id;

  return v_panel_id;
end;
$$;

revoke execute on function public.assemble_review_panel(uuid) from public;
grant execute on function public.assemble_review_panel(uuid) to service_role;
