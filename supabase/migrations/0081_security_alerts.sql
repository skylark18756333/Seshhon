-- Security alerts to staff phones (Sarah, 2026-12-08). A push notification goes to every Cruzy staff phone when:
--   1. a staff account finishes a new login (its two-step code was accepted), and
--   2. wrong passwords spike: 30 or more across all accounts in 10 minutes (at most one alert an hour), or
--      a staff account's username is locked after 5 wrong passwords (at most one alert per account an hour),
--   3. an account becomes staff or stops being staff, or a staff account's authenticator app is removed,
--   4. 20 or more accounts are deleted within an hour (at most one alert an hour),
--   5. the weekly outside backup hasn't reported in for 8 days (checked daily; the backup job writes to private.backup_log).
-- The 'staff_alert' kind is not live, so it never shows in anyone's notification settings and only these triggers send it.
-- Needs 0018, 0035, 0073, 0080. Safe to run more than once.

insert into private.push_kinds (kind, label, hint, default_on, live, sort) values
  ('staff_alert', 'Security alerts', 'Staff only: new staff logins and password-guessing spikes.', true, false, 99)
on conflict (kind) do update set label = excluded.label, hint = excluded.hint, default_on = true, live = false;

create or replace function private.staff_alert(p_title text, p_body text, p_key text, p_cooldown interval) returns integer language plpgsql security definer set search_path = public, private as $f$
declare u record; n integer := 0; got boolean;
begin
  for u in select distinct t.user_id from private.push_tokens t join private.roles r on r.user_id = t.user_id and r.role = 'admin' loop
    got := null;
    insert into private.push_sent (recipient, kind, dedupe_key) values (u.user_id, 'staff_alert', p_key)
      on conflict (recipient, kind, dedupe_key) do update set at = now() where private.push_sent.at < now() - p_cooldown returning true into got;
    if got then
      insert into private.push_queue (recipient, kind, title, body, data) values (u.user_id, 'staff_alert', left(p_title, 100), left(p_body, 200), jsonb_build_object('kind', 'staff_alert', 'screen', 'notifications'));
      n := n + 1;
    end if;
  end loop;
  if n > 0 then perform private.push_poke(); end if;
  return n;
exception when others then
  return 0;   -- an alert must never block a login
end $f$;
revoke all on function private.staff_alert(text, text, text, interval) from public, anon, authenticated;

-- 1. A staff login passed its code.
create or replace function private.alert_staff_login() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  if private.role_of(new.user_id) = 'admin' then
    perform private.staff_alert('New staff login',
      coalesce((select username from public.account_logins where user_id = new.user_id), 'A staff account') || ' logged in at ' || to_char(now() at time zone 'Australia/Perth', 'FMHH12:MI am, Dy FMDD Mon') || ' (Perth). Not you? Change the password now.',
      'login:' || new.session_id::text, interval '1 day');
  end if;
  return null;
end $f$;
revoke all on function private.alert_staff_login() from public, anon, authenticated;
drop trigger if exists alert_staff_login on private.two_step_sessions;
create trigger alert_staff_login after insert on private.two_step_sessions for each row execute function private.alert_staff_login();

-- 2. Wrong passwords.
create or replace function private.alert_login_tries() returns trigger language plpgsql security definer set search_path = public, private as $f$
declare total integer; mine integer;
begin
  select count(*) into total from private.login_tries where at > now() - interval '10 minutes';
  if total >= 30 then
    perform private.staff_alert('Password guessing spike', total || ' wrong passwords in the last 10 minutes. Accounts lock themselves; check Admin > Safety.', 'spike', interval '1 hour');
  end if;
  if exists (select 1 from auth.users u join private.roles r on r.user_id = u.id and r.role = 'admin' where u.email = new.username || '@users.seshon.invalid') then
    select count(*) into mine from private.login_tries where username = new.username and at > now() - interval '15 minutes';
    if mine >= 5 then
      perform private.staff_alert('Staff account locked', 'Someone typed 5 wrong passwords for staff account ' || new.username || '. It is locked for 15 minutes.', 'locked:' || new.username, interval '1 hour');
    end if;
  end if;
  return null;
exception when others then
  return null;
end $f$;
revoke all on function private.alert_login_tries() from public, anon, authenticated;
drop trigger if exists alert_login_tries on private.login_tries;
create trigger alert_login_tries after insert on private.login_tries for each row execute function private.alert_login_tries();

-- 3. Staff role changes and staff authenticator removed.
create or replace function private.alert_role_change() returns trigger language plpgsql security definer set search_path = public, private as $f$
declare who uuid := coalesce(new.user_id, old.user_id); was text := case when tg_op = 'INSERT' then null else old.role end; now_role text := case when tg_op = 'DELETE' then null else new.role end; uname text;
begin
  if coalesce(was, '') = coalesce(now_role, '') or not (was = 'admin' or now_role = 'admin') then return null; end if;
  select username into uname from public.account_logins where user_id = who;
  perform private.staff_alert(case when now_role = 'admin' then 'New staff account' else 'Staff access removed' end,
    coalesce(uname, 'An account') || case when now_role = 'admin' then ' is now Cruzy staff.' else ' is no longer Cruzy staff.' end || ' Not expected? Check Admin > People now.',
    'role:' || who::text || ':' || coalesce(now_role, 'none') || ':' || extract(epoch from now())::bigint, interval '1 minute');
  return null;
exception when others then return null;
end $f$;
revoke all on function private.alert_role_change() from public, anon, authenticated;
drop trigger if exists alert_role_change on private.roles;
create trigger alert_role_change after insert or update or delete on private.roles for each row execute function private.alert_role_change();

create or replace function private.alert_staff_app_off() returns trigger language plpgsql security definer set search_path = public, private as $f$
begin
  if old.secret is not null and (tg_op = 'DELETE' or new.secret is null) and private.role_of(old.user_id) = 'admin' then
    perform private.staff_alert('Staff two-step removed', coalesce((select username from public.account_logins where user_id = old.user_id), 'A staff account') || '''s authenticator app was removed. Not expected? Change its password now.',
      'appoff:' || old.user_id::text || ':' || extract(epoch from now())::bigint, interval '1 minute');
  end if;
  return null;
exception when others then return null;
end $f$;
revoke all on function private.alert_staff_app_off() from public, anon, authenticated;
drop trigger if exists alert_staff_app_off on private.totp;
create trigger alert_staff_app_off after update or delete on private.totp for each row execute function private.alert_staff_app_off();

-- 4. Many accounts deleted.
create table if not exists private.deleted_accounts_log (at timestamptz not null default now());
alter table private.deleted_accounts_log enable row level security;
revoke all on private.deleted_accounts_log from public, anon, authenticated;
create or replace function private.alert_mass_delete() returns trigger language plpgsql security definer set search_path = public, private as $f$
declare n integer;
begin
  insert into private.deleted_accounts_log (at) select now() from old_rows;
  delete from private.deleted_accounts_log where at < now() - interval '1 day';
  select count(*) into n from private.deleted_accounts_log where at > now() - interval '1 hour';
  if n >= 20 then
    perform private.staff_alert('Many accounts deleted', n || ' accounts were deleted in the last hour. If nobody meant to, restore from Supabase > Database > Backups.', 'massdelete', interval '1 hour');
  end if;
  return null;
exception when others then return null;
end $f$;
revoke all on function private.alert_mass_delete() from public, anon, authenticated;
drop trigger if exists alert_mass_delete on public.profiles;
create trigger alert_mass_delete after delete on public.profiles referencing old table as old_rows for each statement execute function private.alert_mass_delete();

-- 5. Weekly outside backup missed. The GitHub backup job inserts a row here after each good copy.
create table if not exists private.backup_log (at timestamptz not null default now(), bytes bigint);
alter table private.backup_log enable row level security;
revoke all on private.backup_log from public, anon, authenticated;
insert into private.backup_log (at, bytes) select now(), null where not exists (select 1 from private.backup_log);   -- starts the 8-day clock
create or replace function private.check_backup() returns void language plpgsql security definer set search_path = public, private as $f$
begin
  if not exists (select 1 from private.backup_log where at > now() - interval '8 days') then
    perform private.staff_alert('Weekly backup missed', 'The outside database backup hasn''t run for over a week. Check the Actions tab on GitHub.', 'backup', interval '3 days');
  end if;
end $f$;
revoke all on function private.check_backup() from public, anon, authenticated;
do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('cruzy-check-backup', '0 1 * * *', 'select private.check_backup()');
  end if;
end $do$;

insert into private.migration_log (file) select '0081_security_alerts' where not exists (select 1 from private.migration_log where file = '0081_security_alerts');
