-- Nicknames between two friends (Sarah, 2026-11-29): a nickname you give a friend is seen only by the two of you,
-- everyone else still sees their normal name. Crew nicknames wait for 0031_crews. Run in the Supabase SQL editor.
create table if not exists public.nicknames (setter uuid not null references auth.users(id) on delete cascade, target uuid not null references auth.users(id) on delete cascade, nickname text not null check (char_length(btrim(nickname)) between 1 and 24), updated_at timestamptz not null default now(), primary key (setter, target));
alter table public.nicknames enable row level security;
revoke all on public.nicknames from public, anon, authenticated;
create or replace function public.set_nickname(p_friend uuid, p_nickname text) returns jsonb language plpgsql security definer set search_path = public as $f$
declare me uuid := auth.uid(); n text := btrim(coalesce(p_nickname, ''));
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not public.are_friends(me, p_friend) then raise exception 'You can only nickname a friend.'; end if;
  if n = '' then delete from public.nicknames where setter = me and target = p_friend;
  elsif char_length(n) > 24 then raise exception 'Keep it to 24 letters or fewer.';
  else insert into public.nicknames (setter, target, nickname) values (me, p_friend, n) on conflict (setter, target) do update set nickname = excluded.nickname, updated_at = now(); end if;
  return public.my_nicknames();
end $f$;
-- given: what you call each friend. got: what each friend calls you. Only between friends, only the two of you.
create or replace function public.my_nicknames() returns jsonb language sql stable security definer set search_path = public as $f$
  select jsonb_build_object('given', coalesce((select jsonb_object_agg(target, nickname) from public.nicknames where setter = auth.uid() and public.are_friends(setter, target)), '{}'::jsonb), 'got', coalesce((select jsonb_object_agg(setter, nickname) from public.nicknames where target = auth.uid() and public.are_friends(setter, target)), '{}'::jsonb));
$f$;
revoke all on function public.set_nickname(uuid, text), public.my_nicknames() from public, anon;
grant execute on function public.set_nickname(uuid, text), public.my_nicknames() to authenticated;
insert into private.migration_log (file) values ('0056_nicknames') on conflict do nothing;
