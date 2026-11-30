-- 0060_plan_shares: two friends can share their plans with each other, only if both say yes (Sarah, 2026-11-30). Either
-- can stop at any time. Off by default: without it friends only ever see the free times you mark yourself (0031).
-- A shared plan shows its name, emoji and time only: never who else is in it, the place, the chat or the pres address.
create table if not exists private.plan_shares (a uuid not null references public.profiles (id) on delete cascade, b uuid not null references public.profiles (id) on delete cascade, asked_by uuid not null, state text not null default 'asked' check (state in ('asked', 'on')), at timestamptz not null default now(), primary key (a, b), check (a < b));
alter table private.plan_shares enable row level security;
revoke all on private.plan_shares from public, anon, authenticated;

-- off, asked (you asked them), asked_me (they asked you) or on.
create or replace function public.plan_share_state(p_friend uuid) returns text language sql stable security definer set search_path = public, private as $f$ select coalesce((select case when s.state = 'on' then 'on' when s.asked_by = auth.uid() then 'asked' else 'asked_me' end from private.plan_shares s where s.a = least(auth.uid(), p_friend) and s.b = greatest(auth.uid(), p_friend)), 'off') $f$;

-- Ask, or say yes to their ask (both have said yes: it's on).
create or replace function public.share_plans(p_friend uuid) returns text language plpgsql security definer set search_path = public, private as $f$ declare me uuid := auth.uid(); begin if me is null then raise exception 'Sign in first.'; end if; if p_friend = me or not public.are_friends(me, p_friend) then raise exception 'You can only share plans with a friend.'; end if; insert into private.plan_shares (a, b, asked_by) values (least(me, p_friend), greatest(me, p_friend), me) on conflict (a, b) do update set state = case when private.plan_shares.asked_by <> me then 'on' else private.plan_shares.state end; return public.plan_share_state(p_friend); end; $f$;

-- Stop sharing, say no, or take back your ask.
create or replace function public.stop_sharing_plans(p_friend uuid) returns text language sql security definer set search_path = public, private as $f$ delete from private.plan_shares where a = least(auth.uid(), p_friend) and b = greatest(auth.uid(), p_friend); select 'off'::text $f$;

-- A friend's upcoming plans (the next 31 days), only while you both share.
create or replace function public.friend_plans(p_friend uuid) returns jsonb language sql stable security definer set search_path = public, private as $f$ select coalesce(jsonb_agg(jsonb_build_object('at', s.created_at, 'name', coalesce(s.name, 'A plan'), 'emoji', s.emoji) order by s.created_at), '[]'::jsonb) from public.seshes s join public.sesh_members m on m.sesh_id = s.id and m.user_id = p_friend where auth.uid() is not null and public.are_friends(auth.uid(), p_friend) and public.plan_share_state(p_friend) = 'on' and s.ended_at is null and s.created_at > now() and s.created_at < now() + interval '31 days' $f$;

-- Friends who asked you, and everyone you share with (for the calendar).
create or replace function public.my_plan_shares() returns jsonb language sql stable security definer set search_path = public, private as $f$ select coalesce(jsonb_agg(jsonb_build_object('friend', case when s.a = auth.uid() then s.b else s.a end, 'state', case when s.state = 'on' then 'on' when s.asked_by = auth.uid() then 'asked' else 'asked_me' end)), '[]'::jsonb) from private.plan_shares s where auth.uid() in (s.a, s.b) $f$;

revoke all on function public.plan_share_state(uuid), public.share_plans(uuid), public.stop_sharing_plans(uuid), public.friend_plans(uuid), public.my_plan_shares() from public, anon;
grant execute on function public.plan_share_state(uuid), public.share_plans(uuid), public.stop_sharing_plans(uuid), public.friend_plans(uuid), public.my_plan_shares() to authenticated;
insert into private.migration_log (file) values ('0060_plan_shares');
