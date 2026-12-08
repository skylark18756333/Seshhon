-- More security alerts to staff phones (Sarah, 2026-12-08), on top of 0081:
--   8. sign-up flood: 50 or more new accounts in an hour (at most one alert an hour),
--   9. report surge: 5 or more different people report the same person within 24 hours (one alert per person a day),
--  10. the live website changed without a merged pull request (the "website-guard" GitHub job writes to
--      private.security_events, which alerts staff).
-- Needs 0081. Safe to run more than once.

-- 8. Sign-up flood.
create or replace function private.alert_signup_flood() returns trigger language plpgsql security definer set search_path = public, private as $f$
declare n integer;
begin
  select count(*) into n from public.profiles where created_at > now() - interval '1 hour';
  if n >= 50 then
    perform private.staff_alert('Sign-up flood', n || ' new accounts in the last hour. Could be bots: check Admin > People and Growth.', 'signupflood', interval '1 hour');
  end if;
  return null;
exception when others then return null;
end $f$;
revoke all on function private.alert_signup_flood() from public, anon, authenticated;
drop trigger if exists alert_signup_flood on public.profiles;
create trigger alert_signup_flood after insert on public.profiles for each statement execute function private.alert_signup_flood();

-- 9. Many reports against one person.
create or replace function private.alert_report_surge() returns trigger language plpgsql security definer set search_path = public, private as $f$
declare n integer;
begin
  if new.reported is null then return null; end if;
  select count(distinct reporter) into n from public.reports where reported = new.reported and created_at > now() - interval '24 hours';
  if n >= 5 then
    perform private.staff_alert('Many reports about one person', n || ' people reported the same account in the last 24 hours. Check Admin > Reports.', 'reports:' || new.reported::text, interval '1 day');
  end if;
  return null;
exception when others then return null;
end $f$;
revoke all on function private.alert_report_surge() from public, anon, authenticated;
drop trigger if exists alert_report_surge on public.reports;
create trigger alert_report_surge after insert on public.reports for each row execute function private.alert_report_surge();

-- 10. Security events written by outside checks (only the database owner, e.g. the GitHub job, can write here).
create table if not exists private.security_events (id bigint generated always as identity primary key, at timestamptz not null default now(), kind text not null, detail text);
alter table private.security_events enable row level security;
revoke all on private.security_events from public, anon, authenticated;
create or replace function private.alert_security_event() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  if new.kind = 'website_change' then
    perform private.staff_alert('Website changed without a PR', 'The live website code changed without a merged pull request: ' || left(coalesce(new.detail, ''), 120) || '. Check GitHub now.', 'event:' || new.id, interval '1 minute');
  else
    perform private.staff_alert('Security event', left(new.kind || ': ' || coalesce(new.detail, ''), 180), 'event:' || new.id, interval '1 minute');
  end if;
  return null;
exception when others then return null;
end $f$;
revoke all on function private.alert_security_event() from public, anon, authenticated;
drop trigger if exists alert_security_event on private.security_events;
create trigger alert_security_event after insert on private.security_events for each row execute function private.alert_security_event();

insert into private.migration_log (file) select '0082_more_security_alerts' where not exists (select 1 from private.migration_log where file = '0082_more_security_alerts');
