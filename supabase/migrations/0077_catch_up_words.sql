-- 0077: people now see "catch-up" instead of "sesh" (Sarah, 2026-12-02). Internal names (seshes, sesh_*) stay as they are.
-- Push notifications are written in many functions, so instead of rewriting each one, every new push has its words
-- swapped as it goes into the queue, and the notification settings labels are updated once. Safe to run again.
create or replace function private.catch_up_words(t text) returns text language sql immutable set search_path = pg_catalog as $f$ select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(t, '\mSesh Map\M', 'Catch-up map', 'g'), '\mSeshes\M', 'Catch-ups', 'g'), '\mseshes\M', 'catch-ups', 'g'), '\mSesh\M', 'Catch-up', 'g'), '\msesh\M', 'catch-up', 'g') $f$;
revoke all on function private.catch_up_words(text) from public, anon, authenticated;
create or replace function private.push_queue_words() returns trigger language plpgsql security definer set search_path = private, pg_catalog as $f$ begin new.title := left(private.catch_up_words(new.title), 100); new.body := left(private.catch_up_words(new.body), 200); return new; end $f$;
revoke all on function private.push_queue_words() from public, anon, authenticated;
drop trigger if exists push_queue_words on private.push_queue;
create trigger push_queue_words before insert on private.push_queue for each row execute function private.push_queue_words();
update private.push_kinds set label = private.catch_up_words(label), hint = private.catch_up_words(hint) where label ~ '\m[Ss]esh' or hint ~ '\m[Ss]esh';
insert into private.migration_log (file) values ('0077_catch_up_words');
