-- 0089: venues refresh themselves every month (Sarah, 2026-12-15: "can this be fixed in automation to not miss any venues").
-- The "Refresh Australian venues" GitHub workflow downloads OpenStreetMap on the 1st of each month and saves the files on
-- main; this loads them into the database on the 2nd: fetch at 3 am Perth, load 10 minutes later. Same safe rules as
-- private.import_au_finish (0088): adds and updates, never deletes, keeps staff hours.
do $d$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('cruzy-venues-fetch', '0 19 2 * *', 'select private.import_au_fetch()');
    perform cron.schedule('cruzy-venues-load', '10 19 2 * *', 'select private.import_au_finish()');
  end if;
end $d$;
insert into private.migration_log (file) select '0089_monthly_venue_refresh' where not exists (select 1 from private.migration_log where file = '0089_monthly_venue_refresh');
