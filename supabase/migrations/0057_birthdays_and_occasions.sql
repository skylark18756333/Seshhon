-- 0057 Birthdays and occasions (Sarah, 2026-11-29). Birthdays are their own opt-in, separate from sign-up (the date of birth there is only used to check age and is never kept): day and month only, no year, off until you turn it on, and you pick who sees it (just me, besties, all friends). A planned sesh can carry an occasion (birthday, hens, Diwali...) that themes it. Nothing here earns points. Safe to run more than once.
create table if not exists private.birthdays (user_id uuid primary key references auth.users(id) on delete cascade, day smallint not null check (day between 1 and 31), month smallint not null check (month between 1 and 12), who text not null default 'friends' check (who in ('me', 'besties', 'friends')), cake boolean not null default true, updated_at timestamptz not null default now(), check (day <= (array[31,29,31,30,31,30,31,31,30,31,30,31])[month]));
revoke all on private.birthdays from public, anon, authenticated;
create or replace function public.my_birthday() returns jsonb language sql stable security definer set search_path = public, private as $f$ select jsonb_build_object('day', b.day, 'month', b.month, 'who', b.who, 'cake', b.cake) from private.birthdays b where b.user_id = auth.uid() $f$;
create or replace function public.set_my_birthday(p_day integer, p_month integer, p_who text, p_cake boolean) returns jsonb language plpgsql security definer set search_path = public, private as $f$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_day is null or p_month is null then delete from private.birthdays where user_id = auth.uid(); return null; end if;
  if p_month not between 1 and 12 or p_day < 1 or p_day > (array[31,29,31,30,31,30,31,31,30,31,30,31])[p_month] then raise exception 'Pick a real day and month.'; end if;
  if coalesce(p_who, 'friends') not in ('me', 'besties', 'friends') then raise exception 'Pick who can see it.'; end if;
  insert into private.birthdays (user_id, day, month, who, cake) values (auth.uid(), p_day, p_month, coalesce(p_who, 'friends'), coalesce(p_cake, true)) on conflict (user_id) do update set day = excluded.day, month = excluded.month, who = excluded.who, cake = excluded.cake, updated_at = now();
  return public.my_birthday();
end $f$;
-- Besties come from 0031_crews; until that is run, "besties" means only you.
create or replace function private.bday_bestie(p_a uuid, p_b uuid) returns boolean language plpgsql stable security definer set search_path = public, private as $f$
declare r boolean := false;
begin
  if to_regprocedure('private.is_bestie(uuid,uuid)') is not null then execute 'select private.is_bestie($1, $2)' into r using p_a, p_b; end if;
  return coalesce(r, false);
end $f$;
-- Friends' birthdays I'm allowed to see: never someone I blocked or who blocked me.
create or replace function public.friend_birthdays() returns table (user_id uuid, day smallint, month smallint, cake boolean) language sql stable security definer set search_path = public, private as $f$ select b.user_id, b.day, b.month, b.cake from private.birthdays b where b.user_id <> auth.uid() and b.who <> 'me' and public.are_friends(auth.uid(), b.user_id) and not public.blocked_between(auth.uid(), b.user_id) and (b.who = 'friends' or private.bday_bestie(auth.uid(), b.user_id)) $f$;
-- The occasion of a sesh (a short key the app knows, like 'birthday' or 'diwali'). Only the host sets it. A name and emoji are filled in only if the sesh has none yet.
alter table public.seshes add column if not exists occasion text;
create or replace function public.set_sesh_occasion(p_sesh uuid, p_occasion text, p_name text, p_emoji text) returns void language plpgsql security definer set search_path = public, private as $f$
declare o text := nullif(btrim(coalesce(p_occasion, '')), ''); n text := left(nullif(btrim(coalesce(p_name, '')), ''), 40); e text := left(nullif(btrim(coalesce(p_emoji, '')), ''), 8);
begin
  if not exists (select 1 from public.seshes s where s.id = p_sesh and s.creator = auth.uid() and s.ended_at is null) then raise exception 'Only the person who started the sesh can change it.'; end if;
  if o is not null and o !~ '^[a-z0-9-]{1,24}$' then raise exception 'Pick one of the occasions.'; end if;
  update public.seshes set occasion = o, name = coalesce(name, n), emoji = coalesce(emoji, e) where id = p_sesh;
end $f$;
-- sesh_details (0044, 0049) now also says the occasion. Built from the row as JSON so it works with or without 0049's hangout column.
create or replace function public.sesh_details(p_sesh uuid) returns jsonb language sql stable security definer set search_path = public, private as $f$ select jsonb_build_object('name', j->'name', 'emoji', j->'emoji', 'colour', j->'colour', 'private', j->'private', 'hangout', j->'hangout', 'occasion', j->'occasion', 'cover_at', case when j->>'cover' is null then null else j->'cover_at' end) from public.seshes s cross join lateral (select to_jsonb(s) as j) x where s.id = p_sesh and private.can_see_sesh(s.id) $f$;
revoke all on function public.my_birthday(), public.set_my_birthday(integer, integer, text, boolean), public.friend_birthdays(), public.set_sesh_occasion(uuid, text, text, text), public.sesh_details(uuid) from public, anon;
revoke all on function private.bday_bestie(uuid, uuid) from public, anon, authenticated;
grant execute on function public.my_birthday(), public.set_my_birthday(integer, integer, text, boolean), public.friend_birthdays(), public.set_sesh_occasion(uuid, text, text, text), public.sesh_details(uuid) to authenticated;
notify pgrst, 'reload schema';
insert into private.migration_log (file) values ('0057_birthdays_and_occasions') on conflict do nothing;
