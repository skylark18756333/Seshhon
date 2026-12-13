-- Venue and Cruzy staff accounts skip the 18+ age check (Sarah, 2026-12-13).
-- They can't go green, add friends or join catch-ups, so the check does nothing for them.
-- Run on live by Claude via Supabase MCP on 2026-12-13.
create or replace function public.age_check_passed(u uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$ select exists (select 1 from private.roles where user_id = u and role in ('venue','admin')) or exists (select 1 from public.profiles where id = u and age_verified_at is not null) or exists (select 1 from public.age_checks where user_id = u and result = 'passed'); $f$;
insert into private.migration_log (file, note) select '0084_venue_no_age_check', 'venue/staff accounts skip the 18+ check' where not exists (select 1 from private.migration_log where file = '0084_venue_no_age_check');
