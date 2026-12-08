-- Security alerts to staff phones (Sarah, 2026-12-08). A push notification goes to every Cruzy staff phone when:
--   1. a staff account finishes a new login (its two-step code was accepted), and
--   2. wrong passwords spike: 30 or more across all accounts in 10 minutes (at most one alert an hour), or
--      a staff account's username is locked after 5 wrong passwords (at most one alert per account an hour).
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

insert into private.migration_log (file) select '0081_security_alerts' where not exists (select 1 from private.migration_log where file = '0081_security_alerts');
