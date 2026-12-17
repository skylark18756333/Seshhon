-- Admin to-do alerts on staff phones (Sarah, 2026-12-17: "we need the alerts"). Security alerts (0081-0083) and
-- announcements (0069) already push to staff phones. This adds a push to every Cruzy staff phone when something
-- new needs an admin:
--   1. someone reports a person or a message,
--   2. someone sends feedback (You > Send feedback),
--   3. a venue asks to run a venue account (Run a venue? request),
--   4. a venue's About text, event or deal is waiting in the Review queue,
--   5. the app crashes on 10, 50 or 200 phones in a day (Perth day).
-- Tapping one opens the Admin portal in the phone app. Only private.roles admins with a phone get them.
-- Each trigger swallows its own errors, so an alert can never stop the real thing happening.
-- Needs 0019, 0035, 0067, 0070, 0071, 0081, 0085. Safe to run more than once.

create or replace function private.admin_ping(p_title text, p_body text, p_key text, p_cooldown interval default interval '1 day') returns integer language plpgsql security definer set search_path = public, private as $f$
declare u record; n integer := 0; got boolean;
begin
  for u in select distinct t.user_id from private.push_tokens t join private.roles r on r.user_id = t.user_id and r.role = 'admin' loop
    got := null;
    insert into private.push_sent (recipient, kind, dedupe_key) values (u.user_id, 'staff_alert', p_key)
      on conflict (recipient, kind, dedupe_key) do update set at = now() where private.push_sent.at < now() - p_cooldown returning true into got;
    if got then
      insert into private.push_queue (recipient, kind, title, body, data) values (u.user_id, 'staff_alert', left(p_title, 100), left(p_body, 200), jsonb_build_object('kind', 'staff_alert', 'screen', 'admin'));
      n := n + 1;
    end if;
  end loop;
  if n > 0 then perform private.push_poke(); end if;
  return n;
exception when others then
  return 0;
end $f$;
revoke all on function private.admin_ping(text, text, text, interval) from public, anon, authenticated;

create or replace function private.admin_todo_alert() returns trigger language plpgsql security definer set search_path = public, private as $f$
declare v text;
begin
  begin
    if tg_table_name = 'reports' then
      perform private.admin_ping('New report',
        (case when new.reported is not null then 'Someone reported a person' else 'Someone reported a message' end)
          || coalesce(': ' || nullif(btrim(new.reason), '') || '.', '.') || ' Check Admin > Reports.',
        'report:' || new.id::text);
    elsif tg_table_name = 'feedback' then
      perform private.admin_ping(case new.kind when 'idea' then 'New idea' when 'problem' then 'Problem reported' else 'New feedback' end,
        left(new.body, 150) || ' (Admin > Feedback)', 'feedback:' || new.id::text);
    elsif tg_table_name = 'venue_claims' then
      select name into v from public.venues where id = new.venue_id;
      perform private.admin_ping('Venue account request', coalesce(v, 'A venue') || ' wants a venue account. Check Admin > Venues.', 'claim:' || new.id::text);
    elsif tg_table_name = 'venue_about_pending' then
      select name into v from public.venues where id = new.venue_id;
      perform private.admin_ping('Listing to check', coalesce(v, 'A venue') || ' changed its About text. Check Admin > Review queue.', 'about:' || new.venue_id::text, interval '1 hour');
    elsif tg_table_name in ('events', 'deals') then
      if new.in_review and (tg_op = 'INSERT' or not coalesce(old.in_review, false)) then
        select name into v from public.venues where id = new.venue_id;
        perform private.admin_ping(case tg_table_name when 'events' then 'Event to check' else 'Offer to check' end,
          coalesce(v, 'A venue') || ' is waiting in Admin > Review queue.', tg_table_name || ':' || new.id::text, interval '1 hour');
      end if;
    elsif tg_table_name = 'daily_counts' then
      if new.key = 'problem_crash' and new.n in (10, 50, 200) then
        perform private.admin_ping('App crashes', 'The app crashed ' || new.n || ' times today. Check Admin > App health.', 'crash:' || new.day::text || ':' || new.n);
      end if;
    end if;
  exception when others then null;
  end;
  return null;
end $f$;
revoke all on function private.admin_todo_alert() from public, anon, authenticated;

drop trigger if exists admin_todo_alert on public.reports;
create trigger admin_todo_alert after insert on public.reports for each row execute function private.admin_todo_alert();
drop trigger if exists admin_todo_alert on public.feedback;
create trigger admin_todo_alert after insert on public.feedback for each row execute function private.admin_todo_alert();
drop trigger if exists admin_todo_alert on private.venue_claims;
create trigger admin_todo_alert after insert on private.venue_claims for each row execute function private.admin_todo_alert();
drop trigger if exists admin_todo_alert on private.venue_about_pending;
create trigger admin_todo_alert after insert or update on private.venue_about_pending for each row execute function private.admin_todo_alert();
drop trigger if exists admin_todo_alert on public.events;
create trigger admin_todo_alert after insert or update of in_review on public.events for each row when (new.in_review) execute function private.admin_todo_alert();
drop trigger if exists admin_todo_alert on public.deals;
create trigger admin_todo_alert after insert or update of in_review on public.deals for each row when (new.in_review) execute function private.admin_todo_alert();
drop trigger if exists admin_todo_alert on private.daily_counts;
create trigger admin_todo_alert after insert or update on private.daily_counts for each row when (new.key = 'problem_crash') execute function private.admin_todo_alert();

insert into private.migration_log (file) select '0093_admin_phone_alerts' where not exists (select 1 from private.migration_log where file = '0093_admin_phone_alerts');
