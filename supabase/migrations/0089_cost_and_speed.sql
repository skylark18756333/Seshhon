-- Cost and speed tidy-up (2026-12-14).
-- 1. Google ratings and photos are gone from the app (they could cost thousands a month at scale), so the
--    look-up functions and their nightly clean-up job go too. The empty google_lookups table stays, because
--    Admin > Costs and the health check still read it (they will just show 0).
-- 2. Row rules that called auth.uid() once per row now call it once per query: (select auth.uid()).
--    Same answers, less work for the database. Done by rewriting each rule, so nothing else in them changes.
-- 3. The two "who can see a profile" rules become one (two permissive rules are both checked for every row).
-- 4. private.venue_link gets a fixed search_path (security advisor warning).
-- Safe to run more than once.

-- 1. Google look-ups
do $c$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'seshon-purge-google-lookups';
  end if;
end $c$;
drop function if exists public.google_lookup_start(uuid, uuid);
drop function if exists public.google_set_place(uuid, text);
drop function if exists public.purge_google_lookups();

-- 3. One profile read rule (done before 2, so the new rule is written the fast way straight away)
drop policy if exists profiles_read_sesh on public.profiles;
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated using (
  id = (select auth.uid())
  or exists (select 1 from public.friendships f where f.state <> 'blocked'
    and ((f.requester = (select auth.uid()) and f.addressee = profiles.id) or (f.addressee = (select auth.uid()) and f.requester = profiles.id)))
  or public.shares_sesh(id, (select auth.uid())));

-- 2. auth.uid() once per query in every public row rule that still calls it per row
do $p$
declare r record; q text; w text; sql text;
begin
  for r in select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public'
    and ((qual ~ 'auth\.uid\(\)' and qual !~* 'select auth\.uid\(\)') or (with_check ~ 'auth\.uid\(\)' and with_check !~* 'select auth\.uid\(\)'))
  loop
    q := case when r.qual is not null then regexp_replace(r.qual, 'auth\.uid\(\)', '(select auth.uid())', 'g') end;
    w := case when r.with_check is not null then regexp_replace(r.with_check, 'auth\.uid\(\)', '(select auth.uid())', 'g') end;
    sql := format('alter policy %I on public.%I', r.policyname, r.tablename)
      || case when q is not null then ' using (' || q || ')' else '' end
      || case when w is not null then ' with check (' || w || ')' else '' end;
    execute sql;
  end loop;
end $p$;

-- 4. Fixed search_path (the function only uses built-ins)
do $v$ begin
  if to_regprocedure('private.venue_link(text)') is not null then alter function private.venue_link(text) set search_path = pg_catalog; end if;
end $v$;

insert into private.migration_log (file) select '0089_cost_and_speed' where not exists (select 1 from private.migration_log where file = '0089_cost_and_speed');
