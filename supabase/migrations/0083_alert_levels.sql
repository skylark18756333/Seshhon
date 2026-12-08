-- Security alerts get a category, severity and urgency, are kept in a log, and show in Admin > Safety
-- (Sarah, 2026-12-08). Push titles start with them, e.g. "Critical · act now: Staff access removed".
--   Categories: Account takeover, Data loss or tampering, User safety, Bots and fraud, Costs and outages.
--   Severity: Critical, High, Medium, Low. Urgency: act now, today, this week.
-- Re-tiers every alert from 0081 and 0082, and adds:
--   staff password or login email changed (High, act now); 10+ password or email changes in an hour (High, today);
--   one internet address logging into 10+ accounts in an hour (Medium, today); an account hitting a speed limit
--   10+ times in a day, e.g. mass friend requests or messages (Medium, today); an account failing the 18+ check
--   twice (Medium, today); a venue editing a deal between midnight and 6 am Perth (Low, this week);
--   Google place lookups over 1,000 in a day (Medium, today); 5+ phone notifications stuck for 15 minutes
--   (High, today); database or photo storage over 80% of the plan (Medium, this week) or 95% (High, today).
-- Needs 0081 and 0082. Safe to run more than once.

create table if not exists private.security_alerts (
  id bigint generated always as identity primary key, at timestamptz not null default now(),
  category text not null, severity text not null check (severity in ('Critical', 'High', 'Medium', 'Low')),
  urgency text not null, title text not null, body text not null, key text not null, pushed integer not null default 0
);
create index if not exists security_alerts_key on private.security_alerts (key, at desc);
alter table private.security_alerts enable row level security;
revoke all on private.security_alerts from public, anon, authenticated;

create or replace function private.security_alert(p_cat text, p_sev text, p_urg text, p_title text, p_body text, p_key text, p_cooldown interval) returns integer language plpgsql security definer set search_path = public, private as $f$
declare u record; n integer := 0; t text; aid bigint;
begin
  if exists (select 1 from private.security_alerts where key = p_key and at > now() - p_cooldown) then return 0; end if;
  insert into private.security_alerts (category, severity, urgency, title, body, key) values (p_cat, p_sev, p_urg, p_title, p_body, p_key) returning id into aid;
  t := p_sev || ' · ' || p_urg || ': ' || p_title;
  for u in select distinct pt.user_id from private.push_tokens pt join private.roles r on r.user_id = pt.user_id and r.role = 'admin' loop
    insert into private.push_queue (recipient, kind, title, body, data) values (u.user_id, 'staff_alert', left(t, 100), left(p_body, 200), jsonb_build_object('kind', 'staff_alert', 'screen', 'notifications'));
    n := n + 1;
  end loop;
  update private.security_alerts set pushed = n where id = aid;
  if n > 0 then perform private.push_poke(); end if;
  if random() < 0.02 then delete from private.security_alerts where at < now() - interval '1 year'; end if;
  return n;
exception when others then
  return 0;   -- an alert must never block anything
end $f$;
revoke all on function private.security_alert(text, text, text, text, text, text, interval) from public, anon, authenticated;

-- The 0081/0082 alerts all call staff_alert: give each its level by its key.
create or replace function private.staff_alert(p_title text, p_body text, p_key text, p_cooldown interval) returns integer language plpgsql security definer set search_path = public, private as $f$
declare c text; s text; u text;
begin
  select x.c, x.s, x.u into c, s, u from (values
    ('login:', 'Account takeover', 'Medium', 'today'), ('spike', 'Account takeover', 'High', 'today'),
    ('locked:', 'Account takeover', 'High', 'act now'), ('role:', 'Account takeover', 'Critical', 'act now'),
    ('appoff:', 'Account takeover', 'Critical', 'act now'), ('massdelete', 'Data loss or tampering', 'Critical', 'act now'),
    ('backup', 'Data loss or tampering', 'High', 'today'), ('event:', 'Data loss or tampering', 'Critical', 'act now'),
    ('signupflood', 'Bots and fraud', 'Medium', 'today'), ('reports:', 'User safety', 'High', 'today')
  ) as x(p, c, s, u) where p_key like x.p || '%' limit 1;
  return private.security_alert(coalesce(c, 'Other'), coalesce(s, 'Medium'), coalesce(u, 'today'), p_title, p_body, p_key, p_cooldown);
end $f$;
revoke all on function private.staff_alert(text, text, text, interval) from public, anon, authenticated;

-- Staff password or login email changed; many changes at once.
create table if not exists private.account_changes (at timestamptz not null default now(), user_id uuid, what text);
alter table private.account_changes enable row level security;
revoke all on private.account_changes from public, anon, authenticated;
create or replace function private.note_account_change(u uuid, what text) returns void language plpgsql security definer set search_path = public, private as $f$
declare n integer;
begin
  insert into private.account_changes (user_id, what) values (u, what);
  if random() < 0.05 then delete from private.account_changes where at < now() - interval '1 day'; end if;
  if private.role_of(u) = 'admin' then
    perform private.security_alert('Account takeover', 'High', 'act now', 'Staff ' || what || ' changed',
      coalesce((select username from public.account_logins where user_id = u), 'A staff account') || '''s ' || what || ' was just changed. Not you? Reset it and check Admin now.',
      'change:' || u::text || ':' || extract(epoch from now())::bigint, interval '1 minute');
  end if;
  select count(*) into n from private.account_changes where at > now() - interval '1 hour';
  if n >= 10 then
    perform private.security_alert('Account takeover', 'High', 'today', 'Many password or email changes', n || ' accounts changed their password or login email in the last hour. Could be a takeover attempt.', 'bulkchange', interval '1 hour');
  end if;
exception when others then null;
end $f$;
revoke all on function private.note_account_change(uuid, text) from public, anon, authenticated;
create or replace function private.alert_password_change() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  if old.encrypted_password is distinct from new.encrypted_password and old.encrypted_password is not null and old.encrypted_password <> '' then perform private.note_account_change(new.id, 'password'); end if;
  return null;
end $f$;
revoke all on function private.alert_password_change() from public, anon, authenticated;
drop trigger if exists alert_password_change on auth.users;
create trigger alert_password_change after update of encrypted_password on auth.users for each row execute function private.alert_password_change();
create or replace function private.alert_email_change() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  if old.email is not null and old.email is distinct from new.email then perform private.note_account_change(new.user_id, 'login email'); end if;
  return null;
end $f$;
revoke all on function private.alert_email_change() from public, anon, authenticated;
drop trigger if exists alert_email_change on private.two_step;
create trigger alert_email_change after update of email on private.two_step for each row execute function private.alert_email_change();

-- One internet address logging into many accounts.
create or replace function private.alert_many_logins() returns trigger language plpgsql security definer set search_path = public, private as $f$
declare n integer;
begin
  if new.ip is null then return null; end if;
  select count(distinct user_id) into n from auth.sessions where ip = new.ip and created_at > now() - interval '1 hour';
  if n >= 10 then
    perform private.security_alert('Account takeover', 'Medium', 'today', 'One device, many accounts', n || ' different accounts logged in from the same internet address in the last hour. Could be stolen passwords being tried (or a busy venue wifi).', 'manylogins:' || host(new.ip), interval '6 hours');
  end if;
  return null;
exception when others then return null;
end $f$;
revoke all on function private.alert_many_logins() from public, anon, authenticated;
drop trigger if exists alert_many_logins on auth.sessions;
create trigger alert_many_logins after insert on auth.sessions for each row execute function private.alert_many_logins();

-- Speed limits hit a lot (mass friend requests, messages, invites).
create or replace function private.alert_limit_hits() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  if new.n >= 10 and (tg_op = 'INSERT' or old.n < 10) then
    perform private.security_alert('User safety', 'Medium', 'today', 'Possible spammer',
      coalesce((select username from public.account_logins where user_id = new.user_id), 'An account') || ' hit the ' || replace(new.key, '_', ' ') || ' speed limit 10 times today. Check them in Admin > People.',
      'spam:' || new.user_id::text || ':' || new.key, interval '1 day');
  end if;
  return null;
exception when others then return null;
end $f$;
revoke all on function private.alert_limit_hits() from public, anon, authenticated;
drop trigger if exists alert_limit_hits on private.limit_hits;
create trigger alert_limit_hits after insert or update on private.limit_hits for each row execute function private.alert_limit_hits();

-- Failing the 18+ check again and again.
create or replace function private.alert_age_fail() returns trigger language plpgsql security definer set search_path = public, private as $f$
declare n integer;
begin
  if new.result <> 'failed' or old.result = 'failed' then return null; end if;
  select count(*) into n from public.age_checks where user_id = new.user_id and result = 'failed';
  if n >= 2 then
    perform private.security_alert('User safety', 'Medium', 'today', 'Possible under-18', 'An account has now failed the 18+ check ' || n || ' times. Consider deactivating it in Admin > People.', 'agefail:' || new.user_id::text, interval '7 days');
  end if;
  return null;
exception when others then return null;
end $f$;
revoke all on function private.alert_age_fail() from public, anon, authenticated;
drop trigger if exists alert_age_fail on public.age_checks;
create trigger alert_age_fail after update of result on public.age_checks for each row execute function private.alert_age_fail();

-- A venue editing deals in the middle of the night.
create or replace function private.alert_night_deal() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  if private.role_of(auth.uid()) = 'venue' and extract(hour from now() at time zone 'Australia/Perth') < 6 then
    perform private.security_alert('Bots and fraud', 'Low', 'this week', 'Late-night deal change', 'A venue account changed the deal "' || left(new.title, 60) || '" between midnight and 6 am. Worth a look in Admin > Venues.', 'nightdeal:' || new.venue_id::text, interval '1 day');
  end if;
  return null;
exception when others then return null;
end $f$;
revoke all on function private.alert_night_deal() from public, anon, authenticated;
drop trigger if exists alert_night_deal on public.deals;
create trigger alert_night_deal after insert or update on public.deals for each row execute function private.alert_night_deal();

-- Daily and quarter-hourly health checks: Google lookups, stuck notifications, plan limits.
create or replace function private.check_health() returns void language plpgsql security definer set search_path = public, private as $f$
declare n bigint; db bigint; st bigint;
begin
  select coalesce(sum(g.n), 0) into n from public.google_lookups g where g.day = private.today_perth();
  if n >= 1000 then perform private.security_alert('Costs and outages', 'Medium', 'today', 'Google lookups spiking', n || ' Google place lookups today. Check the Google Cloud bill and spending cap.', 'google', interval '1 day'); end if;
  select count(*) into n from private.push_queue where created_at < now() - interval '15 minutes';
  if n >= 5 then perform private.security_alert('Costs and outages', 'High', 'today', 'Phone notifications stuck', n || ' notifications have been waiting over 15 minutes. The push service may be down.', 'pushstuck', interval '6 hours'); end if;
  db := pg_database_size(current_database());
  if db > 0.95 * 8 * 1024^3 then perform private.security_alert('Costs and outages', 'High', 'today', 'Database almost full', 'The database is ' || pg_size_pretty(db) || ' of the 8 GB in the Pro plan.', 'dbfull95', interval '1 day');
  elsif db > 0.8 * 8 * 1024^3 then perform private.security_alert('Costs and outages', 'Medium', 'this week', 'Database filling up', 'The database is ' || pg_size_pretty(db) || ' of the 8 GB in the Pro plan.', 'dbfull80', interval '7 days'); end if;
  select coalesce(sum((metadata->>'size')::bigint), 0) into st from storage.objects;
  if st > 0.95 * 100 * 1024^3 then perform private.security_alert('Costs and outages', 'High', 'today', 'Photo storage almost full', 'Photos use ' || pg_size_pretty(st) || ' of the 100 GB in the Pro plan.', 'storefull95', interval '1 day');
  elsif st > 0.8 * 100 * 1024^3 then perform private.security_alert('Costs and outages', 'Medium', 'this week', 'Photo storage filling up', 'Photos use ' || pg_size_pretty(st) || ' of the 100 GB in the Pro plan.', 'storefull80', interval '7 days'); end if;
exception when others then null;
end $f$;
revoke all on function private.check_health() from public, anon, authenticated;
do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('cruzy-check-health', '*/15 * * * *', 'select private.check_health()');
  end if;
end $do$;

-- Admin > Safety: the newest 100 alerts.
create or replace function public.admin_security_alerts() returns jsonb language plpgsql stable security definer set search_path = public, private as $f$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('at', a.at, 'category', a.category, 'severity', a.severity, 'urgency', a.urgency, 'title', a.title, 'body', a.body) order by a.at desc)
    from (select * from private.security_alerts order by at desc limit 100) a), '[]'::jsonb);
end $f$;
revoke all on function public.admin_security_alerts() from public, anon;
grant execute on function public.admin_security_alerts() to authenticated;

insert into private.migration_log (file) select '0083_alert_levels' where not exists (select 1 from private.migration_log where file = '0083_alert_levels');
