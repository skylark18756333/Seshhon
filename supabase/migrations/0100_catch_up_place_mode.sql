-- 0100_catch_up_place_mode: how the place gets picked, chosen when the catch-up is made (Sarah, 2026-12-17):
-- 'place' = the organiser picks one place, 'vote' = friends vote, 'crawl' = a few stops. The catch-up page then shows
-- only the matching tile (no Vote tile unless voting was picked; no Crawl tile unless a crawl was picked).
-- Older catch-ups have no mode (null) and keep the old tiles. Same sesh_details as 0064 plus 'mode'. Safe to run more than once.
alter table public.seshes add column if not exists place_mode text check (place_mode is null or place_mode in ('place', 'vote', 'crawl'));
create or replace function public.set_sesh_mode(p_sesh uuid, p_mode text) returns void language plpgsql security definer set search_path = public, private as $f$ begin if not exists (select 1 from public.seshes s where s.id = p_sesh and s.creator = auth.uid() and s.ended_at is null) then raise exception 'Only the person who made the catch-up can change it.'; end if; if p_mode is not null and p_mode not in ('place', 'vote', 'crawl') then raise exception 'Pick place, vote or crawl.'; end if; update public.seshes set place_mode = p_mode where id = p_sesh; end $f$;
create or replace function public.sesh_details(p_sesh uuid) returns jsonb language sql stable security definer set search_path = public, private as $f$ select jsonb_build_object('name', j->'name', 'emoji', j->'emoji', 'colour', j->'colour', 'private', j->'private', 'hangout', j->'hangout', 'occasion', j->'occasion', 'about', j->'about', 'mode', j->'place_mode', 'cover_at', case when j->>'cover' is null then null else j->'cover_at' end) from public.seshes s cross join lateral (select to_jsonb(s) as j) x where s.id = p_sesh and private.can_see_sesh(s.id) $f$;
revoke all on function public.set_sesh_mode(uuid, text) from public, anon;
grant execute on function public.set_sesh_mode(uuid, text) to authenticated;
insert into private.migration_log (file) select '0100_catch_up_place_mode' where not exists (select 1 from private.migration_log where file = '0100_catch_up_place_mode');
notify pgrst, 'reload schema';
