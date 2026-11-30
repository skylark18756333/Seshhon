-- 0058_stop_times: the planner (Sarah, 2026-11-30). An optional rough time for each crawl stop, putting the stops in any
-- order in one go (hold and drag), picking the place yourself instead of a vote, and moving a planned sesh to a new
-- time. Only the person who made the sesh can do these, as with crawl_move and lock_sesh.
-- Times live on crawl_stops, so they are deleted with the sesh like everything else on the Sesh Map.
alter table public.crawl_stops add column if not exists at timestamptz;

create or replace function public.sesh_crawl(p_sesh uuid) returns jsonb
language sql stable security definer set search_path = public as $f$
  select coalesce(jsonb_agg(jsonb_build_object('venue_id', c.venue_id, 'position', c.position, 'done', c.done, 'mine', c.added_by = auth.uid(), 'at', c.at) order by c.position), '[]'::jsonb)
  from public.crawl_stops c
  where c.sesh_id = p_sesh and auth.uid() is not null and public.is_sesh_member(p_sesh, auth.uid()) and public.sesh_is_live(p_sesh);
$f$;

create or replace function public.crawl_set_time(p_sesh uuid, p_venue uuid, p_at timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $f$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if public.sesh_creator(p_sesh) is distinct from auth.uid() or not public.sesh_is_live(p_sesh) then raise exception 'Only the person who made the plan can set the times.'; end if;
  update public.crawl_stops set at = p_at where sesh_id = p_sesh and venue_id = p_venue;
  if not found then raise exception 'That stop is no longer on the plan.'; end if;
  return public.sesh_crawl(p_sesh);
end;
$f$;

create or replace function public.crawl_set_order(p_sesh uuid, p_venues uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $f$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if public.sesh_creator(p_sesh) is distinct from auth.uid() or not public.sesh_is_live(p_sesh) then raise exception 'Only the person who made the plan can change the order.'; end if;
  update public.crawl_stops c set position = o.n from unnest(p_venues) with ordinality as o(v, n) where c.sesh_id = p_sesh and c.venue_id = o.v;
  perform private.renumber_crawl(p_sesh);
  return public.sesh_crawl(p_sesh);
end;
$f$;

-- Pick the place yourself (null: back to a vote). Works on a planned sesh and a live one.
create or replace function public.set_sesh_venue(p_sesh uuid, p_venue uuid) returns jsonb
language plpgsql security definer set search_path = public as $f$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if public.sesh_creator(p_sesh) is distinct from auth.uid() or not public.sesh_is_live(p_sesh) then raise exception 'Only the person who made the plan can pick the place.'; end if;
  if p_venue is not null and not exists (select 1 from public.venues where id = p_venue) then raise exception 'That venue is no longer listed.'; end if;
  update public.seshes set locked_venue = p_venue where id = p_sesh;
  return jsonb_build_object('ok', true);
end;
$f$;

-- Move a planned sesh (one that hasn't started) to a new time. seshes.created_at holds the start (0025).
create or replace function public.set_sesh_time(p_sesh uuid, p_at timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $f$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if not exists (select 1 from public.seshes where id = p_sesh and creator = auth.uid() and ended_at is null and created_at > now()) then raise exception 'Only a plan you made that has not started can be moved.'; end if;
  if p_at is null or p_at < now() + interval '5 minutes' then raise exception 'Pick a time later than now.'; end if;
  if p_at > now() + interval '366 days' then raise exception 'You can plan up to a year ahead.'; end if;
  update public.seshes set created_at = p_at where id = p_sesh;
  return jsonb_build_object('ok', true);
end;
$f$;

revoke all on function public.set_sesh_venue(uuid, uuid), public.set_sesh_time(uuid, timestamptz) from public, anon;
grant execute on function public.set_sesh_venue(uuid, uuid), public.set_sesh_time(uuid, timestamptz) to authenticated;
revoke all on function public.crawl_set_time(uuid, uuid, timestamptz), public.crawl_set_order(uuid, uuid[]) from public, anon;
grant execute on function public.crawl_set_time(uuid, uuid, timestamptz), public.crawl_set_order(uuid, uuid[]) to authenticated;
insert into private.migration_log (file) values ('0058_stop_times');
