-- 0099: more than one catch-up in a day or night (Sarah, 2026-12-17). Until now you could only have one catch-up of your
-- own going: "Start a catch-up" reused it, and starting a private or planned one said "You already have a sesh going".
-- Now you can have up to 5 of your own live at once (coffee in the arvo, dinner, then a club later), plus up to 20
-- planned (was 5). Joining friends' catch-ups was never limited. Same bodies as 0025/0033/0043 otherwise.
-- start_sesh still hands back one you started in the last 2 minutes, so a double tap doesn't make two.
-- Needs 0025, 0033, 0043. Safe to run more than once.

create or replace function public.start_sesh() returns public.seshes
language plpgsql security definer set search_path = public as $f$
declare
  me uuid := auth.uid();
  s public.seshes;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not exists (select 1 from public.statuses where user_id = me and colour = 'on' and expires_at > now()) then
    raise exception 'You need to be On to start a catch-up.';
  end if;
  select * into s from public.seshes
  where creator = me and ended_at is null and created_at <= now() and created_at > now() - interval '2 minutes'
  order by created_at desc limit 1;
  if found then
    insert into public.sesh_members (sesh_id, user_id) values (s.id, me) on conflict do nothing;
    return s;
  end if;
  if (select count(*) from public.seshes where creator = me and ended_at is null
      and created_at <= now() and created_at > now() - interval '8 hours') >= 5 then
    raise exception 'You already have 5 catch-ups going. End one first.';
  end if;
  insert into public.seshes (creator) values (me) returning * into s;
  insert into public.sesh_members (sesh_id, user_id) values (s.id, me);
  return s;
end;
$f$;

create or replace function public.start_private_sesh(p_friends uuid[]) returns public.seshes
language plpgsql security definer set search_path = public, private as $f$
declare
  me uuid := auth.uid();
  s public.seshes;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not exists (select 1 from public.statuses where user_id = me and colour = 'on' and expires_at > now()) then
    raise exception 'You need to be On to start a catch-up.';
  end if;
  if (select count(*) from public.seshes where creator = me and ended_at is null
      and created_at <= now() and created_at > now() - interval '8 hours') >= 5 then
    raise exception 'You already have 5 catch-ups going. End one first.';
  end if;
  if coalesce(array_length(p_friends, 1), 0) = 0 then raise exception 'Pick at least one friend.'; end if;
  if coalesce(array_length(p_friends, 1), 0) > 50 then raise exception 'Pick up to 50 friends.'; end if;
  insert into public.seshes (creator, private) values (me, true) returning * into s;
  insert into public.sesh_members (sesh_id, user_id) values (s.id, me);
  if private.invite_friends(s.id, p_friends) = 0 then raise exception 'Pick at least one friend.'; end if;
  return s;
end;
$f$;
revoke all on function public.start_sesh(), public.start_private_sesh(uuid[]) from public, anon, authenticated;
grant execute on function public.start_sesh(), public.start_private_sesh(uuid[]) to authenticated;

create or replace function public.start_planned_sesh(p_sesh uuid) returns public.seshes
language plpgsql security definer set search_path = public as $f$
declare
  me uuid := auth.uid();
  s public.seshes;
begin
  if not exists (select 1 from public.seshes where id = p_sesh and creator = me and ended_at is null and created_at > now()) then
    raise exception 'Only the person who planned the catch-up can start it early.';
  end if;
  if not exists (select 1 from public.statuses where user_id = me and colour = 'on' and expires_at > now()) then
    raise exception 'Go green to start it now.';
  end if;
  if (select count(*) from public.seshes where creator = me and ended_at is null
      and created_at <= now() and created_at > now() - interval '8 hours') >= 5 then
    raise exception 'You already have 5 catch-ups going. End one first.';
  end if;
  update public.seshes set created_at = now() where id = p_sesh returning * into s;
  return s;
end;
$f$;
revoke all on function public.start_planned_sesh(uuid) from public, anon, authenticated;
grant execute on function public.start_planned_sesh(uuid) to authenticated;

create or replace function public.plan_sesh(p_at timestamptz, p_friends uuid[] default null) returns public.seshes
language plpgsql security definer set search_path = public, private as $f$
declare
  me uuid := auth.uid();
  picked boolean := coalesce(array_length(p_friends, 1), 0) > 0;
  s public.seshes;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if p_at is null or p_at < now() + interval '5 minutes' then raise exception 'Pick a time later than now.'; end if;
  if p_at > now() + interval '366 days' then raise exception 'You can plan a catch-up up to a year ahead.'; end if;
  if (select count(*) from public.seshes where creator = me and ended_at is null and created_at > now()) >= 20 then
    raise exception 'You already have 20 catch-ups planned. Cancel one first.';
  end if;
  if coalesce(array_length(p_friends, 1), 0) > 50 then raise exception 'Pick up to 50 friends.'; end if;
  insert into public.seshes (creator, private, created_at) values (me, picked, p_at) returning * into s;
  insert into public.sesh_members (sesh_id, user_id) values (s.id, me);
  if picked and private.invite_friends(s.id, p_friends) = 0 then raise exception 'Pick at least one friend.'; end if;
  return s;
end;
$f$;
revoke all on function public.plan_sesh(timestamptz, uuid[]) from public, anon, authenticated;
grant execute on function public.plan_sesh(timestamptz, uuid[]) to authenticated;

insert into private.migration_log (file) select '0099_many_catch_ups' where not exists (select 1 from private.migration_log where file = '0099_many_catch_ups');
